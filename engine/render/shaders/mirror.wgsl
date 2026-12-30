// The surface of flat mirrors. For two of them a pass has already drawn what they show, at the same place on the screen.
// All others, and mirrors seen in a mirror, show the picture of the room that was taken beforehand.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
}

fn mirror_corner(i: u32, n: u32, matrix: mat4x4f) -> Out {
  let p = placed(i, n);
  return Out(matrix * vec4f(p.world, 1.0), p.world, p.normal);
}

@vertex
fn vs_mirror(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return mirror_corner(i, n, globals.view_proj); }

@vertex
fn vs_mirror_in_first(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return mirror_corner(i, n, globals.mirrors[0].view_proj); }

@vertex
fn vs_mirror_in_second(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return mirror_corner(i, n, globals.mirrors[1].view_proj); }

// Silver behind slightly green glass.
const SILVER = vec3f(0.84, 0.87, 0.82);

fn remembered(world: vec3f, n: vec3f, eye: vec3f) -> vec3f {
  let front = world + n * 0.05;
  return reflected(setting(front, n, n, 1.0), front, reflect(normalize(world - eye), n), 0.0, 1.0) * exposure() * SILVER;
}

// Which of the two mirrors this is, or 2.
fn which_mirror(world: vec3f, n: vec3f) -> u32 {
  for (var k = 0u; k < 2u; k++) {
    let m = globals.mirrors[k];
    let off = world - m.middle.xyz;
    if dot(m.plane.xyz, n) > 0.999 && abs(dot(m.plane.xyz, world) + m.plane.w) < 0.004
      && length(off) < length(vec2f(m.middle.w, m.tall.x)) + 0.01 { return k; }
  }
  return 2u;
}

@fragment
fn fs_mirror(in: Out) -> @location(0) vec4f {
  let n = normalize(in.normal);
  let which = which_mirror(in.world, n);
  // Metres across the glass, on any wall.
  let across = normalize(cross(vec3f(0.0, 1.0, 0.0001), n));
  let spot = vec2f(dot(in.world, across), in.world.y);
  if which == 2u { return display(remembered(in.world, n, globals.eye.xyz), in.clip.xy); }

  let m = globals.mirrors[which];
  let half = vec2f(m.middle.w, m.tall.x);
  let edge2 = half - abs(spot - vec2f(dot(m.middle.xyz, across), m.middle.y));
  let edge = max(min(edge2.x, edge2.y), 0.0);
  // Old glass is never quite flat, so the picture swims by a pixel or two, but not where the frame holds it.
  let wave = (vec2f(noise3(vec3f(spot * 1.7, 3.0)), noise3(vec3f(spot * 1.7, 9.0))) - 0.5) * smoothstep(0.0, 0.08, edge);
  let uv = (in.clip.xy + wave * globals.viewport.y * 0.004) * globals.viewport.zw;
  let beside = vec2f(0.0022 * globals.viewport.y / globals.viewport.x, 0.0008);
  var seen: vec3f;
  var twin: vec3f;
  if which == 0u {
    seen = unsqueezed(textureSampleLevel(mirror_map, linear_sampler, uv, 0.0).rgb);
    twin = unsqueezed(textureSampleLevel(mirror_map, linear_sampler, uv + beside, 0.0).rgb);
  } else {
    seen = unsqueezed(textureSampleLevel(second_mirror_map, linear_sampler, uv, 0.0).rgb);
    twin = unsqueezed(textureSampleLevel(second_mirror_map, linear_sampler, uv + beside, 0.0).rgb);
  }
  // The front of the glass shows a second, faint picture beside the first.
  let clean = mix(seen, twin, 0.035) * SILVER;
  // Silver fades from the edge inwards: a cloudy rim, and dark specks a hand's width further in.
  let patchy = noise3(vec3f(spot * 13.0, 1.0)) * 0.6 + noise3(vec3f(spot * 47.0, 5.0)) * 0.4;
  let worn = 1.0 - smoothstep(0.0, 0.016, edge - max(patchy - 0.56, 0.0) * 0.10);
  let specks = smoothstep(0.80, 0.92, noise3(vec3f(spot * 240.0, 7.0))) * smoothstep(0.42, 0.62, noise3(vec3f(spot * 9.0, 2.0)))
    * (1.0 - smoothstep(0.02, 0.10, edge));
  let gone = seen * 0.10 + brightness(seen) * vec3f(0.13, 0.11, 0.08);
  return display(mix(clean, gone, saturate(worn * 0.55 + specks * 0.5)), in.clip.xy);
}

// A mirror seen in a mirror.
fn mirror_in_mirror(in: Out, which: u32) -> vec4f {
  let color = remembered(in.world, normalize(in.normal), mirrored_eye(which));
  if behind_mirror(in.world, which) { discard; }
  return vec4f(squeezed(color), 1.0);
}

@fragment
fn fs_mirror_in_first(in: Out) -> @location(0) vec4f { return mirror_in_mirror(in, 0u); }

@fragment
fn fs_mirror_in_second(in: Out) -> @location(0) vec4f { return mirror_in_mirror(in, 1u); }
