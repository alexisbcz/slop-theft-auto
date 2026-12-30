#import "tools.h"
#if STAGE_TOOLS
#import <QuartzCore/QuartzCore.h>
#import <mach/mach.h>
#import <sys/resource.h>

// As many as fit a counter buffer comfortably. A picture has about 20 passes.
enum { PASSES = 48, CLOCKS = PASSES * 4, SHOWN = 120, KEPT = 600 };

static uint32_t word(const uint8_t *bytes, size_t index) {
  uint32_t value;
  memcpy(&value, bytes + index * 4, 4);
  return value;
}

static double rounded(double x) { return isfinite(x) ? round(x * 1000) / 1000 : 0; }

@implementation PassCost
- (void)drew:(uint32_t)indices copies:(uint32_t)copies {
  _triangles += indices / 3 * copies;
  _copies += copies;
  _draws++;
}
@end

@implementation FrameCost
- (instancetype)init {
  self = [super init];
  _passes = [NSMutableArray new];
  return self;
}
- (uint32_t)triangles {
  uint32_t n = 0;
  for (PassCost *p in _passes) n += p.triangles;
  return n;
}
- (uint32_t)draws {
  uint32_t n = 0;
  for (PassCost *p in _passes) n += p.draws;
  return n;
}
- (NSDictionary *)json {
  NSMutableArray *passes = [NSMutableArray new];
  for (PassCost *p in _passes) {
    [passes addObject:@{@"name" : p.name, @"corners_ms" : @(rounded(p.corners)), @"pixels_ms" : @(rounded(p.pixels)),
                        @"triangles" : @(p.triangles), @"draws" : @(p.draws), @"copies" : @(p.copies)}];
  }
  return @{
    @"tick" : @(_tick), @"frame_ms" : @(rounded(_interval)), @"gpu_ms" : @(rounded(_gpu)),
    @"cpu_ms" : @{@"tick" : @(rounded(_move)), @"build" : @(rounded(_build)), @"record" : @(rounded(_record)), @"wait" : @(rounded(_wait))},
    @"counts" : @{@"triangles" : @(self.triangles), @"draws" : @(self.draws), @"copies" : @(_copies), @"lamps" : @(_lamps),
                  @"people" : @(_people), @"shapes" : @(_shapes), @"signs" : @(_signs), @"characters" : @(_glyphs)},
    @"size" : @[ @(_width), @(_height) ], @"passes" : passes,
  };
}
@end

@implementation Meter {
  id<MTLDevice> _device;
  id<MTLCounterSet> _clocks;
  // Buffers that no picture is using.
  NSMutableArray<id<MTLCounterSampleBuffer>> *_spare;
  id<MTLCounterSampleBuffer> _now;
}

- (instancetype)initWithDevice:(id<MTLDevice>)device {
  self = [super init];
  _device = device;
  _spare = [NSMutableArray new];
  if ([device supportsCounterSampling:MTLCounterSamplingPointAtStageBoundary]) {
    for (id<MTLCounterSet> set in device.counterSets) {
      if ([set.name isEqual:MTLCommonCounterSetTimestamp]) _clocks = set;
    }
  }
  return self;
}

- (id<MTLCounterSampleBuffer>)buffer {
  @synchronized(_spare) {
    id<MTLCounterSampleBuffer> old = _spare.lastObject;
    if (old) {
      [_spare removeLastObject];
      return old;
    }
  }
  if (!_clocks) return nil;
  MTLCounterSampleBufferDescriptor *d = [MTLCounterSampleBufferDescriptor new];
  d.counterSet = _clocks;
  d.storageMode = MTLStorageModeShared;
  d.sampleCount = CLOCKS;
  return [_device newCounterSampleBufferWithDescriptor:d error:nil];
}

