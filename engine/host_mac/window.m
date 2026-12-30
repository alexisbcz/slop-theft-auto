#import "window.h"
#import "tools.h"
#import "saves.h"
#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <GameController/GameController.h>
#import <QuartzCore/QuartzCore.h>

// Same order as the fields and BUTTON_ bits in engine/stage/input.blood.
typedef struct {
  float moveX, moveY, lookX, lookY, mouseX, mouseY, pointerX, pointerY;
  uint32_t buttons, mouse;
  float wheel;
  uint32_t spare, keys[4];
} Input;
_Static_assert(sizeof(Input) == INPUT_BYTES, "input record size");

enum { JUMP = 1, SPRINT = 2, CROUCH = 4, ACTION = 8, PRIMARY = 16, SECONDARY = 32 };
enum { MENU = 1 << 16, UP = 1 << 17, DOWN = 1 << 18, LEFT = 1 << 19, RIGHT = 1 << 20 };
enum { NAME_BYTES = 8 };

/// What is printed on a key of the keyboard in use, or nil when it is not a plain character.
static NSString *printed(uint16_t code) {
  TISInputSourceRef source = TISCopyCurrentKeyboardLayoutInputSource();
  CFDataRef layout = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData);
  UniChar text[4];
  UniCharCount length = 0;
  UInt32 dead = 0;
  if (layout) {
    UCKeyTranslate((const UCKeyboardLayout *)CFDataGetBytePtr(layout), code, kUCKeyActionDisplay, 0, LMGetKbdType(),
                   kUCKeyTranslateNoDeadKeysMask, &dead, 4, &length, text);
  }
  CFRelease(source);
  if (!length) return nil;
  unichar c = [[NSString stringWithCharacters:text length:length].decomposedStringWithCanonicalMapping.uppercaseString
      characterAtIndex:0];
  return c > 32 && c < 127 ? [NSString stringWithCharacters:&c length:1] : nil;
}


@interface StageView : NSView
@end

@implementation StageView {
  @public
  Demo *demo;
  Gpu *gpu;
  double scale;
  NSString *shaders;
  CAMetalLayer *_metal;
  id<MTLRenderPipelineState> _copy;
  NSString *settings;
  NSString *saves;
  NSArray<NSDictionary *> *keyList;
  // Key codes held now, and those pressed since the last tick, so that a quick tap still counts.
  NSMutableSet<NSNumber *> *_keys, *_tapped;
  float _mouseX, _mouseY, _wheel;
  uint32_t _mouseButtons, _mouseTapped, _revision;
  BOOL _captured, _offered;
  double _last, _owed, _checked, _drawn;
  NSDate *_shaderDate;
  CGSize _size;
#if STAGE_TOOLS
  ToolOptions tools;
  Watch *_watch;
#endif
}

- (void)start {
  _keys = [NSMutableSet new];
  _tapped = [NSMutableSet new];
  [self sendNames];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(sendNames)
                                             name:NSTextInputContextKeyboardSelectionDidChangeNotification object:nil];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(letGo)
                                             name:NSWindowDidResignKeyNotification object:self.window];
  NSData *saved = settings ? [NSData dataWithContentsOfFile:settings] : nil;
  if (saved) [demo tell:TELL_SETTINGS bytes:saved];
#if STAGE_TOOLS
  if (tools.ready) [demo tell:TELL_TOOLS bytes:toolState(YES, tools.show, tools.view, 0)];
