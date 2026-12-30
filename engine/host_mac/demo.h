// A demo library loaded from disk. Reloading replays every past tick, so the scene carries on.
#import <Foundation/Foundation.h>

enum { INPUT_BYTES = 64 };
enum { TELL_NAMES = 1, TELL_SETTINGS = 2, TELL_TOOLS = 3, TELL_MEASURED = 4 };

/// What the demo wants from its host, as written by engine/stage/session.blood.
typedef struct {
  BOOL capture, quit;
  /// The developer tools want to know what pictures cost.
  BOOL measure;
  double scale;
  uint32_t revision;
} Wish;

@interface Demo : NSObject
@property(readonly) uint64_t ticks;
/// Every input so far, as saved in input files.
@property(readonly) NSMutableData *inputs;

/// `motion` is engine/assets/people.motion.
- (instancetype)initWithLibrary:(NSString *)path seed:(uint32_t)seed motion:(NSData *)motion;
- (void)tell:(uint32_t)kind bytes:(NSData *)bytes;
- (Wish)wish;
/// The settings to keep, as of the last `wish`.
@property(readonly) NSData *settings;
- (NSData *)mesh;
/// The detailed parts it can place, or nil.
- (NSData *)model;
/// What tools/light needs to know, or nil.
- (NSData *)light;
- (void)tick:(const uint8_t *)input;
/// The packet for the current moment. Valid until the next call.
- (NSData *)frameForWidth:(NSUInteger)width height:(NSUInteger)height;
/// Loads the library again if the file changed. Returns whether it did.
- (BOOL)reloadIfChanged;
@end