- (void)begin:(id<MTLCommandBuffer>)commands packet:(const uint8_t *)packet waited:(double)waited {
  FrameCost *frame = _frame = [FrameCost new];
  frame.wait = waited * 1000;
  frame.shapes = word(packet, 2);
  frame.glyphs = word(packet, 3);
  frame.people = word(packet, 6);
  frame.signs = word(packet, 7);
  frame.copies = word(packet, 8);
  frame.lamps = word(packet, 20);
  id<MTLCounterSampleBuffer> clocks = _now = [self buffer];
  NSMutableArray *spare = _spare;
  [commands addCompletedHandler:^(id<MTLCommandBuffer> b) {
    frame.gpu = (b.GPUEndTime - b.GPUStartTime) * 1000;
    NSUInteger count = MIN(frame.passes.count, (NSUInteger)PASSES);
    NSData *data = count ? [clocks resolveCounterRange:NSMakeRange(0, count * 4)] : nil;
    const MTLCounterResultTimestamp *t = data.bytes;
    if (data.length >= count * 4 * sizeof *t) {
      for (NSUInteger i = 0; i < count; i++, t += 4) {
        // A stage that did nothing leaves an error value, which is the largest number there is.
        if (t[1].timestamp > t[0].timestamp && t[1].timestamp != MTLCounterErrorValue) frame.passes[i].corners = (t[1].timestamp - t[0].timestamp) / 1e6;
        if (t[3].timestamp > t[2].timestamp && t[3].timestamp != MTLCounterErrorValue) frame.passes[i].pixels = (t[3].timestamp - t[2].timestamp) / 1e6;
      }
    }
    if (clocks) @synchronized(spare) { [spare addObject:clocks]; }
    frame.done = YES;
  }];
}

- (PassCost *)pass:(NSString *)name in:(MTLRenderPassDescriptor *)pass {
  PassCost *cost = [PassCost new];
  cost.name = name;
  NSUInteger at = _frame.passes.count * 4;
  [_frame.passes addObject:cost];
  if (_now && at + 4 <= CLOCKS) {
    MTLRenderPassSampleBufferAttachmentDescriptor *s = pass.sampleBufferAttachments[0];
    s.sampleBuffer = _now;
    s.startOfVertexSampleIndex = at;
    s.endOfVertexSampleIndex = at + 1;
    s.startOfFragmentSampleIndex = at + 2;
    s.endOfFragmentSampleIndex = at + 3;
  }
  return cost;
}
@end

NSData *toolState(BOOL ready, uint32_t show, uint32_t view, uint32_t without) {
  uint32_t words[] = {ready, show, view, without};
  return [NSData dataWithBytes:words length:sizeof words];
}

/// Seconds of processor time this program has used.
static double processorTime(void) {
  struct rusage r;
  getrusage(RUSAGE_SELF, &r);
  return r.ru_utime.tv_sec + r.ru_stime.tv_sec + (r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6;
}

static double memoryUsed(void) {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count)) return 0;
  return info.phys_footprint / 1048576.0;
}

/// Busy and total time of all cores since the computer started.
static void coreTicks(double *busy, double *all) {
  host_cpu_load_info_data_t info;
  mach_msg_type_number_t count = HOST_CPU_LOAD_INFO_COUNT;
  *busy = *all = 0;
  if (host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, (host_info_t)&info, &count)) return;
  for (int i = 0; i < CPU_STATE_MAX; i++) {
    *all += info.cpu_ticks[i];
    if (i != CPU_STATE_IDLE) *busy += info.cpu_ticks[i];
  }
}

@implementation Watch {
  Demo *_demo;
  Gpu *_gpu;
  NSString *_title, *_folder;
  NSMutableArray<FrameCost *> *_frames;
  FrameCost *_last;
  double _then, _budget, _written, _averaged, _cpuThen, _wallThen, _busyThen, _allThen, _savedInput;
  double _processor, _computer;
  uint32_t _hitches;
  NSUInteger _checked;
  NSDictionary *_summary;
  NSMutableArray<PassCost *> *_passes;
  float _numbers[16];
}

- (instancetype)initWithDemo:(Demo *)demo gpu:(Gpu *)gpu title:(NSString *)title folder:(NSString *)folder {
  self = [super init];
  _demo = demo;
  _gpu = gpu;
  _title = title;
  _folder = folder;
  _frames = [NSMutableArray new];
  _computer = -1;
  // A demo moves 60 times a second, so that is what a picture has time for.
  _budget = 1000.0 / 60;
  _wallThen = CACurrentMediaTime();
  _cpuThen = processorTime();
  coreTicks(&_busyThen, &_allThen);
  if (folder) {
    [NSFileManager.defaultManager createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:nil];
    [NSFileManager.defaultManager removeItemAtPath:[self file:@"hitches.jsonl"] error:nil];
  }
  return self;
}

- (NSString *)file:(NSString *)name { return [_folder stringByAppendingPathComponent:name]; }

- (void)recorded:(FrameCost *)cost {
  _last = cost;
  [_frames addObject:cost];
  if (_frames.count > KEPT) {
    [_frames removeObjectAtIndex:0];
    if (_checked) _checked--;
  }
}

