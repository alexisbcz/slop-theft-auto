#import "gpu.h"
#import "tools.h"
#import <MetalFX/MetalFX.h>
#import <QuartzCore/QuartzCore.h>

// Frames the CPU may prepare while the GPU is still drawing older ones.
enum { SLOTS = 3 };

void fail(NSString *format, ...) {
  va_list args;
  va_start(args, format);
  NSString *text = [[NSString alloc] initWithFormat:format arguments:args];
  va_end(args);
  fprintf(stderr, "host_mac: %s\n", text.UTF8String);
  exit(1);
}

static MTLPixelFormat pixelFormat(NSString *name) {
  static NSDictionary *formats;
  if (!formats) formats = @{
    @"rgba8unorm" : @(MTLPixelFormatRGBA8Unorm),
    @"rgba8unorm-srgb" : @(MTLPixelFormatRGBA8Unorm_sRGB),
    @"rgba16float" : @(MTLPixelFormatRGBA16Float),
    @"rg16float" : @(MTLPixelFormatRG16Float),
    @"r8unorm" : @(MTLPixelFormatR8Unorm),
    @"depth32float" : @(MTLPixelFormatDepth32Float),
  };
  NSNumber *found = formats[name];
  if (!found) fail(@"graph.json: unknown format %@", name);
  return found.unsignedIntegerValue;
}

// Which indices of which people are drawn: first index, index count, first person, people.
typedef struct { uint32_t from, count, first, copies; } Group;

// Where the indices of a character are, for its solid parts and for those with holes.
typedef struct { uint32_t from[2], count[2]; } LookRange;

static uint32_t word(const uint8_t *bytes, size_t index) {
  uint32_t value;
  memcpy(&value, bytes + index * 4, 4);
  return value;
}

@implementation Gpu {
  NSDictionary *_graph;
  NSString *_graphPath, *_shaderDir;
  NSDictionary<NSString *, id<MTLRenderPipelineState>> *_pipelines;
  NSMutableDictionary<NSString *, id<MTLTexture>> *_textures;
  NSMutableDictionary<NSString *, id<MTLSamplerState>> *_samplers;
  NSMutableDictionary<NSString *, id<MTLDepthStencilState>> *_depths;
  NSMutableDictionary<NSString *, id<MTLBuffer>> *_buffers[SLOTS];
  dispatch_semaphore_t _free;
  NSUInteger _slot;
  // By what they draw: "shapes" and "people".
  NSMutableDictionary<NSString *, id<MTLBuffer>> *_meshes, *_indices;
  id<MTLBuffer> _modelIndices;
  // Size of the light picture, from the light file.
  NSUInteger _lightWidth, _lightHeight;
  BOOL _hasLight;
  id<MTLFXSpatialScaler> _scaler;
  id<MTLBuffer> _lookIndices;
  NSData *_lookRanges;
}

- (instancetype)initWithGraph:(NSString *)graph shaders:(NSString *)shaders font:(NSString *)font mesh:(NSData *)mesh
                         body:(NSData *)body
                        model:(NSData *)model
                    materials:(NSString *)materials
                        light:(NSData *)light
                        looks:(NSData *)looks {
  self = [super init];
  _device = MTLCreateSystemDefaultDevice();
  _queue = [_device newCommandQueue];
  _graphPath = graph;
  _shaderDir = shaders;
  _textures = [NSMutableDictionary new];
  _samplers = [NSMutableDictionary new];
  _depths = [NSMutableDictionary new];
  _free = dispatch_semaphore_create(SLOTS);
  for (int i = 0; i < SLOTS; i++) _buffers[i] = [NSMutableDictionary new];

  _meshes = [NSMutableDictionary new];
  _indices = [NSMutableDictionary new];
  [self loadMesh:mesh as:@"vertices" for:@"shapes"];
  [self loadMesh:body as:@"skin" for:@"people"];

  if (model) [self loadModel:model];

  if (![self loadShaders]) fail(@"the shaders did not load");
  [self loadFont:font];
  [self loadMaterials:materials];
  [self loadLight:light];
  if (looks) [self loadLooks:looks];
  [self makeSamplers];
  return self;
}

