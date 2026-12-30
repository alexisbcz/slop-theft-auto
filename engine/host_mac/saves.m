#import "saves.h"
#import "gpu.h"
#import <fcntl.h>
#import <sys/stat.h>
#import <unistd.h>

enum { MOST_SLOTS = 16 };

static NSString *fileFor(NSString *folder, uint32_t slot) {
  return [folder stringByAppendingPathComponent:[NSString stringWithFormat:@"%u.slop", slot]];
}

void fillSaves(Demo *demo, NSString *folder) {
  if (!folder) return;
  NSMutableData *all = [NSMutableData new];
  for (uint32_t slot = 1; slot <= MOST_SLOTS; slot++) {
    NSString *path = fileFor(folder, slot);
    // The older one first: the demo uses it when the newer one is missing or damaged.
    for (NSString *file in @[[path stringByAppendingString:@".old"], path]) {
      NSData *data = [NSData dataWithContentsOfFile:file];
      if (!data) continue;
      uint32_t head[] = {slot, (uint32_t)data.length};
      [all appendBytes:head length:sizeof head];
      [all appendData:data];
    }
  }
  [demo tell:TELL_SAVES bytes:all];
}

/// At every moment, even if the power goes, either `path` or `path.old` is a whole file.
static BOOL replaceFile(NSString *path, const uint8_t *bytes, size_t length) {
  const char *now = path.fileSystemRepresentation;
  const char *next = [path stringByAppendingString:@".new"].fileSystemRepresentation;
  int file = open(next, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (file < 0) return NO;
  BOOL good = YES;
  for (size_t done = 0; good && done < length;) {
    ssize_t n = write(file, bytes + done, length - done);
    if (n > 0) done += (size_t)n;
    else if (n < 0 && errno != EINTR) good = NO;
  }
  // Keeps the order of writing and renaming on the disk, without the wait of a full flush.
  if (good && fcntl(file, F_BARRIERFSYNC) < 0) good = fsync(file) == 0;
  if (close(file) < 0) good = NO;
  if (!good) {
    int problem = errno;
    unlink(next);
    errno = problem;
    return NO;
  }
  if (rename(now, [path stringByAppendingString:@".old"].fileSystemRepresentation) < 0 && errno != ENOENT) return NO;
  return rename(next, now) == 0;
}

void storeSaves(Demo *demo, NSString *folder) {
  // At most one round for each slot, whatever the demo says.
  for (int i = 0; i < MOST_SLOTS; i++) {
    NSData *fresh = demo.fresh;
    if (fresh.length <= 4) return;
    uint32_t slot;
    memcpy(&slot, fresh.bytes, sizeof slot);
    BOOL good = folder && slot >= 1 && slot <= MOST_SLOTS;
    if (good) {
      [NSFileManager.defaultManager createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:nil];
      good = replaceFile(fileFor(folder, slot), (const uint8_t *)fresh.bytes + 4, fresh.length - 4);
      if (!good) fprintf(stderr, "host_mac: save %u was not written: %s\n", slot, strerror(errno));
    }
    [demo answer:slot stored:good];
  }
}
