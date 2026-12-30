#import "demo.h"
#import "gpu.h"

/// Runs the demo in a window until it closes. Saves the inputs to `inputs` when given. `keys` is keys.json, and
/// `settings` is the file that keeps the player's choices.
void runWindow(Demo *demo, Gpu *gpu, NSString *title, NSUInteger width, NSUInteger height, double scale,
               NSString *shaders, NSString *inputs, NSString *keys, NSString *settings);
