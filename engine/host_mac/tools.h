// Measures what each picture costs. `STAGE_TOOLS=0` builds a host without any of it: the pointers below then stay nil,
// and a message to nil does nothing.
#import "demo.h"
#import "gpu.h"

#ifndef STAGE_TOOLS
#define STAGE_TOOLS 1
#endif

/// What one pass took on the graphics card, in milliseconds.
@interface PassCost : NSObject
@property NSString *name;
/// Corners first, then pixels. The next pass may start its corners while this one still fills pixels.
@property double corners, pixels;
@property uint32_t triangles, draws, copies;
- (void)drew:(uint32_t)indices copies:(uint32_t)copies;
@end

/// What one picture took.
@interface FrameCost : NSObject
@property uint64_t tick;
/// Milliseconds since the picture before, then the parts of the main program.
@property double interval, move, build, record, wait;
/// Milliseconds from the first to the last work on the graphics card.
@property double gpu;
@property NSMutableArray<PassCost *> *passes;
/// Shapes, characters, people, signs, copies, lamps: straight from the packet.
@property uint32_t shapes, glyphs, people, signs, copies, lamps;
@property uint32_t width, height;
/// Set when the graphics card has finished.
@property(atomic) BOOL done;
- (uint32_t)triangles;
- (uint32_t)draws;
- (NSDictionary *)json;
@end

@interface Meter : NSObject
/// The picture being recorded.
@property(readonly) FrameCost *frame;
- (instancetype)initWithDevice:(id<MTLDevice>)device;
/// Starts a picture. `waited` is the time in seconds spent waiting for the graphics card to take it.
- (void)begin:(id<MTLCommandBuffer>)commands packet:(const uint8_t *)packet waited:(double)waited;
/// Adds clocks to a pass. Call it before the encoder is made.
- (PassCost *)pass:(NSString *)name in:(MTLRenderPassDescriptor *)pass;
@end

/// The tools of a window: keeps the latest pictures, tells the demo about them and writes them down for scripts.
@interface Watch : NSObject
/// `folder` receives live.json, hitches.jsonl and the inputs that lead to each hitch.
- (instancetype)initWithDemo:(Demo *)demo gpu:(Gpu *)gpu title:(NSString *)title folder:(NSString *)folder;
/// At the start of a picture, in seconds.
- (void)next:(double)now;
/// After recording it. Times in milliseconds.
- (void)recorded:(FrameCost *)cost;
@end

/// Which parts of the tools a session shows and what it leaves out.
NSData *toolState(BOOL ready, uint32_t show, uint32_t view, uint32_t without);

/// Draws the asked ticks many times and writes what they cost to a file. Each variant is a number
/// that says what to leave out, or "0@0.5" for half the width and height. They take turns, so that a busy computer
/// troubles all of them alike.
void profile(Demo *demo, Gpu *gpu, NSString *file, NSString *folder, uint64_t from, uint64_t to, uint64_t step,
             NSData *inputs, NSUInteger repeats, NSArray<NSString *> *variants);
/// Runs ticks and pictures without the graphics card, over and over, for a program that looks at the processor.
void spin(Demo *demo, NSUInteger width, NSUInteger height, uint64_t from, uint64_t to, NSData *inputs, double seconds);
/// Saves everything one picture does on the graphics card, to open in Xcode.
void capture(Demo *demo, Gpu *gpu, NSString *file);
