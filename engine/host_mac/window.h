#import "demo.h"
#import "gpu.h"

/// How the developer tools start. Without `ready` they cannot be reached.
typedef struct {
  BOOL ready;
  uint32_t show, view;
  /// Where measurements are written, or nil.
  NSString *folder;
} ToolOptions;

/// Runs the demo in a window until it closes. Saves the inputs to `inputs` when given. `keys` is keys.json, and
/// `settings` is the file that keeps the player's choices, `saves` the folder of the saved games.
void runWindow(Demo *demo, Gpu *gpu, NSString *title, NSUInteger width, NSUInteger height, double scale,
               NSString *shaders, NSString *inputs, NSString *keys, NSString *settings, NSString *saves, ToolOptions tools);