- (void)next:(double)now {
  // A picture lasts until the next one. A long break is a hidden window, not a slow picture.
  if (_last && now - _then < 1) _last.interval = (now - _then) * 1000;
  _then = now;
  [self findHitches];
  if (now - _averaged > 0.25) {
    _averaged = now;
    [self average:now];
  }
  if (_summary) [self tell];
  if (_folder && _summary && now - _written > 1) {
    _written = now;
    [self write:_summary to:@"live.json"];
  }
}

- (void)findHitches {
  while (_checked < _frames.count && _frames[_checked].done && _frames[_checked] != _last) {
    FrameCost *f = _frames[_checked++];
    double usual = [self usualBefore:_checked - 1];
    // The first pictures load things. When all are slow, that is not a hitch but the frame rate.
    if (f.tick < 60 || f.interval < _budget * 1.5 || f.interval < usual * 1.8) continue;
    _hitches++;
    if (!_folder) continue;
    NSData *line = [NSJSONSerialization dataWithJSONObject:f.json options:NSJSONWritingSortedKeys error:nil];
    FILE *out = fopen([self file:@"hitches.jsonl"].fileSystemRepresentation, "a");
    if (!out) continue;
    fwrite(line.bytes, 1, line.length, out);
    fputc('\n', out);
    fclose(out);
    // The way back to this moment: `./stage profile DEMO --input FILE --from TICK`.
    if (_then - _savedInput < 5) continue;
    _savedInput = _then;
    [_demo.inputs writeToFile:[self file:@"last.input"] atomically:YES];
  }
}

/// The middle time of the pictures just before this one.
- (double)usualBefore:(NSUInteger)index {
  NSMutableArray<NSNumber *> *times = [NSMutableArray new];
  for (NSUInteger i = index - MIN(index, 15u); i < index; i++) [times addObject:@(_frames[i].interval)];
  [times sortUsingSelector:@selector(compare:)];
  return times.count ? times[times.count / 2].doubleValue : 0;
}

- (void)write:(NSDictionary *)json to:(NSString *)name {
  NSJSONWritingOptions pretty = NSJSONWritingPrettyPrinted | NSJSONWritingSortedKeys;
  [[NSJSONSerialization dataWithJSONObject:json options:pretty error:nil] writeToFile:[self file:name] atomically:YES];
}

/// Averages the last half second, so that the numbers can be read.
- (void)average:(double)now {
  double cpu = processorTime(), busy, all;
  coreTicks(&busy, &all);
  if (now - _wallThen > 0.9) {
    _processor = (cpu - _cpuThen) / (CACurrentMediaTime() - _wallThen) * 100;
    if (all > _allThen) _computer = (busy - _busyThen) / (all - _allThen) * 100;
    _cpuThen = cpu, _wallThen = CACurrentMediaTime(), _busyThen = busy, _allThen = all;
  }
  NSMutableArray<FrameCost *> *done = [NSMutableArray new];
  NSMutableArray<NSNumber *> *times = [NSMutableArray new];
  for (FrameCost *f in _frames) {
    if (!f.done || f.interval <= 0) continue;
    [done addObject:f];
    [times addObject:@(f.interval)];
  }
  if (!done.count) return;
  [times sortUsingSelector:@selector(compare:)];
  NSArray<FrameCost *> *late = [done subarrayWithRange:NSMakeRange(done.count - MIN(done.count, 30u), MIN(done.count, 30u))];
  double sum[7] = {0};
  NSMutableDictionary<NSString *, PassCost *> *byName = [NSMutableDictionary new];
  _passes = [NSMutableArray new];
  FrameCost *newest = late.lastObject;
  for (FrameCost *f in late) {
    double one[] = {f.interval, f.gpu, f.move, f.build, f.record, f.wait, 0};
    for (int i = 0; i < 7; i++) sum[i] += one[i] / late.count;
    for (PassCost *p in f.passes) {
      PassCost *all = byName[p.name];
      if (!all) {
        all = byName[p.name] = [PassCost new];
        all.name = p.name;
        [_passes addObject:all];
      }
      all.corners += p.corners / late.count;
      all.pixels += p.pixels / late.count;
    }
  }
  for (PassCost *p in newest.passes) {
    byName[p.name].triangles = p.triangles;
    byName[p.name].draws = p.draws;
    byName[p.name].copies = p.copies;
  }
  double slow = times[(NSUInteger)((times.count - 1) * 0.99)].doubleValue, worst = times.lastObject.doubleValue;
  double card = _gpu.device.currentAllocatedSize / 1048576.0, memory = memoryUsed();
  NSInteger heat = NSProcessInfo.processInfo.thermalState;
  float numbers[16] = {sum[0], slow, worst, _budget, sum[1], sum[2], sum[3], sum[4], sum[5],
                       card, memory, _processor, _computer, heat, _hitches, 1};
  memcpy(_numbers, numbers, sizeof numbers);

  FrameCost *shown = [FrameCost new];
  shown.tick = newest.tick, shown.interval = sum[0], shown.gpu = sum[1], shown.move = sum[2], shown.build = sum[3];
  shown.record = sum[4], shown.wait = sum[5], shown.passes = _passes;
  shown.shapes = newest.shapes, shown.glyphs = newest.glyphs, shown.people = newest.people, shown.signs = newest.signs;
  shown.copies = newest.copies, shown.lamps = newest.lamps, shown.width = newest.width, shown.height = newest.height;
  NSMutableDictionary *json = [shown.json mutableCopy];
  [json addEntriesFromDictionary:@{
    @"demo" : _title, @"host" : @"mac", @"at" : @(floor(NSDate.date.timeIntervalSince1970)), @"fps" : @(rounded(sum[0] > 0 ? 1000 / sum[0] : 0)),
    @"slow_ms" : @(rounded(slow)), @"worst_ms" : @(rounded(worst)), @"budget_ms" : @(rounded(_budget)), @"hitches" : @(_hitches),
    @"memory_mb" : @{@"gpu" : @(rounded(card)), @"program" : @(rounded(memory))},
    @"processor_percent" : @(rounded(_processor)), @"computer_busy_percent" : @(rounded(_computer)), @"heat" : @(heat),
  }];
  _summary = json;
}