// Vertex count, index count, 32 bytes per vertex, then the indices.
- (void)loadMesh:(NSData *)mesh as:(NSString *)name for:(NSString *)drawn {
  const uint8_t *m = mesh.bytes;
  if (mesh.length < 8 || mesh.length != 8 + word(m, 0) * 32ul + word(m, 1) * 4ul) fail(@"%@: damaged mesh", name);
  size_t vertexBytes = word(m, 0) * 32;
  _meshes[name] = [_device newBufferWithBytes:m + 8 length:vertexBytes options:0];
  _indices[drawn] = [_device newBufferWithBytes:m + 8 + vertexBytes length:word(m, 1) * 4 options:0];
}

// Magic, vertex count, index count, spare, 32 bytes per vertex, then the indices.
- (void)loadModel:(NSData *)model {
  const uint8_t *m = model.bytes;
  if (model.length < 16 || word(m, 0) != 0x4c444f4d) fail(@"damaged model");
  size_t vertexBytes = word(m, 1) * 32ul, indexBytes = word(m, 2) * 4ul;
  if (model.length != 16 + vertexBytes + indexBytes) fail(@"the model has the wrong length");
  _meshes[@"model"] = [_device newBufferWithBytes:m + 16 length:MAX(vertexBytes, 32) options:0];
  _modelIndices = [_device newBufferWithBytes:m + 16 + vertexBytes length:MAX(indexBytes, 4) options:0];
}

// Size, layers, mips and a spare word, then for colour and for detail: every mip, largest first, all layers in each.
- (void)loadMaterials:(NSString *)path {
  NSData *data = [NSData dataWithContentsOfFile:path];
  const uint8_t *m = data.bytes;
  if (data.length < 16) fail(@"cannot read %@", path);
  uint32_t size = word(m, 0), layers = word(m, 1), mips = word(m, 2);
  size_t at = 16;
  for (NSString *kind in @[ @"color", @"detail" ]) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor new];
    d.textureType = MTLTextureType2DArray;
    d.pixelFormat = [kind isEqual:@"color"] ? MTLPixelFormatRGBA8Unorm_sRGB : MTLPixelFormatRGBA8Unorm;
    d.width = d.height = size;
    d.arrayLength = layers;
    d.mipmapLevelCount = mips;
    id<MTLTexture> t = [_device newTextureWithDescriptor:d];
    for (uint32_t mip = 0; mip < mips; mip++) {
      NSUInteger side = MAX(1u, size >> mip);
      for (uint32_t layer = 0; layer < layers; layer++, at += side * side * 4) {
        if (at + side * side * 4 > data.length) fail(@"%@ is cut short", path);
        [t replaceRegion:MTLRegionMake2D(0, 0, side, side) mipmapLevel:mip slice:layer withBytes:m + at
             bytesPerRow:side * 4 bytesPerImage:side * side * 4];
      }
    }
    _textures[_graph[@"materials"][kind]] = t;
  }
}

// Magic, version, width, height, layers, sight width and height, bytes of the description; then the description, the
// layers and the sight picture. Without a file, everything is one empty texel.
- (void)loadLight:(NSData *)light {
  NSDictionary *names = _graph[@"light"];
  NSUInteger about = [names[@"info_bytes"] unsignedIntegerValue];
  if (!light) {
    uint32_t head[] = {0x4554494c, 1, 1, 1, 1, 1, 1, (uint32_t)about};
    NSMutableData *empty = [NSMutableData dataWithBytes:head length:32];
    [empty increaseLengthBy:about + 8 + 4];
    light = empty;
  } else {
    _hasLight = YES;
  }
  const uint8_t *m = light.bytes;
  if (light.length < 96 || word(m, 0) != 0x4554494c || word(m, 1) != 1 || word(m, 7) != about) fail(@"damaged light file");
  NSUInteger w = _lightWidth = word(m, 2), h = _lightHeight = word(m, 3), layers = word(m, 4);
  NSUInteger sw = word(m, 5), sh = word(m, 6);
  if (light.length != 32 + about + w * h * layers * 8 + sw * sh * 4) fail(@"the light file has the wrong length");
  m += 32;
  _meshes[names[@"info"]] = [_device newBufferWithBytes:m length:about options:0];
  m += about;
  MTLTextureDescriptor *d = [MTLTextureDescriptor new];
  d.textureType = MTLTextureType2DArray;
  d.pixelFormat = MTLPixelFormatRGBA16Float;
  d.width = w;
  d.height = h;
  d.arrayLength = layers;
  id<MTLTexture> parts = [_device newTextureWithDescriptor:d];
  for (NSUInteger i = 0; i < layers; i++, m += w * h * 8) {
    [parts replaceRegion:MTLRegionMake2D(0, 0, w, h) mipmapLevel:0 slice:i withBytes:m bytesPerRow:w * 8 bytesPerImage:w * h * 8];
  }
  _textures[names[@"parts"]] = parts;
  d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRG16Float width:sw height:sh mipmapped:NO];
  id<MTLTexture> sight = [_device newTextureWithDescriptor:d];
  [sight replaceRegion:MTLRegionMake2D(0, 0, sw, sh) mipmapLevel:0 withBytes:m bytesPerRow:sw * 4];
  _textures[names[@"sight"]] = sight;
}

