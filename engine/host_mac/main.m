// Usage: host_mac --library DEMO.dylib --graph graph.json --shaders DIR --font font.r8
//        --body people.body --motion people.motion --keys keys.json --materials materials.pack [options]
//   --light FILE           what tools/light worked out for this demo
//   --looks FILE           characters, see docs/architecture.md; --look N makes the player the Nth of them
//   --describe FILE        write the model and what the light tool needs to know, or nothing if it needs none, and stop
//   --width N --height N   output size (1280 x 720)
//   --scale S              draw at S times the size and rebuild with MetalFX (1)
//   --seed N               seed handed to the demo (1)
//   --window               play live. --save-input FILE keeps what you pressed, --settings FILE the menu choices
//   --saves DIR            where the saves of this demo are, for --window
//   --load FILE            begin from this save
//   --from A --to B --step N   otherwise: write ticks A..B, every Nth, to stdout as raw RGBA
//   --input FILE           replay a saved input file
//   --tools N              offer the developer tools and start with this much of them: 0 none, 1 frame rate, 2 all
//   --view N               start with a developer view (0)
//   --measured DIR         where a window writes what it measures
//   --profile FILE         measure the ticks A..B instead of writing them, --repeat N times, for each of --variants;
//                          --dump DIR keeps the packets and the model
//   --spin SECONDS         work without the graphics card, over and over
//   --capture FILE         save tick A for Xcode; needs MTL_CAPTURE_ENABLED=1
//   --hashes FILE          write one checksum per packet, to compare with the web build
#import "demo.h"
#import "gpu.h"
#import "tools.h"
#import "saves.h"
#import "window.h"

static NSString *option(NSString *name) { return [NSUserDefaults.standardUserDefaults stringForKey:name]; }

static NSString *required(NSString *name) {
  NSString *value = option(name);
  if (!value) fail(@"missing --%@", name);
  return value;
}

static NSData *contents(NSString *name) {
  NSData *data = [NSData dataWithContentsOfFile:required(name)];
  if (!data) fail(@"cannot read %@", option(name));
  return data;
}

static double number(NSString *name, double otherwise) { return option(name) ? option(name).doubleValue : otherwise; }

static uint64_t checksum(NSData *data) {
  const uint8_t *bytes = data.bytes;
  uint64_t hash = 0xcbf29ce484222325u;
  for (NSUInteger i = 0; i < data.length; i++) hash = (hash ^ bytes[i]) * 0x100000001b3u;
  return hash;
}

