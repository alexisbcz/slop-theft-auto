// Reads what tools/light worked out: light around any point, what a room looks like in a polished surface, and
// whether a lamp is hidden. Keep `probe_light` in step with `World.corners` in tools/light/bake.blood.

fn brightness(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

// Light around a point, for each colour: average direction times brightness, then brightness.
struct Around {
  r: vec4f,
  g: vec4f,
  b: vec4f,
  rain: f32,
  known: f32,       // 0 where no probe can tell, 1 where they can
}

const SIGHT_SIDE: f32 = 8.0;
const SIGHT_TILE: u32 = 10u;
const LIGHT_WIDTH: u32 = 2048u;

fn fold(d: vec3f) -> vec2f {
  let n = d / (abs(d.x) + abs(d.y) + abs(d.z));
  var p = n.xy;
  if n.z < 0.0 { p = (1.0 - abs(n.yx)) * select(vec2f(-1.0), vec2f(1.0), n.xy >= vec2f(0.0)); }
  return p * 0.5 + 0.5;
}

// How likely a probe sees the end of `to`.
fn probe_sees(probe: u32, to: vec3f, slack: f32) -> f32 {
  let far = length(to);
  let row = LIGHT_WIDTH / SIGHT_TILE;
  let corner = vec2f(f32(probe % row), f32(probe / row)) * f32(SIGHT_TILE) + 1.0;
  let uv = (corner + fold(to / max(far, 1e-6)) * SIGHT_SIDE) / vec2f(textureDimensions(light_sight));
  let d = textureSampleLevel(light_sight, linear_sampler, uv, 0.0).xy;
  if d.x <= 0.0 { return 0.0; }
  if far <= d.x + slack { return 1.0; }
  let spread = max(d.y - d.x * d.x, 0.0004);
  let past = far - d.x - slack;
  let chance = spread / (spread + past * past);
  return chance * chance * chance;
}

fn probe_light(world: vec3f, normal: vec3f) -> Around {
  var out = Around(vec4f(0.0), vec4f(0.0), vec4f(0.0), 0.0, 0.0);
  for (var k = 0u; k < light_info.boxes; k++) {
    let box = light_info.box[k];
    let g = (world - box.low) / box.step;
    let last = vec3f(box.size - vec3u(1u));
    let beyond = max(max(-g, g - last), vec3f(0.0));
    let outside = max(beyond.x, max(beyond.y, beyond.z));
    if outside >= 0.6 { continue; }
    let cell = min(vec3u(clamp(g, vec3f(0.0), last)), box.size - vec3u(2u));
    let f = clamp(g, vec3f(0.0), last) - vec3f(cell);
    let small = min(box.step.x, min(box.step.y, box.step.z));
    let eye = world + normal * 0.25 * small;
    var sum = 0.0;
    var r = vec4f(0.0);
    var g4 = vec4f(0.0);
    var b = vec4f(0.0);
    var rain = 0.0;
    for (var i = 0u; i < 8u; i++) {
      let o = vec3u(i & 1u, (i >> 1u) & 1u, (i >> 2u) & 1u);
      let c = cell + o;
      let probe = box.first + c.x + box.size.x * (c.y + box.size.y * c.z);
      let stand = box.low + vec3f(c) * box.step;
      let near = mix(1.0 - f, f, vec3f(o));
      let wrap = dot(normalize(stand - world), normal) * 0.5 + 0.5;
      let share = max(near.x * near.y * near.z, 0.001) * (wrap * wrap + 0.05) * probe_sees(probe, eye - stand, 0.3 * small);
      if share <= 0.0 { continue; }
      let row = LIGHT_WIDTH / 4u;
      let at = vec2u(probe % row * 4u, 1u + probe / row);
      r += textureLoad(light_map, at, 0) * share;
      g4 += textureLoad(light_map, at + vec2u(1u, 0u), 0) * share;
      b += textureLoad(light_map, at + vec2u(2u, 0u), 0) * share;
      rain += textureLoad(light_map, at + vec2u(3u, 0u), 0).x * share;
      sum += share;
    }
    if sum <= 1e-6 { continue; }
    // Hand over to the next box near the rim of this one.
    let part = (1.0 - out.known) * (1.0 - smoothstep(0.45, 0.6, outside)) / sum;
    out.r += r * part;
    out.g += g4 * part;
    out.b += b * part;
    out.rain += rain * part;
    out.known += part * sum;
    if out.known > 0.99 { break; }
  }
  return out;
}

// Light on a surface that faces `n`, so that a white one sends back this much. The curve follows Geomerics: a plain sum
// would go below zero opposite a window.
fn arriving_one(t: vec4f, n: vec3f) -> f32 {
  let long = length(t.xyz);
  if t.w <= 1e-9 || long <= 1e-9 { return max(t.w, 0.0); }
  let ratio = min(long / t.w, 1.0);
  let q = 0.5 * (1.0 + dot(t.xyz / long, n));
  let p = 1.0 + 2.0 * ratio;
  let a = (1.0 - ratio) / (1.0 + ratio);
  return t.w * (a + (1.0 - a) * (p + 1.0) * pow(max(q, 0.0), p));
}

fn arriving(a: Around, n: vec3f) -> vec3f { return vec3f(arriving_one(a.r, n), arriving_one(a.g, n), arriving_one(a.b, n)); }

// How much of the open sky's light reaches a place: 1 outside, little in a room.
fn daylit(near: Around, n: vec3f) -> f32 {
  if near.known <= 0.0 { return 1.0; }
  return mix(1.0, saturate(brightness(arriving(near, n)) / max(brightness(sky_around(n)), 1e-7)), near.known);
}

fn room_level(index: u32, level: u32, d: vec2f) -> vec3f {
  let row = LIGHT_WIDTH / 258u;
  let corner = vec2u(index % row * 258u, light_info.rooms_row + index / row * 130u);
  // Tiles of 130, 66, 34, 18 and 10 texels stand next to each other.
  let side = 128u >> level;
  let x = 256u - (256u >> level) + 2u * level;
  let uv = (vec2f(corner + vec2u(x, 0u)) + 1.0 + d * f32(side)) / vec2f(textureDimensions(light_map));
  return textureSampleLevel(light_map, linear_sampler, uv, 0.0).rgb;
}

// What a surface in a room reflects towards `direction`, and whether it stands in a room at all. The picture was taken
// from one place, so the ray is first followed to the wall it meets.
fn room_picture(world: vec3f, direction: vec3f, rough: f32) -> vec4f {
  for (var k = 0u; k < light_info.rooms; k++) {
    let room = light_info.room[k];
    if any(world < room.low.xyz - 0.06) || any(world > room.high.xyz + 0.06) { continue; }
    let start = clamp(world, room.low.xyz + 0.01, room.high.xyz - 0.01);
    let safe = select(direction, vec3f(1e-6), abs(direction) < vec3f(1e-6));
    let to = max((room.low.xyz - start) / safe, (room.high.xyz - start) / safe);
    let far = min(to.x, min(to.y, to.z));
    let d = fold(start + direction * far - room.stand.xyz);
    // Near the wall it meets, a rough surface sees it sharper.
    let blur = clamp(rough, 0.0, 1.0) * 4.0;
    let low = u32(floor(blur));
    let sharp = room_level(k, low, d);
    let soft = room_level(k, min(low + 1u, 4u), d);
    return vec4f(mix(sharp, soft, fract(blur)), 1.0);
  }
  return vec4f(0.0);
}

// The softest picture of the room, which says how bright the light in `room_picture` was where it was taken.
fn room_glow(world: vec3f, direction: vec3f) -> vec3f { return room_picture(world, direction, 1.0).rgb; }

// 1 where the lamp shines, 0 where something hides it.
fn lamp_reaches(lamp: Lamp, world: vec3f, normal: vec3f) -> f32 {
  if lamp.shadow == 0u { return 1.0; }
  // At a slant one texel of the map covers a long stretch of wall, so step further off the wall there.
  let straight = world - lamp.position;
  let along = dot(straight, normal);
  let sideways = sqrt(max(dot(straight, straight) - along * along, 0.0));
  let to = straight + normal * (0.02 + 0.04 * sideways);
  let far = length(to);
  let index = lamp.shadow - 1u;
  let tile = light_info.lamp_side + 2u;
  let row = LIGHT_WIDTH / tile;
  let corner = vec2i(vec2u(index % row * tile, light_info.lamps_row + index / row * tile));
  let spot = fold(to) * f32(light_info.lamp_side) + 0.5;
  let base = vec2i(floor(spot));
  let f = fract(spot);
  let limit = far * 0.985 - 0.015;
  // Four reads of four texels: a soft edge three texels wide.
  let size = vec2f(textureDimensions(light_sight));
  let wx = vec4f(1.0 - f.x, 1.0, 1.0, f.x) / 3.0;
  let wy = vec4f(1.0 - f.y, 1.0, 1.0, f.y) / 3.0;
  var light = 0.0;
  for (var i = 0; i < 4; i++) {
    let c = vec2i(i & 1, i >> 1u);
    let at = vec2f(corner + clamp(base + c * 2, vec2i(1), vec2i(i32(tile) - 1)));
    let open = select(vec4f(0.0), vec4f(1.0), textureGather(0, light_sight, linear_sampler, at / size) > vec4f(limit));
    let x = wx[c.x * 2] * (open.x * wy[c.y * 2 + 1] + open.w * wy[c.y * 2]) + wx[c.x * 2 + 1] * (open.y * wy[c.y * 2 + 1] + open.z * wy[c.y * 2]);
    light += x;
  }
  return saturate(light);
}
