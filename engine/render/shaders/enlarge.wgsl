// Rebuilds a full-size image from a smaller one with a sharp cubic filter, in nine reads instead of sixteen.

@vertex
fn vs_enlarge(@builtin(vertex_index) i: u32) -> Enlarge {
  let p = fullscreen(i);
  return Enlarge(p, vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

struct Enlarge {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}

@fragment
fn fs_enlarge(in: Enlarge) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(image));
  let spot = in.uv * size;
  let mid = floor(spot - 0.5) + 0.5;
  let f = spot - mid;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let at = array<vec2f, 3>((mid - 1.0) / size, (mid + w2 / w12) / size, (mid + 2.0) / size);
  let weight = array<vec2f, 3>(w0, w12, w3);
  var sum = vec3f(0.0);
  for (var y = 0; y < 3; y++) {
    for (var x = 0; x < 3; x++) {
      let uv = vec2f(at[x].x, at[y].y);
      sum += textureSampleLevel(image, linear_sampler, uv, 0.0).rgb * weight[x].x * weight[y].y;
    }
  }
  return vec4f(clamp(sum, vec3f(0.0), vec3f(1.0)), 1.0);
}