static void writeFrames(Demo *demo, Gpu *gpu, NSUInteger width, NSUInteger height) {
  uint64_t from = number(@"from", 0), to = number(@"to", from), step = MAX(1, number(@"step", 1));
  NSData *inputs = option(@"input") ? [NSData dataWithContentsOfFile:option(@"input")] : [NSData new];
  if (!inputs) fail(@"cannot read %@", option(@"input"));
  NSMutableString *hashes = [NSMutableString new];
  size_t bytes = width * height * 4;
  id<MTLBuffer> pixels = [gpu.device newBufferWithLength:bytes options:MTLResourceStorageModeShared];
  uint8_t idle[INPUT_BYTES] = {0};
  double gpuTime = 0;
  uint64_t count = 0;
  for (uint64_t tick = from; tick <= to; tick += step) {
    @autoreleasepool {
      while (demo.ticks < tick) {
        BOOL recorded = (demo.ticks + 1) * INPUT_BYTES <= inputs.length;
        [demo tick:recorded ? (const uint8_t *)inputs.bytes + demo.ticks * INPUT_BYTES : idle];
      }
      NSData *packet = [demo frameForWidth:gpu.renderWidth height:gpu.renderHeight];
      [hashes appendFormat:@"%llu %016llx\n", tick, checksum(packet)];
      id<MTLCommandBuffer> commands = [gpu.queue commandBuffer];
      id<MTLTexture> image = [gpu draw:packet.bytes length:packet.length into:commands];
      id<MTLBlitCommandEncoder> blit = [commands blitCommandEncoder];
      [blit copyFromTexture:image sourceSlice:0 sourceLevel:0 sourceOrigin:MTLOriginMake(0, 0, 0)
                 sourceSize:MTLSizeMake(width, height, 1) toBuffer:pixels destinationOffset:0
          destinationBytesPerRow:width * 4 destinationBytesPerImage:bytes];
      [blit endEncoding];
      [commands commit];
      [commands waitUntilCompleted];
      if (commands.error) fail(@"the GPU stopped: %@", commands.error.localizedDescription);
      gpuTime += commands.GPUEndTime - commands.GPUStartTime;
      count++;
      if (fwrite(pixels.contents, 1, bytes, stdout) != bytes) fail(@"the output closed early");
    }
  }
  fflush(stdout);
  if (option(@"hashes")) [hashes writeToFile:option(@"hashes") atomically:YES encoding:NSUTF8StringEncoding error:nil];
  fprintf(stderr, "metal: %llu frames, %.2f ms GPU each\n", count, gpuTime / count * 1000);
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    // The system parses "-name value"; accept the usual two dashes as well.
    NSMutableDictionary *options = [NSMutableDictionary new];
    for (int i = 1; i < argc; i++) {
      if (strncmp(argv[i], "--", 2)) fail(@"unexpected argument %s", argv[i]);
      NSString *name = @(argv[i] + 2);
      BOOL alone = i + 1 == argc || !strncmp(argv[i + 1], "--", 2);
      options[name] = alone ? @"1" : @(argv[++i]);
    }
    [NSUserDefaults.standardUserDefaults setVolatileDomain:options forName:NSArgumentDomain];

    NSUInteger width = number(@"width", 1280), height = number(@"height", 720);
    double scale = number(@"scale", 1);
    if (width < 1 || height < 1 || width > 8192 || height > 8192) fail(@"the size must be 1 to 8192");
    if (scale < 0.34 || scale > 1) fail(@"--scale must be 0.34 to 1");
    Demo *demo = [[Demo alloc] initWithLibrary:required(@"library") seed:number(@"seed", 1)
                                       motion:contents(@"motion")];
    if (option(@"describe")) {
      NSData *light = demo.light;
      NSMutableData *both = [NSMutableData dataWithData:light ? demo.model : [NSData new]];
      if (light) [both appendData:light];
      [both writeToFile:option(@"describe") atomically:YES];
      return 0;
    }
    Gpu *gpu = [[Gpu alloc] initWithGraph:required(@"graph") shaders:required(@"shaders") font:required(@"font")
                                     mesh:demo.mesh body:contents(@"body")
                                    model:demo.model
                                materials:required(@"materials")
                                    light:option(@"light") ? contents(@"light") : nil
                                    looks:option(@"looks") ? [NSData dataWithContentsOfFile:option(@"looks")] : nil];
    if (option(@"look")) {
      uint32_t told[] = {gpu.looks, (uint32_t)number(@"look", 0)};
      [demo tell:TELL_LOOKS bytes:[NSData dataWithBytes:told length:sizeof told]];
    }
    if (option(@"window")) fillSaves(demo, option(@"saves"));
    if (option(@"load") && ![demo tell:TELL_BEGIN bytes:contents(@"load")]) {
      fail(@"the demo refused %@: damaged, from a newer version, or of another demo", option(@"load"));
    }
    if (option(@"window")) {
      ToolOptions tools = {.ready = option(@"tools") != nil, .show = number(@"tools", 0), .view = number(@"view", 0), .folder = option(@"measured")};
      runWindow(demo, gpu, option(@"title") ?: @"stage", width, height, scale, option(@"shaders"), option(@"save-input"),
                required(@"keys"), option(@"settings"), option(@"saves"), tools);
    } else {
      [gpu resizeTo:width by:height scale:scale];
#if STAGE_TOOLS
      if (option(@"tools") || option(@"view")) [demo tell:TELL_TOOLS bytes:toolState(NO, number(@"tools", 0), number(@"view", 0), number(@"leave-out", 0))];
      uint64_t from = number(@"from", 0), to = number(@"to", from);
      NSData *inputs = option(@"input") ? contents(@"input") : nil;
      if (option(@"profile")) {
        profile(demo, gpu, option(@"profile"), option(@"dump"), from, to, MAX(1, number(@"step", 1)), inputs, MAX(1, number(@"repeat", 5)),
                [option(@"variants") ?: @"0" componentsSeparatedByString:@","]);
        return 0;
      }
      if (option(@"spin")) {
        spin(demo, gpu.renderWidth, gpu.renderHeight, from, to, inputs, number(@"spin", 5));
        return 0;
      }
      if (option(@"capture")) {
        static const uint8_t idle[INPUT_BYTES] = {0};
        while (demo.ticks < from) [demo tick:(demo.ticks + 1) * INPUT_BYTES <= inputs.length ? (const uint8_t *)inputs.bytes + demo.ticks * INPUT_BYTES : idle];
        capture(demo, gpu, option(@"capture"));
        return 0;
      }
#endif
      writeFrames(demo, gpu, width, height);
    }
  }
  return 0;
}