/// In the order that `Measured.decode` in engine/stage/tools.blood reads.
- (void)tell {
  FrameCost *f = _last;
  NSUInteger first = _frames.count > SHOWN + 1 ? _frames.count - SHOWN - 1 : 0;
  NSMutableData *recent = [NSMutableData new];
  for (NSUInteger i = first; i + 1 < _frames.count; i++) {
    float ms = _frames[i].interval;
    [recent appendBytes:&ms length:4];
  }
  uint32_t head[] = {(uint32_t)_passes.count, (uint32_t)(recent.length / 4)};
  uint32_t counts[] = {f.triangles, f.draws, f.copies, f.lamps, f.people, f.shapes, f.width, f.height};
  NSMutableData *all = [NSMutableData dataWithBytes:head length:sizeof head];
  [all appendBytes:_numbers length:sizeof _numbers];
  [all appendBytes:counts length:sizeof counts];
  for (PassCost *p in _passes) {
    struct { char name[16]; float corners, pixels; uint32_t triangles; } one = {.corners = p.corners, .pixels = p.pixels, .triangles = p.triangles};
    strncpy(one.name, p.name.UTF8String, sizeof one.name);
    [all appendBytes:&one length:sizeof one];
  }
  [all appendData:recent];
  [_demo tell:TELL_MEASURED bytes:all];
}
@end

/// Moves on to a tick, with the inputs that were saved for it.
static void moveTo(Demo *demo, uint64_t tick, NSData *inputs) {
  static const uint8_t idle[INPUT_BYTES] = {0};
  while (demo.ticks < tick) {
    BOOL saved = (demo.ticks + 1) * INPUT_BYTES <= inputs.length;
    [demo tick:saved ? (const uint8_t *)inputs.bytes + demo.ticks * INPUT_BYTES : idle];
  }
}

