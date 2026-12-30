// Sun shadows and highlights, for models and for people among them.

fn shadow_in(map: texture_depth_2d, matrix: mat4x4f, world: vec3f, normal: vec3f, texel: f32, r: i32) -> vec2f {
  // Under a low sun the soft edge reaches deeper into flat ground, which would then shade itself in ripples.
  let low = 1.0 - smoothstep(0.1, 0.35, abs(dot(normal, globals.sun.xyz)));
  let off = texel * select(1.6, mix(1.6, 1.5 + f32(r), low), globals.look.y > 0.5);
  let p = (matrix * vec4f(world + normal * off, 1.0)).xyz;
  let edge = max(abs(p.x), abs(p.y));
  if edge >= 1.0 || p.z >= 1.0 { return vec2f(1.0, 0.0); }
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let share = 1.0 - smoothstep(0.85, 1.0, edge);
  // Most places are all in the sun or all in shadow. The middle and the four corners tell, and save the rest.
  let wide = f32(r) * globals.lens.w;
  let depth = p.z - 0.0002;
  let quick = textureSampleCompareLevel(map, shadow_sampler, uv, depth)
    + textureSampleCompareLevel(map, shadow_sampler, uv + vec2f(-wide, -wide), depth)
    + textureSampleCompareLevel(map, shadow_sampler, uv + vec2f(wide, -wide), depth)
    + textureSampleCompareLevel(map, shadow_sampler, uv + vec2f(-wide, wide), depth)
    + textureSampleCompareLevel(map, shadow_sampler, uv + vec2f(wide, wide), depth);
  if quick <= 0.0 || quick >= 5.0 { return vec2f(quick / 5.0, share); }
  var light = 0.0;
  for (var y = -r; y <= r; y++) {
    for (var x = -r; x <= r; x++) {
      light += textureSampleCompareLevel(map, shadow_sampler, uv + vec2f(f32(x), f32(y)) * globals.lens.w, depth);
    }
  }
  return vec2f(light / f32((2 * r + 1) * (2 * r + 1)), share);
}

// The fine map where it reaches, the coarse one beyond.
fn sun_reaching(world: vec3f, normal: vec3f) -> f32 {
  let r = i32(globals.screen.z);
  if r == 0 || globals.sun.w <= 0.0 { return 1.0; }
  let near = shadow_in(shadow_map, globals.sun_view_proj, world, normal, globals.lens.z, r);
  if near.y >= 1.0 { return near.x; }
  let far = shadow_in(far_shadow_map, globals.far_sun_view_proj, world, normal, globals.look.z, r);
  return mix(mix(1.0, far.x, far.y), near.x, near.y);
}

fn fresnel(f0: vec3f, c: f32) -> vec3f { return f0 + (1.0 - f0) * pow(1.0 - c, 5.0); }

// The sun is a disc of 0.53 degrees: one over the square of its radius seen from here.
const SUN_LIMIT: f32 = 46000.0;

// Light is counted by what a white wall sends back, which is pi times less than what arrives: hence no pi below the
// line in `d`. The mirror image of a lamp is never brighter than the lamp, and `limit` says how bright that is: its
// distance over its radius, squared.
fn highlight(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: vec3f, limit: f32) -> vec3f {
  let h = normalize(v + l);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let nh = max(dot(n, h), 0.0);
  let a = rough * rough;
  let a2 = a * a;
  let q = nh * nh * (a2 - 1.0) + 1.0;
  let d = a2 / (q * q);
  let k = nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2);
  let f = fresnel(f0, max(dot(v, h), 0.0));
  // The paints and lamps of the studio were chosen by eye with weaker highlights.
  if globals.look.y < 0.5 { return f * min(d / 3.14159265 * 0.5 / max(k, 1e-5), 40.0) * nl; }
  return f * min(d * 0.5 / max(k, 1e-5) * nl, limit);
}

// The same limit for a lamp, from the square of its distance. No bulb is smaller than a centimetre.
fn lamp_limit(lamp: Lamp, far2: f32) -> f32 {
  let radius = max(lamp.size, 0.01);
  return max(far2 / (radius * radius), 1.0);
}

// How much of light from all around a smooth surface reflects, after Karis.
fn mirrored(f0: vec3f, rough: f32, nv: f32) -> vec3f {
  let r = rough * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a + r.zw;
  return f0 * ab.x + ab.y;
}

// Corners get darker, but light that has bounced off a pale surface fills them again.
fn cornered(open: f32, color: vec3f) -> vec3f {
  let a = 2.0404 * color - 0.3324;
  let b = -4.7951 * color + 0.6417;
  let c = 2.7552 * color + 0.6903;
  return max(vec3f(open), ((open * a + b) * open + c) * open);
}

// What stands around a surface and lights it, whatever is known about it.
struct Setting {
  near: Around,
  sky: vec3f,       // light on the surface from everywhere but sun and lamps
}

fn setting(world: vec3f, flat_normal: vec3f, normal: vec3f, open: f32) -> Setting {
  var near = Around(vec4f(0.0), vec4f(0.0), vec4f(0.0), open, 0.0);
  if globals.mode.x > 0.5 { near = probe_light(world, flat_normal); }
  let air = sky_around(normal) * open;
  return Setting(near, mix(air, arriving(near, normal), near.known));
}

// What comes back from `direction` into a surface: the room it stands in, or the street and sky.
fn reflected(at: Setting, world: vec3f, direction: vec3f, rough: f32, open: f32) -> vec3f {
  if at.near.known > 0.0 {
    let here = arriving(at.near, direction);
    let room = room_picture(world, direction, rough);
    if room.w > 0.0 {
      // Under a table or in a corner less comes in than the picture shows.
      let ratio = brightness(here) / max(brightness(room_glow(world, direction)), 1e-7);
      return room.rgb * mix(clamp(ratio, 0.0, 1.4), 1.0, 0.25);
    }
    let shelter = clamp(brightness(here) / max(brightness(sky_around(direction)), 1e-7), 0.0, 1.0);
    return mix(surroundings(direction, rough) * mix(1.0, shelter, at.near.known), here, smoothstep(0.35, 0.8, rough) * at.near.known);
  }
  return surroundings(direction, rough) * open;
}

// Where the camera seems to stand for somebody inside a mirror.
fn mirrored_eye(which: u32) -> vec3f {
  let plane = globals.mirrors[which].plane;
  return globals.eye.xyz - 2.0 * (dot(plane.xyz, globals.eye.xyz) + plane.w) * plane.xyz;
}

fn behind_mirror(world: vec3f, which: u32) -> bool {
  let plane = globals.mirrors[which].plane;
  return dot(plane.xyz, world) + plane.w < 0.002;
}

// Picks the mip itself and takes four taps along the longer side of the pixel, so that floors stay sharp into the
// distance and both graphics systems agree.
fn sampled(map: texture_2d_array<f32>, uv: vec2f, dx: vec2f, dy: vec2f, layer: i32) -> vec4f {
  let size = f32(textureDimensions(map).x);
  let a = length(dx);
  let b = length(dy);
  let long = select(dy, dx, a > b);
  let wide = max(a, b);
  let narrow = max(min(a, b), wide * 0.125);
  let lod = log2(max(narrow * size, 1.0));
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    sum += textureSampleLevel(map, repeat_sampler, uv + long * (f32(i) * 0.25 - 0.375), layer, lod);
  }
  return sum * 0.25;
}