// The characters, laid out as in docs/architecture.md.
- (void)loadLooks:(NSData *)file {
  const uint8_t *m = file.bytes;
  if (file.length < 64 || word(m, 0) != 0x4b4f4f4c || word(m, 1) != 1) fail(@"damaged looks file");
  uint32_t looks = word(m, 2), parts = word(m, 3), materials = word(m, 4), vertices = word(m, 5), indices = word(m, 6);
  uint32_t images = word(m, 7), size = word(m, 8), mips = word(m, 9);
  size_t texels = 0;
  for (uint32_t mip = 0; mip < mips && mip < 32; mip++) texels += (size_t)MAX(1u, size >> mip) * MAX(1u, size >> mip);
  if (images != materials * 3 || word(m, 10) + looks * 16ul > file.length || word(m, 11) + parts * 16ul > file.length ||
      word(m, 12) + vertices * 48ul > file.length || word(m, 13) + indices * 4ul > file.length ||
      word(m, 14) + images * texels * 4 > file.length) {
    fail(@"the looks file is cut short");
  }
  const uint8_t *about = m + word(m, 10), *part = m + word(m, 11), *corners = m + word(m, 13);
  id<MTLBuffer> skin = [_device newBufferWithBytes:m + word(m, 12) length:MAX(vertices * 48ul, 48) options:0];
  uint32_t *paint = skin.contents;
  // Each corner learns its material and kind, so that one draw can hold many parts.
  for (uint32_t p = 0; p < parts; p++) {
    uint32_t first = word(part, p * 4), count = word(part, p * 4 + 1), material = word(part, p * 4 + 2), kind = word(part, p * 4 + 3);
    if ((size_t)first + count > indices || material >= materials || kind > 2) fail(@"damaged looks file");
    for (uint32_t i = first; i < first + count; i++) {
      uint32_t corner = word(corners, i);
      if (corner >= vertices) fail(@"damaged looks file");
      paint[corner * 12ul + 11] = material | kind << 8;
    }
  }
  NSMutableData *sorted = [NSMutableData new], *ranges = [NSMutableData dataWithLength:looks * sizeof(LookRange)];
  LookRange *range = ranges.mutableBytes;
  for (uint32_t l = 0; l < looks; l++) {
    uint32_t first = word(about, l * 4), count = word(about, l * 4 + 1);
    if ((size_t)first + count > parts) fail(@"damaged looks file");
    for (uint32_t holes = 0; holes < 2; holes++) {
      range[l].from[holes] = (uint32_t)(sorted.length / 4);
      for (uint32_t p = first; p < first + count; p++) {
        // Eyes, kind 2, are solid too; only the shader treats them differently.
        if ((word(part, p * 4 + 3) == 1) == holes) [sorted appendBytes:corners + word(part, p * 4) * 4ul length:word(part, p * 4 + 1) * 4ul];
      }
      range[l].count[holes] = (uint32_t)(sorted.length / 4) - range[l].from[holes];
    }
  }
  _looks = looks;
  _lookRanges = ranges;
  _lookIndices = [_device newBufferWithBytes:sorted.bytes length:MAX(sorted.length, 4) options:0];
  _meshes[_graph[@"looks"][@"vertices"]] = skin;

  NSArray<NSString *> *names = _graph[@"looks"][@"images"];
  for (NSUInteger i = 0; i < names.count; i++) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor new];
    d.textureType = MTLTextureType2DArray;
    d.pixelFormat = i ? MTLPixelFormatRGBA8Unorm : MTLPixelFormatRGBA8Unorm_sRGB;
    d.width = d.height = size;
    d.arrayLength = materials;
    d.mipmapLevelCount = mips;
    _textures[names[i]] = [_device newTextureWithDescriptor:d];
  }
  m += word(m, 14);
  for (uint32_t image = 0; image < images; image++) {
    for (uint32_t mip = 0; mip < mips; mip++) {
      NSUInteger side = MAX(1u, size >> mip);
      [_textures[names[image % 3]] replaceRegion:MTLRegionMake2D(0, 0, side, side) mipmapLevel:mip slice:image / 3 withBytes:m
                                     bytesPerRow:side * 4 bytesPerImage:side * side * 4];
      m += side * side * 4;
    }
  }
}

