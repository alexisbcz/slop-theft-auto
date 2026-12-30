// Saves on the disk: DIR/1.slop to DIR/16.slop, each with the version before it as N.slop.old.
#import "demo.h"

/// Hands all files to the demo. Does nothing without a folder.
void fillSaves(Demo *demo, NSString *folder);
/// Writes what the demo saved since the last call, and tells it how that went.
void storeSaves(Demo *demo, NSString *folder);
