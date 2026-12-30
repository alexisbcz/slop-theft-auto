// Draws packets with Metal by following graph.json. It knows nothing about any demo.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>

@class Meter;

@interface Gpu : NSObject
@property(readonly) id<MTLDevice> device;
@property(readonly) id<MTLCommandQueue> queue;
/// Size the scene is drawn at. Smaller than the output only when MetalFX is on.
@property(readonly) NSUInteger renderWidth, renderHeight;
/// Measures every pass while it is set, see tools.h.
@property Meter *meter;

/// `scale` below 1 draws fewer pixels and lets MetalFX rebuild the full size.
- (instancetype)initWithGraph:(NSString *)graph
                      shaders:(NSString *)shaders
                         font:(NSString *)font
                         mesh:(NSData *)mesh
                         body:(NSData *)body
                        /// From stage_model. Nil when the demo has none.
                        model:(NSData *)model
                    materials:(NSString *)materials
                        /// What tools/light wrote. Nil when the demo has none.
                        light:(NSData *)light;
- (void)resizeTo:(NSUInteger)width by:(NSUInteger)height scale:(double)scale;
/// Rebuilds every pipeline from the shader folder. On an error it logs and keeps the old ones.
- (BOOL)loadShaders;
/// Records one image and returns the texture that will hold it.
- (id<MTLTexture>)draw:(const uint8_t *)packet length:(size_t)length into:(id<MTLCommandBuffer>)commands;
@end

/// Prints to stderr and exits.
void fail(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2) __attribute__((noreturn));
