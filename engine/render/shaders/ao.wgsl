// Ambient occlusion: how much of the open sky nearby surfaces hide from each pixel.

@vertex
fn vs_ao(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return fullscreen(i); }

fn view_position(pixel: vec2f, depth: f32) -> vec3f {
  let z = globals.eye.w / depth;
  let ndc = vec2f(pixel.x * globals.viewport.z * 2.0 - 1.0, 1.0 - pixel.y * globals.viewport.w * 2.0);
  return vec3f(ndc * z / globals.lens.xy, -z);
}

const REACH: f32 = 0.6;      // metres
const TURNS: f32 = 5.0;

@fragment
fn fs_ao(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(at.xy);
  let depth = textureLoad(depth_map, pixel, 0);
  let samples = u32(globals.screen.w);
  if depth <= 0.0 || samples == 0u { return vec4f(1.0); }
  let here = view_position(at.xy, depth);
  let normal = textureLoad(normal_map, pixel, 0).xyz;
  // Reach in pixels, kept small enough up close that the texture cache still helps.
  let reach = min(REACH * globals.lens.y * globals.viewport.y * 0.5 / -here.z, globals.viewport.y * 0.18);
  if reach < 1.5 { return vec4f(1.0); }
  let noise = bayer4(vec2u(at.xy));
  let limit = vec2i(globals.viewport.xy) - vec2i(1);
  var hidden = 0.0;
  for (var i = 0u; i < samples; i++) {
    let t = (f32(i) + noise) / f32(samples);
    let angle = (t * TURNS + noise) * 6.2831853;
    let spot = at.xy + vec2f(cos(angle), sin(angle)) * reach * t;
    let q = clamp(vec2i(spot), vec2i(0), limit);
    let d = textureLoad(depth_map, q, 0);
    if d <= 0.0 { continue; }
    let to = view_position(vec2f(q) + 0.5, d) - here;
    let len2 = dot(to, to);
    let fall = max(0.0, 1.0 - len2 / (REACH * REACH));
    hidden += max(0.0, dot(to, normal) - 0.004 * -here.z) / (len2 + 0.0004) * fall * sqrt(len2);
  }
  let open = max(0.0, 1.0 - 4.5 * hidden / f32(samples));
  return vec4f(open, open, open, 1.0);
}

// The noise repeats every 4 pixels, so a 4x4 average removes it. Depth keeps edges sharp.
@fragment
fn fs_ao_blur(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(at.xy);
  let depth = textureLoad(depth_map, pixel, 0);
  if depth <= 0.0 { return vec4f(1.0); }
  let z = globals.eye.w / depth;
  let limit = vec2i(globals.viewport.xy) - vec2i(1);
  var sum = 0.0;
  var weight = 0.0;
  for (var y = -2; y < 2; y++) {
    for (var x = -2; x < 2; x++) {
      let q = clamp(pixel + vec2i(x, y), vec2i(0), limit);
      let other = globals.eye.w / max(textureLoad(depth_map, q, 0), 1e-6);
      let w = max(0.0, 1.0 - abs(other - z) / (0.03 * z)) + 1e-4;
      sum += textureLoad(ao_raw_map, q, 0).r * w;
      weight += w;
    }
  }
  let open = sum / weight;
  return vec4f(open, open, open, 1.0);
}
