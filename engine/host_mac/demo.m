#import "demo.h"
#import "gpu.h"
#import <dlfcn.h>

enum { ABI_VERSION = 2 };

typedef struct {
  uint32_t (*abi)(void);
  int32_t (*mesh)(uint8_t *, size_t);
  int32_t (*model)(uint8_t *, size_t);  // may be missing
  int32_t (*light)(uint8_t *, size_t);  // may be missing
  int32_t (*fresh)(uint64_t, uint8_t *, size_t);  // may be missing
  uint64_t (*open)(uint32_t, const uint8_t *, size_t);
  uint32_t (*tell)(uint64_t, uint32_t, const uint8_t *, size_t);
  int32_t (*wish)(uint64_t, uint8_t *, size_t);
  uint32_t (*tick)(uint64_t, const uint8_t *, size_t);
  int32_t (*frame)(uint64_t, uint32_t, uint32_t, uint8_t *, size_t);
  uint32_t (*close)(uint64_t);
  int32_t (*trapCode)(void);
  const char *(*trapText)(void);
} Calls;

@implementation Demo {
  NSString *_path;
  NSDate *_loaded;
  uint32_t _seed;
  uint64_t _handle;
  Calls _call;
  NSMutableData *_buffer;
  NSData *_motion;
  /// The last thing told of each kind, to repeat after a reload.
  NSMutableDictionary<NSNumber *, NSData *> *_told;
}

- (instancetype)initWithLibrary:(NSString *)path seed:(uint32_t)seed motion:(NSData *)motion {
  self = [super init];
  _path = path;
  _seed = seed;
  _motion = motion;
  _told = [NSMutableDictionary new];
  _inputs = [NSMutableData new];
  _buffer = [NSMutableData dataWithLength:1 << 20];
  _loaded = [self modified];
  NSString *problem = [self load:&_call];
  if (problem) fail(@"%@", problem);
  _handle = _call.open(_seed, _motion.bytes, _motion.length);
  [self check:"open"];
  if (!_handle) fail(@"the demo did not start");
  return self;
}

- (NSDate *)modified {
  return [NSFileManager.defaultManager attributesOfItemAtPath:_path error:nil].fileModificationDate;
}

// macOS caches libraries by path, so each load uses a fresh copy.
- (NSString *)load:(Calls *)out {
  NSString *copy = [NSTemporaryDirectory()
      stringByAppendingPathComponent:[NSString stringWithFormat:@"stage-%@.dylib", NSUUID.UUID.UUIDString]];
  NSError *error;
  if (![NSFileManager.defaultManager copyItemAtPath:_path toPath:copy error:&error]) return error.localizedDescription;
  void *library = dlopen(copy.UTF8String, RTLD_NOW | RTLD_LOCAL);
  NSString *problem = library ? nil : @(dlerror());
  [NSFileManager.defaultManager removeItemAtPath:copy error:nil];
  if (problem) return problem;
  Calls c = {
      .abi = dlsym(library, "stage_abi"),       .mesh = dlsym(library, "stage_mesh"),
      .model = dlsym(library, "stage_model"),   .light = dlsym(library, "stage_light"),
      .fresh = dlsym(library, "stage_fresh"),
      .open = dlsym(library, "stage_open"),     .tell = dlsym(library, "stage_tell"),
      .wish = dlsym(library, "stage_wish"),     .tick = dlsym(library, "stage_tick"),
      .frame = dlsym(library, "stage_frame"),   .close = dlsym(library, "stage_close"),
      .trapCode = dlsym(library, "blood_last_trap_code"), .trapText = dlsym(library, "blood_last_trap_msg"),
  };
  if (!c.abi || !c.mesh || !c.open || !c.tell || !c.wish || !c.tick || !c.frame || !c.close || !c.trapCode || !c.trapText) {
    return @"the library is missing a stage_* function; compare exports.blood with another demo";
  }
  if (c.abi() != ABI_VERSION) return [NSString stringWithFormat:@"demo ABI %u, host ABI %d", c.abi(), ABI_VERSION];
  *out = c;
  return nil;
}

// A Blood trap (out of bounds, overflow, ...) comes back as a zero result plus a message.
- (void)check:(const char *)where {
  if (_call.trapCode()) fail(@"the demo stopped in %s at tick %llu: %s", where, _ticks, _call.trapText());
}

- (NSData *)mesh {
  int32_t n = _call.mesh(_buffer.mutableBytes, _buffer.length);
  [self check:"mesh"];
  if (n <= 0) fail(@"the shape mesh does not fit");
  return [NSData dataWithBytes:_buffer.bytes length:n];
}

- (NSData *)model { return [self receive:_call.model name:"model"]; }