#endif
  _metal = [CAMetalLayer layer];
  _metal.device = gpu.device;
  _metal.pixelFormat = MTLPixelFormatBGRA8Unorm;
  CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  _metal.colorspace = srgb;
  CGColorSpaceRelease(srgb);
  self.layer = _metal;
  self.wantsLayer = YES;
  NSString *source = @"#include <metal_stdlib>\nusing namespace metal;\n"
                      "vertex float4 v(uint i [[vertex_id]]) { return float4(float2((i << 1) & 2, i & 2) * 2 - 1, 0, 1); }\n"
                      "fragment float4 f(float4 p [[position]], texture2d<float> t [[texture(0)]]) { return t.read(uint2(p.xy)); }";
  NSError *error;
  id<MTLLibrary> library = [gpu.device newLibraryWithSource:source options:nil error:&error];
  MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
  d.vertexFunction = [library newFunctionWithName:@"v"];
  d.fragmentFunction = [library newFunctionWithName:@"f"];
  d.colorAttachments[0].pixelFormat = _metal.pixelFormat;
  _copy = [gpu.device newRenderPipelineStateWithDescriptor:d error:&error];
  if (!_copy) fail(@"window: %@", error.localizedDescription);
  _shaderDate = [self shadersModified];
  CADisplayLink *link = [self displayLinkWithTarget:self selector:@selector(step:)];
  [link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

- (NSDate *)shadersModified {
  // The tools touch this file after all shaders are written.
  NSString *stamp = [shaders stringByAppendingPathComponent:@"stamp"];
  return [NSFileManager.defaultManager attributesOfItemAtPath:stamp error:nil].fileModificationDate;
}

- (BOOL)acceptsFirstResponder { return YES; }
- (void)keyDown:(NSEvent *)e {
  if (e.isARepeat) return;
  [_keys addObject:@(e.keyCode)];
  [_tapped addObject:@(e.keyCode)];
}
- (void)keyUp:(NSEvent *)e { [_keys removeObject:@(e.keyCode)]; }
// Shift, Control and Option arrive here instead of as key presses.
- (void)flagsChanged:(NSEvent *)e {
  static const struct { uint16_t code; NSEventModifierFlags flag; } sides[] = {
      {56, NX_DEVICELSHIFTKEYMASK}, {60, NX_DEVICERSHIFTKEYMASK}, {59, NX_DEVICELCTLKEYMASK},
      {62, NX_DEVICERCTLKEYMASK},   {58, NX_DEVICELALTKEYMASK},   {61, NX_DEVICERALTKEYMASK},
  };
  for (size_t i = 0; i < sizeof sides / sizeof *sides; i++) {
    if (sides[i].code != e.keyCode) continue;
    if (e.modifierFlags & sides[i].flag) {
      [_keys addObject:@(e.keyCode)];
      [_tapped addObject:@(e.keyCode)];
    } else {
      [_keys removeObject:@(e.keyCode)];
    }
  }
}

- (void)letGo {
  [_keys removeAllObjects];
  _mouseButtons = 0;
  [self capture:NO];
}

/// Hides the pointer and holds it in place while the demo is being played.
- (void)capture:(BOOL)wanted {
  wanted = wanted && self.window.isKeyWindow;
  if (wanted == _captured) return;
  _captured = wanted;
  CGAssociateMouseAndMouseCursorPosition(!wanted);
  if (wanted) [NSCursor hide]; else [NSCursor unhide];
}

- (void)sendNames {
  NSMutableData *names = [NSMutableData dataWithLength:keyList.count * NAME_BYTES];
  [keyList enumerateObjectsUsingBlock:^(NSDictionary *key, NSUInteger i, BOOL *stop) {
    NSString *name = key[@"name"];
    // Long names (SPACE) and number keys stay as they are.
    if (name.length == 1 && ![key[@"web"] hasPrefix:@"Digit"]) name = printed([key[@"mac"] unsignedShortValue]) ?: name;
    strncpy((char *)names.mutableBytes + i * NAME_BYTES, name.UTF8String, NAME_BYTES);
  }];
  [demo tell:TELL_NAMES bytes:names];
}

- (void)drag:(NSEvent *)e {
  _mouseX -= e.deltaX;
  _mouseY += e.deltaY;
}
- (void)mouseDown:(NSEvent *)e { _mouseButtons |= 1, _mouseTapped |= 1; }
- (void)mouseUp:(NSEvent *)e { _mouseButtons &= ~1u; }
- (void)rightMouseDown:(NSEvent *)e { _mouseButtons |= 2, _mouseTapped |= 2; }
- (void)rightMouseUp:(NSEvent *)e { _mouseButtons &= ~2u; }
- (void)mouseMoved:(NSEvent *)e {
  if (_captured) [self drag:e];
}
- (void)mouseDragged:(NSEvent *)e { [self drag:e]; }
- (void)rightMouseDragged:(NSEvent *)e { [self drag:e]; }

// In notches, positive away from the player whatever the system's scroll direction is. Trackpads report points.
- (void)scrollWheel:(NSEvent *)e {
  double turned = e.hasPreciseScrollingDeltas ? e.scrollingDeltaY / 40 : e.scrollingDeltaY;
  _wheel += e.directionInvertedFromDevice && !e.hasPreciseScrollingDeltas ? -turned : turned;
}

- (Input)input {
  Input i = {.mouseX = _mouseX, .mouseY = _mouseY, .pointerY = -1, .mouse = _mouseButtons | _mouseTapped, .wheel = _wheel};
  if (!_captured) {
    NSPoint p = [self convertPoint:self.window.mouseLocationOutsideOfEventStream fromView:nil];
    CGFloat unit = 1080 / self.bounds.size.height;
    i.pointerX = (p.x - self.bounds.size.width / 2) * unit;
    i.pointerY = (self.bounds.size.height - p.y) * unit;
  }
  for (NSUInteger n = 0; n < keyList.count; n++) {
    NSNumber *code = keyList[n][@"mac"];
    if ([_keys containsObject:code] || [_tapped containsObject:code]) i.keys[n / 32] |= 1u << (n % 32);
  }
  _mouseX = _mouseY = _wheel = _mouseTapped = 0;
  [_tapped removeAllObjects];

  GCExtendedGamepad *pad = GCController.current.extendedGamepad;
  if (pad) {
    float x = pad.leftThumbstick.xAxis.value, y = pad.leftThumbstick.yAxis.value;
    if (hypotf(x, y) > 0.12f) i.moveX = x, i.moveY = y;
    float lx = pad.rightThumbstick.xAxis.value, ly = pad.rightThumbstick.yAxis.value;
    if (hypotf(lx, ly) > 0.12f) i.lookX = lx, i.lookY = ly;
    if (pad.buttonA.pressed) i.buttons |= JUMP;
    if (pad.buttonB.pressed) i.buttons |= CROUCH;
    if (pad.buttonX.pressed) i.buttons |= ACTION;
    if (pad.leftThumbstickButton.pressed) i.buttons |= SPRINT;
    if (pad.rightTrigger.value > 0.5f) i.buttons |= PRIMARY;
    if (pad.leftTrigger.value > 0.5f) i.buttons |= SECONDARY;
    if (pad.buttonMenu.pressed) i.buttons |= MENU;
    if (pad.dpad.up.pressed) i.buttons |= UP;
    if (pad.dpad.down.pressed) i.buttons |= DOWN;
    if (pad.dpad.left.pressed) i.buttons |= LEFT;
    if (pad.dpad.right.pressed) i.buttons |= RIGHT;
  }
  return i;
}

- (void)step:(CADisplayLink *)link {
  @autoreleasepool {
    double now = link.timestamp;
    if (now - _checked > 0.2) {
      _checked = now;
      if ([demo reloadIfChanged]) fprintf(stderr, "reloaded the demo at tick %llu\n", demo.ticks);
      NSDate *date = [self shadersModified];
      if (date && ![date isEqual:_shaderDate]) {
        _shaderDate = date;
        if ([gpu loadShaders]) {
          _size = CGSizeZero;
          fprintf(stderr, "reloaded the shaders\n");
        }
      }
    }
    Wish wish = [demo wish];
    if (wish.quit) return [self.window close];
    if (wish.revision != _revision) {
      _revision = wish.revision;
      [demo.settings writeToFile:settings atomically:YES];
    }
    [self capture:wish.capture];
    CGSize size = [self convertSizeToBacking:self.bounds.size];
    if (size.width < 1 || size.height < 1) return;
    if (!CGSizeEqualToSize(size, _size) || wish.scale * scale != _drawn) {
      _size = size;
      _drawn = wish.scale * scale;
      _metal.drawableSize = size;
      [gpu resizeTo:size.width by:size.height scale:MAX(_drawn, 0.34)];
    }
#if STAGE_TOOLS
    if (wish.measure != (gpu.meter != nil)) {
      gpu.meter = wish.measure ? [[Meter alloc] initWithDevice:gpu.device] : nil;
      _watch = wish.measure ? [[Watch alloc] initWithDemo:demo gpu:gpu title:self.window.title folder:tools.folder] : nil;
    }
    [_watch next:now];
#endif
    double start = CACurrentMediaTime();
    // Always whole 1/60 s ticks. After a long pause, skip the lost time instead of racing through it.
    _owed = MIN(_owed + (_last ? now - _last : 0), 0.1);
    _last = now;
    while (_owed >= 1.0 / 60 - 1e-4) {
      Input input = [self input];
      [demo tick:(const uint8_t *)&input];
      _owed -= 1.0 / 60;
    }
    storeSaves(demo, saves);
    double moved = CACurrentMediaTime();
    id<CAMetalDrawable> drawable = [_metal nextDrawable];
    if (!drawable) return;
    double ready = CACurrentMediaTime();
    NSData *packet = [demo frameForWidth:gpu.renderWidth height:gpu.renderHeight];
    double built = CACurrentMediaTime();
    id<MTLCommandBuffer> commands = [gpu.queue commandBuffer];
    id<MTLTexture> image = [gpu draw:packet.bytes length:packet.length into:commands];
    MTLRenderPassDescriptor *d = [MTLRenderPassDescriptor new];
    d.colorAttachments[0].texture = drawable.texture;
    d.colorAttachments[0].storeAction = MTLStoreActionStore;
    id<MTLRenderCommandEncoder> encoder = [commands renderCommandEncoderWithDescriptor:d];
    [encoder setRenderPipelineState:_copy];
    [encoder setFragmentTexture:image atIndex:0];
    [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [encoder endEncoding];
    [commands presentDrawable:drawable];
    FrameCost *cost = gpu.meter.frame;
    if (cost) {
      cost.tick = demo.ticks;
      cost.move = (moved - start) * 1000;
      cost.build = (built - ready) * 1000;
      cost.record = (CACurrentMediaTime() - built) * 1000 - cost.wait;
      cost.wait += (ready - moved) * 1000;
    }
#if STAGE_TOOLS
    [_watch recorded:cost];
#endif
    [commands commit];
    // The menu offers the characters once somebody is there to wear them.
    if (!_offered && gpu.looks && gpu.people) {
      _offered = YES;
      uint32_t looks = gpu.looks;
      [demo tell:TELL_LOOKS bytes:[NSData dataWithBytes:&looks length:sizeof looks]];
    }
  }
}
@end

@interface Quitter : NSObject <NSWindowDelegate>
@end
@implementation Quitter
- (void)windowWillClose:(NSNotification *)n {
  [NSApp stop:nil];
  // `stop` only takes effect after one more event.
  [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint modifierFlags:0
                                     timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0]
           atStart:YES];
}
@end

void runWindow(Demo *demo, Gpu *gpu, NSString *title, NSUInteger width, NSUInteger height, double scale,
               NSString *shaders, NSString *inputs, NSString *keys, NSString *settings, NSString *saves, ToolOptions tools) {
  [NSApplication sharedApplication];
  NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
  NSWindow *window = [[NSWindow alloc]
      initWithContentRect:NSMakeRect(0, 0, width, height)
                styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable |
                          NSWindowStyleMaskMiniaturizable
                  backing:NSBackingStoreBuffered
                    defer:NO];
  window.title = title;
  window.releasedWhenClosed = NO;
  Quitter *quitter = [Quitter new];
  window.delegate = quitter;
  StageView *view = [[StageView alloc] initWithFrame:window.contentView.bounds];
  view->demo = demo;
  view->gpu = gpu;
  view->scale = scale;
  view->shaders = shaders;
  view->settings = settings;
#if STAGE_TOOLS
  view->tools = tools;
#endif
  view->saves = saves;
  NSData *json = [NSData dataWithContentsOfFile:keys];
  view->keyList = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:nil][@"keys"] : nil;
  if (!view->keyList) fail(@"cannot read %@", keys);
  window.contentView = view;
  window.acceptsMouseMovedEvents = YES;
  [view start];
  [window center];
  [window makeKeyAndOrderFront:nil];
  [window makeFirstResponder:view];
  [NSApp activate];
  [NSApp run];
  [view capture:NO];
  [demo leave];
  storeSaves(demo, saves);
  if (inputs) {
    [demo.inputs writeToFile:inputs atomically:YES];
    fprintf(stderr, "saved %llu ticks of input to %s\n", demo.ticks, inputs.UTF8String);
  }
}
