// Shared by every pass. The tools paste this file in front of each shader.
//
// Rules that keep Mac and web identical:
//  - every resource is declared here once, and its binding number is its slot on Metal too;
//  - binding numbers match "bindings" in graph.json;
//  - no texture sampling that depends on driver-chosen mip levels.

// A flat mirror that shows a true reflection.
struct Mirror {
  view_proj: mat4x4f,   // the camera, seen in it
  plane: vec4f,         // normal, offset: a point on it gives dot(normal, point) + offset = 0; all zero when unused
  middle: vec4f,        // of the glass, then half its width
  tall: vec4f,          // half its height
}

struct Globals {
  view_proj: mat4x4f,
  view: mat4x4f,
  sun_view_proj: mat4x4f,
  eye: vec4f,       // xyz, near plane
  viewport: vec4f,  // width, height, 1/width, 1/height
  lens: vec4f,      // projection x scale, projection y scale, shadow texel in metres, shadow texel in uv
  sun: vec4f,       // direction to the sun, strength
  sky: vec4f,       // colour, strength
  air: vec4f,       // fog and background colour, density per metre
  screen: vec4f,    // text units across and down, shadow quality, contact shadow samples
  far_sun_view_proj: mat4x4f,
  look: vec4f,      // exposure, open sky, far shadow texel in metres, number of lamps
  lamp_power: array<vec4f, 2>,  // for each group of lamps
  mode: vec4f,      // whether light worked out beforehand is shown, how much the exposure adapts, white in kelvin (below zero
                    // when a list behind the lamps tells which of them reach a place), tick
  mirrors: array<Mirror, 2>,
}

struct Shape {
  center_radius: vec4f,
  rotation: vec4f,
  half_size: vec4f,
  color: vec3f,
  flags: u32,
}

struct Vertex {
  normal: vec4f,
  corner: vec4f,
}

struct Glyph {
  pos: vec2f,
  size: vec2f,
  color: vec4f,
  code: u32,        // 0 is a filled panel
  radius: f32,
  spare: vec2f,
}

struct Person {
  body: vec4f,      // colour, then the look, which only the hosts read
  joints: vec4f,
}

struct SkinVertex {
  position: vec3f,
  bones: u32,       // four bytes
  normal: vec3f,
  weights: u32,     // three bytes, then which of the two colours
}

// One corner of a character from looks.pack.
struct LookVertex {
  position: vec3f,
  bones: u32,       // four bytes
  normal: vec3f,
  weights: u32,     // four bytes
  tangent: u32,     // four signed bytes, the last one the side
  u: f32,
  v: f32,
  paint: u32,       // material, then 256 times the kind; the hosts fill it in
}

struct Sign {
  origin: vec3f,
  code: u32,
  right: vec4f,
  down: vec4f,
  color: vec4f,
}

struct Placement {
  position: vec4f,
  rotation: vec4f,
  tint: vec3f,
  seed: u32,
}

struct ModelVertex {
  position: vec3f,
  normal: u32,      // folded onto a square, 16 bits a side
  uv: vec2f,        // metres
  paint: u32,       // material, how open to the sky, a colour of its own in the upper half
  piece: u32,
}

struct Lamp {
  position: vec3f,
  reach: f32,
  color: vec3f,
  size: f32,
  shadow: u32,      // 1 more than its place in the sight picture, or 0
  group: u32,
  beam: u32,        // 0 to all sides, 1 a car's dipped beam, 2 its main beam, 3 a street lens, 4 an old lantern, 5 a traffic light;
                    // plus 8 if plain shapes get its light too
  aim: u32,         // folded like a normal
}

// Written by tools/light.
struct ProbeBox {
  low: vec3f,
  first: u32,
  step: vec3f,
  spare: u32,
  size: vec3u,
  spare2: u32,
}

struct Room {
  low: vec4f,
  high: vec4f,
  stand: vec4f,     // where its picture was taken
}

struct LightInfo {
  boxes: u32,
  rooms: u32,
  suns: u32,
  parts: u32,
  rooms_row: u32,   // first row of the room pictures
  lamps_row: u32,   // first row of the lamps in the sight picture
  lamp_side: u32,   // texels a side of the sight picture of a lamp, without its rim
  spare: u32,
  sun: array<vec4f, 16>,
  box: array<ProbeBox, 64>,
  room: array<Room, 64>,
}

