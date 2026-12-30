// The soft shine around bulbs and bright windows, as a lens gives it. Works on the finished picture: what is nearly
// white is copied small, blurred twice, and laid over the picture so that nothing passes white.

@vertex
fn vs_bloom(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

const SMALL = vec2f(480.0, 270.0);

@fragment
fn fs_bright(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  for (var i = 0; i < 16; i++) {
    let o = (vec2f(f32(i & 3), f32(i >> 2u)) - 1.5) * 0.25;
    let c = textureSampleLevel(image, linear_sampler, (at.xy + o) / SMALL, 0.0).rgb;
    let top = max(c.r, max(c.g, c.b));
    sum += c * smoothstep(0.86, 1.0, top);
  }
  return vec4f(sum / 16.0, 1.0);
}

fn spread(map: texture_2d<f32>, at: vec2f, step: vec2f) -> vec4f {
  var sum = vec3f(0.0);
  var whole = 0.0;
  for (var i = -12; i <= 12; i++) {
    let x = f32(i);
    // A narrow glow and a wide one.
    let w = exp(-x * x / 6.0) + 0.22 * exp(-x * x / 70.0);
    sum += textureSampleLevel(map, linear_sampler, (at + step * x) / SMALL, 0.0).rgb * w;
    whole += w;
  }
  return vec4f(sum / whole, 1.0);
}

@fragment
fn fs_across(@builtin(position) at: vec4f) -> @location(0) vec4f { return spread(bloom_a, at.xy, vec2f(1.0, 0.0)); }

@fragment
fn fs_down(@builtin(position) at: vec4f) -> @location(0) vec4f { return spread(bloom_b, at.xy, vec2f(0.0, 1.0)); }

@fragment
fn fs_glow(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(bloom_a, linear_sampler, at.xy / globals.viewport.xy, 0.0).rgb * 0.45;
  return vec4f(c, max(c.r, max(c.g, c.b)));
}