// Who is drawn with what. Neighbours who look the same share a draw. Whoever has a look that is not in the file is a
// mannequin.
- (NSDictionary<NSString *, NSData *> *)crowd:(const uint8_t *)people count:(uint32_t)total size:(size_t)size {
  NSMutableData *plain = [NSMutableData new], *solid = [NSMutableData new], *cut = [NSMutableData new];
  uint32_t (^look)(uint32_t) = ^(uint32_t i) {
    uint32_t l = word(people + i * size, 3);
    return l > self->_looks ? 0u : l;
  };
  const LookRange *ranges = _lookRanges.bytes;
  for (uint32_t first = 0, end; first < total; first = end) {
    uint32_t worn = look(first);
    for (end = first + 1; end < total && look(end) == worn;) end++;
    if (!worn) {
      Group g = {0, (uint32_t)(_indices[@"people"].length / 4), first, end - first};
      [plain appendBytes:&g length:sizeof g];
      continue;
    }
    NSMutableData *lists[] = {solid, cut};
    for (int holes = 0; holes < 2; holes++) {
      Group g = {ranges[worn - 1].from[holes], ranges[worn - 1].count[holes], first, end - first};
      if (g.count) [lists[holes] appendBytes:&g length:sizeof g];
    }
  }
  return @{@"people" : plain, @"looks" : solid, @"looks_cut" : cut};
}

- (void)loadFont:(NSString *)path {
  NSDictionary *f = _graph[@"font"];
  NSUInteger w = [f[@"width"] unsignedIntegerValue], h = [f[@"height"] unsignedIntegerValue];
  NSData *data = [NSData dataWithContentsOfFile:path];
  if (data.length != w * h) fail(@"%@ is not a %lu x %lu font atlas", path, w, h);
  MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:pixelFormat(f[@"format"])
                                                                               width:w height:h mipmapped:NO];
  id<MTLTexture> t = [_device newTextureWithDescriptor:d];
  [t replaceRegion:MTLRegionMake2D(0, 0, w, h) mipmapLevel:0 withBytes:data.bytes bytesPerRow:w];
  _textures[f[@"name"]] = t;
}

- (void)makeSamplers {
  [_graph[@"samplers"] enumerateKeysAndObjectsUsingBlock:^(NSString *name, NSDictionary *s, BOOL *stop) {
    MTLSamplerDescriptor *d = [MTLSamplerDescriptor new];
    if ([s[@"filter"] isEqual:@"linear"]) d.minFilter = d.magFilter = MTLSamplerMinMagFilterLinear;
    if ([s[@"address"] isEqual:@"repeat"]) d.sAddressMode = d.tAddressMode = MTLSamplerAddressModeRepeat;
    if ([s[@"mip"] isEqual:@"linear"]) d.mipFilter = MTLSamplerMipFilterLinear;
    if ([s[@"compare"] isEqual:@"less-equal"]) d.compareFunction = MTLCompareFunctionLessEqual;
    self->_samplers[name] = [self->_device newSamplerStateWithDescriptor:d];
  }];
}

