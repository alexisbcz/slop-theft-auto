// How a lens spreads light. Shared by the passes that make the glow and by the one that adds it.

const GLOWS: i32 = 7;

// Share of all light that picture `level` of the chain spreads. Its texels are 2, 4, 8... pixels wide. What counts is
// their size beside the whole picture, so that the glow is equally wide at every resolution. Real glare falls a little
// faster than one over the square of the distance, and then every step gives a little less than the one before.
fn lens_share(level: i32) -> f32 {
  let width = exp2(f32(level)) * globals.viewport.w;
  return 0.009 * pow(width * 100.0, -0.55) * smoothstep(0.0, 0.002, width);
}

// Four reads between texels weigh rows and columns 1, 3, 3, 1 when `step` is 0.75, and each texel then gives away
// exactly what it holds.
fn around(at: vec2f, step: f32) -> vec3f {
  let size = vec2f(textureDimensions(glow));
  var sum = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = (vec2f(f32(i & 1), f32(i >> 1u)) - 0.5) * 2.0 * step;
    sum += textureSampleLevel(glow, linear_sampler, (at + o) / size, 0.0).rgb;
  }
  return sum * 0.25;
}