@group(0) @binding(0) var<uniform> globals: Globals;
@group(0) @binding(1) var<storage, read> shapes: array<Shape>;
@group(0) @binding(2) var<storage, read> vertices: array<Vertex>;
@group(0) @binding(3) var<storage, read> glyphs: array<Glyph>;
@group(0) @binding(4) var shadow_map: texture_depth_2d;
@group(0) @binding(5) var shadow_sampler: sampler_comparison;
@group(0) @binding(6) var normal_map: texture_2d<f32>;
@group(0) @binding(7) var depth_map: texture_depth_2d;
@group(0) @binding(8) var<storage, read> look_skin: array<LookVertex>;
@group(0) @binding(9) var ao_map: texture_2d<f32>;
@group(0) @binding(10) var font_map: texture_2d<f32>;
@group(0) @binding(11) var linear_sampler: sampler;
@group(0) @binding(12) var<storage, read> people: array<Person>;
@group(0) @binding(13) var<storage, read> bones: array<vec4f>;
@group(0) @binding(14) var<storage, read> skin: array<SkinVertex>;
@group(0) @binding(24) var<storage, read> signs: array<Sign>;
@group(0) @binding(16) var image: texture_2d<f32>;
@group(0) @binding(17) var<storage, read> placements: array<Placement>;
@group(0) @binding(18) var<storage, read> model: array<ModelVertex>;
@group(0) @binding(19) var<storage, read> lamps: array<Lamp>;
@group(0) @binding(20) var far_shadow_map: texture_depth_2d;
@group(0) @binding(21) var mirror_map: texture_2d<f32>;
@group(0) @binding(22) var surface_color: texture_2d_array<f32>;
@group(0) @binding(23) var surface_detail: texture_2d_array<f32>;
@group(0) @binding(15) var repeat_sampler: sampler;
@group(0) @binding(25) var<uniform> light_info: LightInfo;
@group(0) @binding(26) var light_parts: texture_2d_array<f32>;
@group(0) @binding(27) var light_map: texture_2d<f32>;
@group(0) @binding(28) var light_sight: texture_2d<f32>;
@group(0) @binding(29) var meter_map: texture_2d<f32>;
@group(0) @binding(32) var ao_raw_map: texture_2d<f32>;
@group(0) @binding(34) var look_color: texture_2d_array<f32>;
@group(0) @binding(35) var look_normal: texture_2d_array<f32>;
@group(0) @binding(36) var look_surface: texture_2d_array<f32>;
@group(0) @binding(33) var second_mirror_map: texture_2d<f32>;
@group(0) @binding(30) var glow: texture_2d<f32>;
@group(0) @binding(31) var scene_ms: texture_multisampled_2d<f32>;
@group(0) @binding(37) var air_through_map: texture_2d<f32>;
@group(0) @binding(38) var air_bounce_map: texture_2d<f32>;
@group(0) @binding(39) var sky_map: texture_2d<f32>;
@group(0) @binding(40) var day_map: texture_2d<f32>;
@group(0) @binding(41) var grain_map: texture_2d<f32>;
@group(0) @binding(42) var cloud_map: texture_2d<f32>;
@group(0) @binding(43) var dome_map: texture_2d<f32>;

const PERSON_BONES: u32 = 52u;

const UNLIT: u32 = 1u;
const GRID: u32 = 2u;
const NO_SHADOW: u32 = 4u;

fn rotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

// Corner of a triangle that covers the whole screen.
fn fullscreen(i: u32) -> vec4f {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}

// 4x4 ordered pattern in 0..1. Whole-number maths, so every GPU agrees.
fn bayer4(p: vec2u) -> f32 {
  let x = p.x & 3u;
  let y = p.y & 3u;
  let a = x ^ y;
  let v = ((a & 1u) << 3u) | ((y & 1u) << 2u) | ((a & 2u)) | ((y & 2u) >> 1u);
  return (f32(v) + 0.5) / 16.0;
}

struct Skinned {
  world: vec3f,
  normal: vec3f,
  color: vec3f,
}

// One corner of a mannequin, bent by its bones.
fn skinned(i: u32, n: u32) -> Skinned {
  let v = skin[i];
  let w = unpack4x8unorm(v.weights).xyz;
  let raw = vec4f(w, max(0.0, 1.0 - w.x - w.y - w.z));
  // Rounded weights may add up to a little more than one, which would pull the corner away from the origin of the world.
  let weight = raw / (raw.x + raw.y + raw.z + raw.w);
  var x = vec4f(0.0);
  var y = vec4f(0.0);
  var z = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let row = (n * PERSON_BONES + ((v.bones >> (k * 8u)) & 255u)) * 3u;
    x += bones[row] * weight[k];
    y += bones[row + 1u] * weight[k];
    z += bones[row + 2u] * weight[k];
  }
  let p = vec4f(v.position, 1.0);
  var out: Skinned;
  out.world = vec3f(dot(x, p), dot(y, p), dot(z, p));
  out.normal = vec3f(dot(x.xyz, v.normal), dot(y.xyz, v.normal), dot(z.xyz, v.normal));
  out.color = select(people[n].body.rgb, people[n].joints.rgb, (v.weights >> 24u) != 0u);
  return out;
}

struct LookCorner {
  world: vec3f,
  normal: vec3f,
  tangent: vec4f,
  uv: vec2f,
  paint: u32,
}

// One corner of a character, bent by the same bones as the mannequin.
fn dressed(i: u32, n: u32) -> LookCorner {
  let v = look_skin[i];
  let weight = unpack4x8unorm(v.weights);
  var x = vec4f(0.0);
  var y = vec4f(0.0);
  var z = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let row = (n * PERSON_BONES + ((v.bones >> (k * 8u)) & 255u)) * 3u;
    x += bones[row] * weight[k];
    y += bones[row + 1u] * weight[k];
    z += bones[row + 2u] * weight[k];
  }
  let p = vec4f(v.position, 1.0);
  let t = unpack4x8snorm(v.tangent);
  return LookCorner(
    vec3f(dot(x, p), dot(y, p), dot(z, p)),
    vec3f(dot(x.xyz, v.normal), dot(y.xyz, v.normal), dot(z.xyz, v.normal)),
    vec4f(dot(x.xyz, t.xyz), dot(y.xyz, t.xyz), dot(z.xyz, t.xyz), select(-1.0, 1.0, t.w >= 0.0)),
    vec2f(v.u, v.v), v.paint);
}

struct Placed {
  world: vec3f,
  normal: vec3f,
}

// One corner of a model part, moved to where its copy stands.
fn placed(i: u32, n: u32) -> Placed {
  let v = model[i];
  let e = unpack2x16snorm(v.normal);
  var d = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let fold = max(-d.z, 0.0);
  d.x += select(fold, -fold, d.x >= 0.0);
  d.y += select(fold, -fold, d.y >= 0.0);
  let p = placements[n];
  return Placed(p.position.xyz + rotate(p.rotation, v.position), rotate(p.rotation, normalize(d)));
}