- (BOOL)loadShaders {
  NSError *error;
  NSData *json = [NSData dataWithContentsOfFile:_graphPath];
  NSDictionary *graph = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:&error] : nil;
  if (!graph) {
    fprintf(stderr, "host_mac: graph.json: %s\n", error.localizedDescription.UTF8String ?: "cannot be read");
    return NO;
  }
  NSMutableDictionary *libraries = [NSMutableDictionary new], *pipelines = [NSMutableDictionary new];
  for (NSDictionary *pass in graph[@"passes"]) {
    for (NSDictionary *draw in pass[@"draws"]) {
      NSString *name = draw[@"shader"];
      if (!libraries[name]) {
        NSString *path = [_shaderDir stringByAppendingPathComponent:[name stringByAppendingString:@".metal"]];
        NSString *source = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:&error];
        MTLCompileOptions *options = [MTLCompileOptions new];
        // Fast maths would let Metal reorder sums and drift away from the web picture.
        options.mathMode = MTLMathModeSafe;
        // Two pipelines with one vertex function must agree on every depth.
        options.preserveInvariance = YES;
        id<MTLLibrary> library = source ? [_device newLibraryWithSource:source options:options error:&error] : nil;
        if (!library) {
          fprintf(stderr, "host_mac: %s: %s\n", name.UTF8String, error.localizedDescription.UTF8String);
          return NO;
        }
        libraries[name] = library;
      }
      MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
      d.label = draw[@"vertex"];
      d.vertexFunction = [libraries[name] newFunctionWithName:draw[@"vertex"]];
      if (draw[@"fragment"]) d.fragmentFunction = [libraries[name] newFunctionWithName:draw[@"fragment"]];
      if (!d.vertexFunction || (draw[@"fragment"] && !d.fragmentFunction)) {
        fprintf(stderr, "host_mac: %s: missing entry point\n", name.UTF8String);
        return NO;
      }
      NSDictionary *target = graph[@"textures"][pass[@"color"][@"texture"] ?: @""];
      if (pass[@"color"]) {
        d.colorAttachments[0].pixelFormat = target ? pixelFormat(target[@"format"]) : MTLPixelFormatRGBA8Unorm;
        if ([draw[@"paint"] isEqual:@NO]) d.colorAttachments[0].writeMask = MTLColorWriteMaskNone;
        if ([draw[@"blend"] isEqual:@"premultiplied"]) {
          MTLRenderPipelineColorAttachmentDescriptor *c = d.colorAttachments[0];
          c.blendingEnabled = YES;
          c.sourceRGBBlendFactor = c.sourceAlphaBlendFactor = MTLBlendFactorOne;
          c.destinationRGBBlendFactor = c.destinationAlphaBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
        }
      }
      NSDictionary *depth = graph[@"textures"][pass[@"depth"][@"texture"] ?: @""];
      if (depth) d.depthAttachmentPixelFormat = pixelFormat(depth[@"format"]);
      d.rasterSampleCount = [(target ?: depth)[@"samples"] ?: @1 unsignedIntegerValue];
      id<MTLRenderPipelineState> pipeline = [_device newRenderPipelineStateWithDescriptor:d error:&error];
      if (!pipeline) {
        fprintf(stderr, "host_mac: %s: %s\n", name.UTF8String, error.localizedDescription.UTF8String);
        return NO;
      }
      pipelines[[self keyFor:draw in:pass]] = pipeline;
    }
  }
  _graph = graph;
  _pipelines = pipelines;
  return YES;
}

- (NSString *)keyFor:(NSDictionary *)draw in:(NSDictionary *)pass {
  return [NSString stringWithFormat:@"%@/%@/%@", pass[@"name"], draw[@"vertex"], draw[@"fragment"]];
}

- (id<MTLTexture>)targetWidth:(NSUInteger)w height:(NSUInteger)h format:(MTLPixelFormat)format samples:(NSUInteger)samples {
  MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:format width:w height:h mipmapped:NO];
  d.storageMode = MTLStorageModePrivate;
  d.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
  if (samples > 1) {
    d.textureType = MTLTextureType2DMultisample;
    d.sampleCount = samples;
  }
  return [_device newTextureWithDescriptor:d];
}