void profile(Demo *demo, Gpu *gpu, NSString *file, NSString *folder, uint64_t from, uint64_t to, uint64_t step,
             NSData *inputs, NSUInteger repeats, NSArray<NSString *> *kinds) {
  NSUInteger width = gpu.renderWidth, height = gpu.renderHeight;
  gpu.meter = [[Meter alloc] initWithDevice:gpu.device];
  NSMutableArray *ticks = [NSMutableArray new];
  BOOL cold = YES;
  for (uint64_t tick = from; tick <= to; tick += step) {
    @autoreleasepool {
      uint64_t steps = tick - demo.ticks;
      double before = CACurrentMediaTime();
      moveTo(demo, tick, inputs);
      double move = steps ? (CACurrentMediaTime() - before) * 1000 / steps : 0;
      NSMutableArray<NSMutableArray *> *variants = [NSMutableArray new];
      for (NSUInteger i = 0; i < kinds.count; i++) [variants addObject:[NSMutableArray new]];
      // The first pictures also load things, so they do not count.
      for (NSInteger round = cold ? -2 : 0; round < (NSInteger)repeats; round++) {
        for (NSUInteger i = 0; i < kinds.count; i++) {
          NSArray<NSString *> *kind = [kinds[i] componentsSeparatedByString:@"@"];
          double size = kind.count > 1 ? MAX(kind[1].doubleValue, 0.1) : 1;
          NSUInteger w = lround(width * size), h = lround(height * size);
          if (w != gpu.renderWidth || h != gpu.renderHeight) [gpu resizeTo:w by:h scale:1];
          [demo tell:TELL_TOOLS bytes:toolState(NO, 0, 0, kind[0].intValue)];
          double start = CACurrentMediaTime();
          NSData *packet = [demo frameForWidth:gpu.renderWidth height:gpu.renderHeight];
          double built = CACurrentMediaTime();
          if (folder && round == 0 && i == 0) {
            [packet writeToFile:[folder stringByAppendingFormat:@"/%llu.packet", tick] atomically:NO];
          }
          double again = CACurrentMediaTime();
          id<MTLCommandBuffer> commands = [gpu.queue commandBuffer];
          [gpu draw:packet.bytes length:packet.length into:commands];
          FrameCost *cost = gpu.meter.frame;
          cost.tick = tick;
          cost.move = move;
          cost.build = (built - start) * 1000;
          cost.record = (CACurrentMediaTime() - again) * 1000 - cost.wait;
          [commands commit];
          [commands waitUntilCompleted];
          if (commands.error) fail(@"the GPU stopped: %@", commands.error.localizedDescription);
          while (!cost.done) usleep(50);
          if (round >= 0) [variants[i] addObject:cost.json];
        }
      }
      cold = NO;
      [ticks addObject:@{@"tick" : @(tick), @"variants" : variants}];
      fprintf(stderr, "progress %d\n", (int)((tick - from + step) * 100 / (to - from + step)));
    }
  }
  if (folder && demo.model) [demo.model writeToFile:[folder stringByAppendingPathComponent:@"model"] atomically:NO];
  NSDictionary *all = @{
    @"card" : gpu.device.name, @"heat" : @(NSProcessInfo.processInfo.thermalState),
    @"memory_mb" : @{@"gpu" : @(rounded(gpu.device.currentAllocatedSize / 1048576.0)), @"program" : @(rounded(memoryUsed()))},
    @"ticks" : ticks,
  };
  if (![[NSJSONSerialization dataWithJSONObject:all options:0 error:nil] writeToFile:file atomically:YES]) fail(@"cannot write %@", file);
}

void spin(Demo *demo, NSUInteger width, NSUInteger height, uint64_t from, uint64_t to, NSData *inputs, double seconds) {
  moveTo(demo, from, inputs);
  // `./stage profile --cpu` waits for this before it looks.
  fprintf(stderr, "working\n");
  double end = CACurrentMediaTime() + seconds;
  while (CACurrentMediaTime() < end) {
    @autoreleasepool {
      if (demo.ticks < to) moveTo(demo, demo.ticks + 1, inputs);
      [demo frameForWidth:width height:height];
    }
  }
}

void capture(Demo *demo, Gpu *gpu, NSString *file) {
  [NSFileManager.defaultManager removeItemAtPath:file error:nil];
  MTLCaptureDescriptor *d = [MTLCaptureDescriptor new];
  d.captureObject = gpu.queue;
  d.destination = MTLCaptureDestinationGPUTraceDocument;
  d.outputURL = [NSURL fileURLWithPath:file];
  NSError *error;
  if (![MTLCaptureManager.sharedCaptureManager startCaptureWithDescriptor:d error:&error]) fail(@"capture: %@", error.localizedDescription);
  NSData *packet = [demo frameForWidth:gpu.renderWidth height:gpu.renderHeight];
  id<MTLCommandBuffer> commands = [gpu.queue commandBuffer];
  [gpu draw:packet.bytes length:packet.length into:commands];
  [commands commit];
  [commands waitUntilCompleted];
  [MTLCaptureManager.sharedCaptureManager stopCapture];
}
#endif
