// Mannequins: smooth plastic, a little glossier than the blocks around them. Below them, the characters of looks.pack,
// who stand in the same light with pictures for colour, relief and shine.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
}

@vertex
fn vs_person(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

// One spot on a person.
struct Spot {
  world: vec3f,
  flat_normal: vec3f,
  normal: vec3f,    // with the small relief of the picture
  base: vec3f,
  rough: f32,
  f0: vec3f,
}

fn among_models(in: Out, eye: vec3f, contact: f32) -> vec3f {
  let n = normalize(in.normal);
  return in_worked_light(Spot(in.world, n, n, in.color * 0.85, 0.42, vec3f(0.04)), eye, contact);
}

// In a place whose light was worked out beforehand, people stand in the same light as the walls.
fn in_worked_light(in: Spot, eye: vec3f, contact: f32) -> vec3f {
  let n = in.normal;
  let v = normalize(eye - in.world);
  let around = setting(in.world, in.flat_normal, n, 1.0);
  let base = in.base;
  let rough = in.rough;
  let f0 = in.f0;
  var light = base * around.sky * cornered(contact, base);
  if dot(n, globals.sun.xyz) > 0.0 && globals.sun.w > 0.0 {
    light += (base * dot(n, globals.sun.xyz) + highlight(n, v, globals.sun.xyz, rough, f0, SUN_LIMIT)) * sun_light() * sun_reaching(in.world, in.flat_normal) * cloud_shade(in.world);
  }
  light += reflected(around, in.world, reflect(-v, n), rough, contact) * mirrored(f0, rough, max(dot(n, v), 0.0)) * contact;
  let square = lamp_square(in.world);
  for (var word = 0u; word < lamp_words(); word++) {
  for (var near = lamps_near(square, word); near != 0u; near &= near - 1u) {
    let lamp = lamps[word * 32u + firstTrailingBit(near)];
    let to = lamp.position - in.world;
    let far2 = dot(to, to);
    if far2 > lamp.reach * lamp.reach || dot(to, n) <= 0.0 { continue; }
    let l = to / sqrt(far2);
    let q = far2 / (lamp.reach * lamp.reach);
    let fade = 1.0 - q * q;
    light += (base * dot(n, l) + highlight(n, v, l, rough, f0, lamp_limit(lamp, far2))) * lamp.color * fade * fade / max(far2, 0.01) * lamp_reaches(lamp, in.world, n) * lamp_shape(lamp, -l);
  }
  }
  return hazed(light, -v, distance(eye, in.world), daylit(around.near, n)) * exposure();
}

// The same person in the image of each mirror, still in linear light.
@vertex
fn vs_person_in_first(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.mirrors[0].view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

@vertex
fn vs_person_in_second(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.mirrors[1].view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

fn person_in_mirror(in: Out, which: u32) -> vec4f {
  let color = among_models(in, mirrored_eye(which), 1.0);
  if behind_mirror(in.world, which) { discard; }
  return vec4f(squeezed(color), 1.0);
}

@fragment
fn fs_person_in_first(in: Out) -> @location(0) vec4f { return person_in_mirror(in, 0u); }

@fragment
fn fs_person_in_second(in: Out) -> @location(0) vec4f { return person_in_mirror(in, 1u); }

@fragment
fn fs_person(in: Out) -> @location(0) vec4f {
  if globals.mode.x > 0.5 { return display(among_models(in, globals.eye.xyz, textureLoad(ao_map, vec2i(in.clip.xy), 0).r), in.clip.xy); }
  let n = normalize(in.normal);
  return display(lit(in.color, 0.35, 36.0, in.world, n, in.clip.xy) + lamplight(in.color, in.world, n), in.clip.xy);
}

struct LookOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) tangent: vec4f,
  @location(3) uv: vec2f,
  @location(4) @interpolate(flat) paint: u32,
}

const CUT_OUT: u32 = 1u;
const EYE: u32 = 2u;

fn look_corner(i: u32, n: u32, matrix: mat4x4f) -> LookOut {
  let c = dressed(i, n);
  return LookOut(matrix * vec4f(c.world, 1.0), c.world, c.normal, c.tangent, c.uv, c.paint);
}

@vertex
fn vs_look(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> LookOut { return look_corner(i, n, globals.view_proj); }

@vertex
fn vs_look_in_first(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> LookOut { return look_corner(i, n, globals.mirrors[0].view_proj); }

@vertex
fn vs_look_in_second(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> LookOut { return look_corner(i, n, globals.mirrors[1].view_proj); }

struct Look {
  spot: Spot,
  open: f32,        // how little the folds of the picture hide
  alpha: f32,
}

fn look_at(in: LookOut, eye: vec3f) -> Look {
  let du = dpdx(in.uv);
  let dv = dpdy(in.uv);
  let turn = dpdx(in.normal);
  let tilt = dpdy(in.normal);
  let layer = i32(in.paint & 255u);
  let color = sampled(look_color, in.uv, du, dv, layer);
  let relief = sampled(look_normal, in.uv, du, dv, layer).xyz * 2.0 - 1.0;
  let surface = sampled(look_surface, in.uv, du, dv, layer).xyz;
  var n = normalize(in.normal);
  // Lashes and hair have no back: turn whatever side is seen to the front.
  if (in.paint >> 8u) == CUT_OUT && dot(n, eye - in.world) < 0.0 { n = -n; }
  let along = in.tangent.xyz - n * dot(n, in.tangent.xyz);
  let t = along / max(length(along), 1e-5);
  var normal = normalize(t * relief.x + cross(n, t) * in.tangent.w * relief.y + n * max(relief.z, 0.05));
  // As for models: a highlight sharper than the bend inside one pixel would flicker.
  let eyeball = (in.paint >> 8u) == EYE;
  let curved = min(2.0 * (dot(turn, turn) + dot(tilt, tilt)), 0.18);
  var rough = clamp(sqrt(surface.y * surface.y + curved), 0.08, 1.0);
  // An eye is wet: whatever its picture says, a smooth film lies over it and mirrors lamps and windows.
  if eyeball {
    normal = n;
    rough = 0.09;
  }
  let f0 = mix(vec3f(0.04), color.rgb, surface.z);
  return Look(Spot(in.world, n, normal, color.rgb * (1.0 - surface.z), rough, f0), surface.x, color.a);
}

// Among plain shapes: the light of `lit`, for a surface that also has metal and its own roughness.
fn in_plain_light(in: Spot, open: f32) -> vec3f {
  let view = normalize(globals.eye.xyz - in.world);
  let sun = sunlight(in.world, in.flat_normal, dot(in.flat_normal, globals.sun.xyz)) * globals.sun.w * vec3f(1.0, 0.965, 0.91);
  let sky = mix(vec3f(0.55, 0.53, 0.52), vec3f(1.0), in.normal.y * 0.5 + 0.5) * globals.sky.rgb * globals.sky.w * open;
  let nv = max(dot(in.normal, view), 0.0);
  var light = in.base * (sky + sun * max(dot(in.normal, globals.sun.xyz), 0.0));
  light += highlight(in.normal, view, globals.sun.xyz, in.rough, in.f0, SUN_LIMIT) * sun;
  light += surroundings(reflect(-view, in.normal), in.rough) * mirrored(in.f0, in.rough, nv) * open;
  return light;
}

// How much of the light gets through the same fog as in `lit`.
fn clear_air(world: vec3f) -> f32 {
  let thick = distance(globals.eye.xyz, world) * globals.air.w;
  return exp(-thick - pow(thick * 0.9, 2.0));
}

fn look_in_scene(in: LookOut, look: Look) -> vec4f {
  let open = textureLoad(ao_map, vec2i(in.clip.xy), 0).r * look.open;
  if globals.mode.x > 0.5 { return display(in_worked_light(look.spot, globals.eye.xyz, open), in.clip.xy); }
  let haze = air(normalize(in.world - globals.eye.xyz));
  return display(mix(haze, in_plain_light(look.spot, open), clear_air(in.world)) + lamplight(look.spot.base, in.world, look.spot.normal), in.clip.xy);
}

@fragment
fn fs_look(in: LookOut) -> @location(0) vec4f { return look_in_scene(in, look_at(in, globals.eye.xyz)); }

// Thin things cover a part of a pixel: as many of its 4 samples as the picture's alpha says.
struct Thin {
  @location(0) color: vec4f,
  @builtin(sample_mask) samples: u32,
}

fn covered(alpha: f32, at: vec2f) -> u32 { return (1u << u32(clamp(alpha * 4.0 + bayer4(vec2u(at)), 0.0, 4.0))) - 1u; }

@fragment
fn fs_look_cut(in: LookOut) -> Thin {
  let look = look_at(in, globals.eye.xyz);
  return Thin(look_in_scene(in, look), covered(look.alpha, in.clip.xy));
}

fn look_in_mirror(in: LookOut, look: Look, which: u32) -> vec4f {
  let color = in_worked_light(look.spot, mirrored_eye(which), look.open);
  if behind_mirror(in.world, which) { discard; }
  return vec4f(squeezed(color), 1.0);
}

@fragment
fn fs_look_in_first(in: LookOut) -> @location(0) vec4f { return look_in_mirror(in, look_at(in, mirrored_eye(0u)), 0u); }

@fragment
fn fs_look_in_second(in: LookOut) -> @location(0) vec4f { return look_in_mirror(in, look_at(in, mirrored_eye(1u)), 1u); }

@fragment
fn fs_look_cut_in_first(in: LookOut) -> Thin {
  let look = look_at(in, mirrored_eye(0u));
  return Thin(look_in_mirror(in, look, 0u), covered(look.alpha, in.clip.xy));
}

@fragment
fn fs_look_cut_in_second(in: LookOut) -> Thin {
  let look = look_at(in, mirrored_eye(1u));
  return Thin(look_in_mirror(in, look, 1u), covered(look.alpha, in.clip.xy));
}
