// Adds up the parts that tools/light worked out, with the brightness of this moment. Layers: the lower and the upper
// half of the sky, one for each sun direction, one for each group of lamps.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) suns: vec2u,
  @location(1) @interpolate(flat) share: vec2f,
}

// The two neighbours on the sun's path between which the sun stands now.
@vertex
fn vs_mix(@builtin(vertex_index) i: u32) -> Out {
  var out = Out(fullscreen(i), vec2u(0u), vec2f(0.0));
  let count = light_info.suns;
  if count == 0u || globals.sun.w <= 0.0 { return out; }
  out.share = vec2f(1.0, 0.0);
  var nearest = 1e9;
  for (var k = 0u; k + 1u < count; k++) {
    let a = light_info.sun[k].xyz;
    let step = light_info.sun[k + 1u].xyz - a;
    let t = clamp(dot(globals.sun.xyz - a, step) / max(dot(step, step), 1e-9), 0.0, 1.0);
    let far = distance(globals.sun.xyz, a + step * t);
    if far < nearest {
      nearest = far;
      out.suns = vec2u(k, k + 1u);
      out.share = vec2f(1.0 - t, t);
    }
  }
  return out;
}

@fragment
fn fs_mix(in: Out) -> @location(0) vec4f {
  let at = vec2i(in.clip.xy);
  let probes = u32(at.y) < light_info.rooms_row;
  // The fourth texel of each probe is no light, but how much rain falls there.
  if probes && (at.x & 3) == 3 { return textureLoad(light_parts, at, 0, 0); }
  let channel = at.x & 3;
  var sum = vec4f(0.0);
  sum += textureLoad(light_parts, at, 0, 0) * strength(sky_low(), probes, channel);
  sum += textureLoad(light_parts, at, 1, 0) * strength(sky_deep(), probes, channel);
  for (var k = 0; k < 2; k++) {
    if in.share[k] > 0.0 { sum += textureLoad(light_parts, at, 2u + in.suns[k], 0) * strength(sun_light() * in.share[k], probes, channel); }
  }
  for (var layer = 2u + light_info.suns; layer < light_info.parts; layer++) {
    let group = layer - 2u - light_info.suns;
    let power = globals.lamp_power[group >> 2u][group & 3u];
    if power > 0.0 { sum += textureLoad(light_parts, at, layer, 0) * power; }
  }
  return sum;
}

// A probe keeps one colour channel in each texel, a picture of a room all three.
fn strength(color: vec3f, probes: bool, channel: i32) -> vec4f {
  if probes { return vec4f(color[channel]); }
  return vec4f(color, 1.0);
}
