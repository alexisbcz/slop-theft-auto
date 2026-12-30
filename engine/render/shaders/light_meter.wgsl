// One texel: how much light there is where the camera stands, for `exposure` in light.wgsl.

@vertex
fn vs_meter(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return fullscreen(i); }

@fragment
fn fs_meter() -> @location(0) vec4f {
  let back = vec3f(globals.view[0].z, globals.view[1].z, globals.view[2].z);
  // A camera measures what it looks at. Inside a room, take a few steps towards that.
  var ahead = 0.0;
  for (var k = 0u; k < light_info.rooms; k++) {
    let room = light_info.room[k];
    if any(globals.eye.xyz < room.low.xyz) || any(globals.eye.xyz > room.high.xyz) { continue; }
    let safe = select(-back, vec3f(1e-6), abs(back) < vec3f(1e-6));
    let to = max((room.low.xyz - globals.eye.xyz) / safe, (room.high.xyz - globals.eye.xyz) / safe);
    ahead = min(to.x, min(to.y, to.z)) * 0.92;
    break;
  }
  var light = 0.0;
  var color = vec3f(0.0);
  var known = 0.0;
  for (var i = 0; i < 4; i++) {
    let at = globals.eye.xyz - back * ahead * (0.4 + 0.2 * f32(i));
    let here = probe_light(at, back);
    // Half from everywhere, half on what faces the camera.
    var seen = 0.5 * vec3f(here.r.w, here.g.w, here.b.w) + 0.5 * arriving(here, back);
    for (var k = 0u; k < u32(globals.look.w); k++) {
      let far = distance(lamps[k].position, at);
      let q = min(far / lamps[k].reach, 1.0);
      seen += lamps[k].color * (1.0 - q * q) / max(far * far, 1.0) * 0.2;
    }
    light += log2(max(brightness(seen), 1e-7)) * 0.25;
    color += seen / max(brightness(seen), 1e-7) * 0.25;
    known += here.known * 0.25;
  }
  light = exp2(light);
  // Under the open sky: the sky, and a fifth of the sun by way of ground and walls.
  let outside = brightness(sky_around(vec3f(0.0, 1.0, 0.0))) * 0.885 + brightness(sun_around()) * max(globals.sun.y, 0.0) * 0.2;
  // A camera takes back most of the colour of warm light. The rest is what makes a room look lit by bulbs.
  let balance = pow(max(mix(vec3f(1.0), color, known), vec3f(0.02)), -vec3f(0.6, 0.6, 0.7) * smoothstep(1.35, 2.6, color.r / max(color.b, 0.02)) * known);
  return vec4f(balance / max(brightness(balance * mix(vec3f(1.0), color, known)), 1e-3), exp2(mix(log2(max(outside, 1e-7)), log2(light), known)));
}
