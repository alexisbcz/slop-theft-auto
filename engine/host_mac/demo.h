// A demo library loaded from disk. Reloading replays every past tick, so the scene carries on.
#import <Foundation/Foundation.h>

enum { INPUT_BYTES = 64 };
enum { TELL_NAMES = 1, TELL_SETTINGS = 2, TELL_TOOLS = 3, TELL_MEASURED = 4, TELL_LOOKS = 5 };
// Numbers of engine/stage/session.blood that concern saves.
enum { TELL_SAVES = 6, TELL_BEGIN = 7, TELL_STORED = 8, TELL_LEAVING = 9 };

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
/// Repeated after a reload. Returns NO when a save was refused.
- (BOOL)tell:(uint32_t)kind bytes:(NSData *)bytes;
/// The next save to store: slot number, then the file. Empty when there is none.
- (NSData *)fresh;
/// Says that a save is on the disk, or could not be written.
- (void)answer:(uint32_t)slot stored:(BOOL)stored;
/// The window closes: the last chance to save.
- (void)leave;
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