- (void)resizeTo:(NSUInteger)width by:(NSUInteger)height scale:(double)scale {
  _renderWidth = MAX(1, (NSUInteger)lround(width * scale));
  _renderHeight = MAX(1, (NSUInteger)lround(height * scale));
  [_graph[@"textures"] enumerateKeysAndObjectsUsingBlock:^(NSString *name, NSDictionary *t, BOOL *stop) {
    BOOL light = [t[@"size"] isEqual:@"light"];
    BOOL fixed = light || [t[@"size"] isKindOfClass:NSArray.class];
    if (fixed && self->_textures[name]) return;
    // Some pictures are a half, a quarter and so on of the drawing size, rounded up.
    NSUInteger part = [t[@"divide"] ?: @1 unsignedIntegerValue];
    self->_textures[name] = [self targetWidth:light ? self->_lightWidth : fixed ? [t[@"size"][0] unsignedIntegerValue] : (self->_renderWidth + part - 1) / part
                                       height:light ? self->_lightHeight : fixed ? [t[@"size"][1] unsignedIntegerValue] : (self->_renderHeight + part - 1) / part
                                       format:pixelFormat(t[@"format"])
                                      samples:[t[@"samples"] ?: @1 unsignedIntegerValue]];
  }];
  _textures[@"output"] = _textures[@"image"];
  _scaler = nil;
  if (_renderWidth == width && _renderHeight == height) return;

  if (![MTLFXSpatialScalerDescriptor supportsDevice:_device]) fail(@"this Mac has no MetalFX; use --scale 1");
  MTLFXSpatialScalerDescriptor *d = [MTLFXSpatialScalerDescriptor new];
  d.inputWidth = _renderWidth;
  d.inputHeight = _renderHeight;
  d.outputWidth = width;
  d.outputHeight = height;
  d.colorTextureFormat = d.outputTextureFormat = MTLPixelFormatRGBA8Unorm;
  d.colorProcessingMode = MTLFXSpatialScalerColorProcessingModePerceptual;
  _scaler = [d newSpatialScalerWithDevice:_device];
  if (!_scaler) fail(@"MetalFX refused %lux%lu to %lux%lu", _renderWidth, _renderHeight, width, height);
  MTLTextureDescriptor *o = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                               width:width height:height mipmapped:NO];
  o.storageMode = MTLStorageModePrivate;
  o.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead | _scaler.outputTextureUsage;
  _textures[@"output"] = [_device newTextureWithDescriptor:o];
}

- (void)fill:(NSString *)name with:(const uint8_t *)bytes length:(size_t)length {
  id<MTLBuffer> buffer = _buffers[_slot][name];
  if (buffer.length < MAX(length, 64)) {
    buffer = [_device newBufferWithLength:MAX(length * 2, 1024) options:MTLResourceStorageModeShared];
    _buffers[_slot][name] = buffer;
  }
  memcpy(buffer.contents, bytes, length);
}

- (id<MTLDepthStencilState>)depthState:(NSDictionary *)draw {
  NSString *mode = draw[@"depth"] ?: @"always";
  BOOL write = ![mode isEqual:@"always"] && ![draw[@"write"] isEqual:@NO];
  NSString *key = write ? [mode stringByAppendingString:@"/write"] : mode;
  if (!_depths[key]) {
    MTLDepthStencilDescriptor *d = [MTLDepthStencilDescriptor new];
    d.depthWriteEnabled = write;
    d.depthCompareFunction = [mode isEqual:@"less"]      ? MTLCompareFunctionLess
                             : [mode isEqual:@"greater"] ? MTLCompareFunctionGreater
                             : [mode isEqual:@"greater-equal"] ? MTLCompareFunctionGreaterEqual
                                                         : MTLCompareFunctionAlways;
    _depths[key] = [_device newDepthStencilStateWithDescriptor:d];
  }
  return _depths[key];
}

// `read` lets a shader's name stand for another texture, so that one shader can work through a chain of them.
- (void)bind:(NSArray *)names reading:(NSDictionary *)read to:(id<MTLRenderCommandEncoder>)encoder {
  for (NSString *variable in names) {
    NSUInteger slot = [_graph[@"bindings"][variable] unsignedIntegerValue];
    NSString *name = read[variable] ?: variable;
    id<MTLBuffer> buffer = _meshes[name] ?: _buffers[_slot][name];
    if (buffer) {
      [encoder setVertexBuffer:buffer offset:0 atIndex:slot];
      [encoder setFragmentBuffer:buffer offset:0 atIndex:slot];
    } else if (_textures[name]) {
      [encoder setFragmentTexture:_textures[name] atIndex:slot];
    } else if (_samplers[name]) {
      [encoder setFragmentSamplerState:_samplers[name] atIndex:slot];
    } else {
      fail(@"graph.json binds %@, which does not exist", name);
    }
  }
}