- (NSData *)light { return [self receive:_call.light name:"light"]; }

/// What an optional function gives, or nil when the demo does not have it.
- (NSData *)receive:(int32_t (*)(uint8_t *, size_t))call name:(const char *)name {
  if (!call) return nil;
  int32_t n = call(_buffer.mutableBytes, _buffer.length);
  [self check:name];
  if (n < 0) {
    _buffer.length = (NSUInteger)-(int64_t)n;
    n = call(_buffer.mutableBytes, _buffer.length);
    [self check:name];
  }
  return [NSData dataWithBytes:_buffer.bytes length:MAX(n, 0)];
}

- (BOOL)tell:(uint32_t)kind bytes:(NSData *)bytes {
  if (kind == TELL_BEGIN && !_call.fresh) fail(@"this demo cannot be saved or loaded, see docs/saves.md");
  _told[@(kind)] = bytes;
  uint32_t taken = _call.tell(_handle, kind, bytes.bytes, bytes.length);
  [self check:"tell"];
  return taken != 0;
}

- (NSData *)fresh {
  if (!_call.fresh) return nil;
  int32_t n = _call.fresh(_handle, _buffer.mutableBytes, _buffer.length);
  [self check:"fresh"];
  if (n < 0) {
    _buffer.length = (NSUInteger)-(int64_t)n;
    n = _call.fresh(_handle, _buffer.mutableBytes, _buffer.length);
    [self check:"fresh"];
  }
  return [NSData dataWithBytes:_buffer.bytes length:MAX(n, 0)];
}

- (void)answer:(uint32_t)slot stored:(BOOL)stored {
  uint32_t words[] = {slot, stored};
  _call.tell(_handle, TELL_STORED, (const uint8_t *)words, sizeof words);
  [self check:"tell"];
}

- (void)leave {
  _call.tell(_handle, TELL_LEAVING, NULL, 0);
  [self check:"tell"];
}

- (Wish)wish {
  uint8_t bytes[256];
  int32_t n = _call.wish(_handle, bytes, sizeof bytes);
  [self check:"wish"];
  if (n < 12) fail(@"the demo's wishes are damaged");
  uint32_t words[3];
  memcpy(words, bytes, sizeof words);
  _settings = [NSData dataWithBytes:bytes + 12 length:n - 12];
  return (Wish){.capture = words[0] & 1, .quit = (words[0] & 2) != 0, .measure = (words[0] & 4) != 0, .scale = words[1] / 100.0, .revision = words[2]};
}

- (void)tick:(const uint8_t *)input {
  [_inputs appendBytes:input length:INPUT_BYTES];
  _call.tick(_handle, input, INPUT_BYTES);
  [self check:"tick"];
  _ticks++;
}

- (NSData *)frameForWidth:(NSUInteger)width height:(NSUInteger)height {
  int32_t n = _call.frame(_handle, (uint32_t)width, (uint32_t)height, _buffer.mutableBytes, _buffer.length);
  [self check:"frame"];
  if (n < 0) {
    _buffer.length = (NSUInteger)-n * 2;
    n = _call.frame(_handle, (uint32_t)width, (uint32_t)height, _buffer.mutableBytes, _buffer.length);
    [self check:"frame"];
  }
  return [NSData dataWithBytesNoCopy:_buffer.mutableBytes length:MAX(n, 0) freeWhenDone:NO];
}

- (BOOL)reloadIfChanged {
  NSDate *now = [self modified];
  if (!now || [now isEqual:_loaded]) return NO;
  _loaded = now;
  Calls next;
  NSString *problem = [self load:&next];
  if (problem) {
    fprintf(stderr, "host_mac: kept the old version: %s\n", problem.UTF8String);
    return NO;
  }
  uint64_t handle = next.open(_seed, _motion.bytes, _motion.length);
  for (NSNumber *kind in _told) {
    if (handle) next.tell(handle, kind.unsignedIntValue, _told[kind].bytes, _told[kind].length);
  }
  for (uint64_t i = 0; handle && i < _ticks && !next.trapCode(); i++) {
    next.tick(handle, (const uint8_t *)_inputs.bytes + i * INPUT_BYTES, INPUT_BYTES);
  }
  if (!handle || next.trapCode()) {
    fprintf(stderr, "host_mac: kept the old version, the new one stopped: %s\n", next.trapText());
    return NO;
  }
  _call.close(_handle);
  _call = next;
  _handle = handle;
  // The replay also made every save again. Those are on the disk already.
  for (int i = 0; i < 16; i++) {
    NSData *old = self.fresh;
    if (old.length <= 4) break;
    uint32_t slot;
    memcpy(&slot, old.bytes, sizeof slot);
    [self answer:slot stored:YES];
  }
  return YES;
}
@end