- (id<MTLTexture>)draw:(const uint8_t *)packet length:(size_t)length into:(id<MTLCommandBuffer>)commands {
  NSDictionary *layout = _graph[@"packet"];
  if (length < 32 || word(packet, 0) != 0x46415453) fail(@"the demo did not return a frame packet");
  if (word(packet, 1) != [layout[@"version"] unsignedIntValue]) {
    fail(@"packet version %u, but graph.json has %@. Rebuild the demo.", word(packet, 1), layout[@"version"]);
  }
  size_t (^bytes)(NSString *) = ^(NSString *name) { return (size_t)[layout[name] unsignedLongValue]; };
  NSDictionary<NSString *, NSNumber *> *counts = @{
    @"shapes" : @(word(packet, 2)), @"glyphs" : @(word(packet, 3)),
    @"signs" : @(word(packet, 7)),
  };
  // The parts in the order they follow each other.
  NSArray *names = @[ @"globals", @"shapes", @"glyphs", @"people", @"bones", @"signs", @"placements", @"draws", @"lamps" ];
  // Every view has its own list of draws, one after another.
  NSMutableDictionary<NSString *, NSNumber *> *layers = [NSMutableDictionary new], *firsts = [NSMutableDictionary new];
  uint32_t drawCount = 0;
  NSArray *views = @[
    @"solid", @"solid_sun", @"solid_far", @"glass", @"mirrors", @"solid_in_first", @"mirrors_in_first",
    @"glass_in_first", @"solid_in_second", @"mirrors_in_second", @"glass_in_second"
  ];
  for (NSUInteger i = 0; i < views.count; i++) {
    firsts[views[i]] = @(drawCount);
    layers[views[i]] = @(word(packet, 9 + i));
    drawCount += word(packet, 9 + i);
  }
  if (word(packet, 21) && !_hasLight) fail(@"the demo shows light, but nobody worked it out: is stage_light missing?");
  if (drawCount && !_modelIndices) fail(@"the demo places models but offers no stage_model");
  size_t sizes[] = {
      bytes(@"globals"), word(packet, 2) * bytes(@"shape"), word(packet, 3) * bytes(@"glyph"),
      word(packet, 6) * bytes(@"person"), word(packet, 6) * bytes(@"bones") * bytes(@"bone"),
      word(packet, 7) * bytes(@"sign"), word(packet, 8) * bytes(@"placement"), drawCount * bytes(@"draw"),
      word(packet, 20) * bytes(@"lamp"),
  };
  size_t total = bytes(@"header");
  for (NSUInteger i = 0; i < names.count; i++) total += sizes[i];
  if (total != length) fail(@"the frame packet has the wrong length");

  double before = _meter ? CACurrentMediaTime() : 0;
  dispatch_semaphore_wait(_free, DISPATCH_TIME_FOREVER);
  if (_meter) [_meter begin:commands packet:packet waited:CACurrentMediaTime() - before];
  _meter.frame.width = (uint32_t)_renderWidth;
  _meter.frame.height = (uint32_t)_renderHeight;
  _slot = (_slot + 1) % SLOTS;
  dispatch_semaphore_t done = _free;
  [commands addCompletedHandler:^(id<MTLCommandBuffer> b) { dispatch_semaphore_signal(done); }];
  const uint8_t *part = packet + bytes(@"header");
  const uint8_t *draws = part;
  for (NSUInteger i = 0; i < 7; i++) draws += sizes[i];
  _people = word(packet, 6);
  NSDictionary<NSString *, NSData *> *crowd = [self crowd:part + sizes[0] + sizes[1] + sizes[2] count:_people size:bytes(@"person")];
  for (NSUInteger i = 0; i < names.count; part += sizes[i++]) [self fill:names[i] with:part length:sizes[i]];

  for (NSDictionary *pass in _graph[@"passes"]) {
    if ([pass[@"name"] isEqual:@"enlarge"]) continue;  // MetalFX, just below, does this on the Mac
    // Where on the screen this pass has its mirror: left, top, width, height.
    uint32_t window = 22 + [pass[@"mirror"] unsignedIntValue] * 4;
    if (pass[@"mirror"] && !word(packet, window + 2)) continue;
    if ([pass[@"when"] isEqual:@"lit"] && !word(packet, 21)) continue;
    if (pass[@"view"] && word(packet, 31) != [pass[@"view"] unsignedIntValue]) continue;
    if ([pass[@"when"] isEqual:@"open"] && !word(packet, 30)) continue;
    if ([pass[@"when"] isEqual:@"studio"] && word(packet, 30)) continue;
    NSDictionary *color = pass[@"color"], *depth = pass[@"depth"];
    if ([pass[@"name"] isEqual:@"overlay"] && _scaler) {
      _scaler.colorTexture = _textures[@"image"];
      _scaler.outputTexture = _textures[@"output"];
      [_scaler encodeToCommandBuffer:commands];
    }
    MTLRenderPassDescriptor *d = [MTLRenderPassDescriptor new];
    if (color) {
      MTLRenderPassColorAttachmentDescriptor *c = d.colorAttachments[0];
      c.texture = _textures[color[@"texture"]];
      NSArray *clear = color[@"clear"];
      c.loadAction = clear ? MTLLoadActionClear : MTLLoadActionLoad;
      if (clear) c.clearColor = MTLClearColorMake([clear[0] doubleValue], [clear[1] doubleValue],
                                                  [clear[2] doubleValue], [clear[3] doubleValue]);
      c.storeAction = MTLStoreActionStore;
      if (color[@"resolve"]) {
        c.resolveTexture = _textures[color[@"resolve"]];
        c.storeAction = MTLStoreActionMultisampleResolve;
      }
    }
    if (depth) {
      d.depthAttachment.texture = _textures[depth[@"texture"]];
      d.depthAttachment.loadAction = MTLLoadActionClear;
      d.depthAttachment.clearDepth = [depth[@"clear"] doubleValue];
      d.depthAttachment.storeAction =
          d.depthAttachment.texture.sampleCount > 1 ? MTLStoreActionDontCare : MTLStoreActionStore;
    }
    PassCost *cost = [_meter pass:pass[@"name"] in:d];
    id<MTLRenderCommandEncoder> encoder = [commands renderCommandEncoderWithDescriptor:d];
    encoder.label = pass[@"name"];
    // Only the part of the screen that the mirror covers.
    if (pass[@"mirror"]) {
      [encoder setScissorRect:(MTLScissorRect){word(packet, window), word(packet, window + 1), word(packet, window + 2), word(packet, window + 3)}];
    }
    // WebGPU treats counter-clockwise triangles as facing the camera; Metal's default is the opposite.
    [encoder setFrontFacingWinding:MTLWindingCounterClockwise];
    for (NSDictionary *draw in pass[@"draws"]) {
      [encoder setRenderPipelineState:_pipelines[[self keyFor:draw in:pass]]];
      [encoder setCullMode:[draw[@"cull"] isEqual:@"back"]    ? MTLCullModeBack
                           : [draw[@"cull"] isEqual:@"front"] ? MTLCullModeFront
                                                              : MTLCullModeNone];
      if (depth) [encoder setDepthStencilState:[self depthState:draw]];
      NSString *kind = draw[@"draw"];
      if (layers[kind] && !layers[kind].unsignedIntValue) continue;
      if (crowd[kind] && !crowd[kind].length) continue;
      [self bind:draw[@"bind"] reading:draw[@"read"] to:encoder];
      if (layers[kind]) {
        uint32_t first = firsts[kind].unsignedIntValue;
        for (uint32_t i = first; i < first + layers[kind].unsignedIntValue; i++) {
          const uint8_t *one = draws + i * bytes(@"draw");
          [cost drew:word(one, 1) copies:word(one, 3)];
          [encoder drawIndexedPrimitives:MTLPrimitiveTypeTriangle indexCount:word(one, 1) indexType:MTLIndexTypeUInt32
                             indexBuffer:_modelIndices indexBufferOffset:word(one, 0) * 4ul instanceCount:word(one, 3)
                              baseVertex:0 baseInstance:word(one, 2)];
        }
        continue;
      }
      if (crowd[kind]) {
        const Group *groups = crowd[kind].bytes;
        for (NSUInteger i = 0; i < crowd[kind].length / sizeof(Group); i++) {
          [cost drew:(uint32_t)groups[i].count copies:(uint32_t)groups[i].copies];
          [encoder drawIndexedPrimitives:MTLPrimitiveTypeTriangle indexCount:groups[i].count indexType:MTLIndexTypeUInt32
                             indexBuffer:_indices[kind] ?: _lookIndices indexBufferOffset:groups[i].from * 4ul
                           instanceCount:groups[i].copies baseVertex:0 baseInstance:groups[i].first];
        }
        continue;
      }
      NSUInteger count = counts[kind].unsignedIntegerValue;
      if ([kind isEqual:@"fullscreen"]) {
        [cost drew:3 copies:1];
        [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
      } else if (count && _indices[kind]) {
        [cost drew:(uint32_t)_indices[kind].length / 4 copies:(uint32_t)count];
        [encoder drawIndexedPrimitives:MTLPrimitiveTypeTriangle indexCount:_indices[kind].length / 4
                             indexType:MTLIndexTypeUInt32 indexBuffer:_indices[kind] indexBufferOffset:0
                         instanceCount:count];
      } else if (count) {
        [cost drew:6 copies:(uint32_t)count];
        [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:6 instanceCount:count];
      }
    }
    [encoder endEncoding];
  }
  return _textures[@"output"];
}
@end
