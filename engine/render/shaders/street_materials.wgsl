// Rows 32 to 63 belong to the street: ground, road paint, sign film and painted steel. They match
// `engine/street/materials.blood`. The light tool reads the average colours from `street_material`.
// On ground and paint, `open` is not shelter but condition: 1 is new, 0 is worn out.

const ROAD: u32 = 32u;
const WALK: u32 = 33u;
const KERB: u32 = 34u;
const ROAD_PAINT: u32 = 35u;
const FILM: u32 = 36u;
const STEEL: u32 = 37u;
const LENS: u32 = 38u;
const DIRT: u32 = 39u;
const SETT: u32 = 40u;
const ENAMEL: u32 = 41u;
const BARK: u32 = 42u;
const LEAF: u32 = 43u;

// A copy's number on trees: 16 bits of luck, 6 of season, 8 of depth in the crown, 2 of kind (plane, lime, pagoda tree).
fn tree_turned(number: u32) -> f32 { return f32((number >> 16u) & 63u) / 63.0; }
fn tree_depth(number: u32) -> f32 { return f32((number >> 22u) & 255u) / 255.0; }

// How much rain lies on the street: 0 dry, 0.3 damp and drying, 1 pouring. A real setting would replace this constant.
const WET: f32 = 0.0;
// Compass direction (x, z) the midday sun comes from: paint fades on that side and moss grows on the other.
const SUNNY = vec2f(0.79, 0.61);
// Texture coordinates above this carry distances from `streets.mark` instead, with this added.
const MARKED: f32 = 4096.0;
const FAR_OFF: f32 = 90.0;

const SAND = vec3f(0.200, 0.180, 0.145);
const SILT = vec3f(0.050, 0.045, 0.036);
const TAR = vec3f(0.028, 0.028, 0.029);
const MOSS = vec3f(0.040, 0.050, 0.020);

fn hash_at(c: vec2i) -> u32 { return hash(bitcast<u32>(c.x) + hash(bitcast<u32>(c.y))); }

// Two numbers from one hash.
fn pair(h: u32) -> vec2f { return vec2f(f32(h & 0xffffu), f32(h >> 16u)) / 65536.0; }

// Smooth values in 0..1 on a plane, one bump per unit, and how they climb along x and y.
fn hills(p: vec2f) -> vec3f {
  let i = vec2i(floor(p));
  let f = fract(p);
  let t = f * f * (3.0 - 2.0 * f);
  let dt = 6.0 * f * (1.0 - f);
  let low = hash(bitcast<u32>(i.y));
  let high = hash(bitcast<u32>(i.y + 1));
  let x = bitcast<u32>(i.x);
  let a = unit(hash(x + low));
  let b = unit(hash(x + 1u + low)) - a;
  let c = unit(hash(x + high)) - a;
  let d = unit(hash(x + 1u + high)) - a - b - c;
  return vec3f(a + b * t.x + c * t.y + d * t.x * t.y, dt * vec2f(b + d * t.y, c + d * t.x));
}

fn drift(p: vec2f) -> f32 { return hills(p).x * 0.55 + hills(p * 2.13 + 7.1).x * 0.29 + hills(p * 4.7 + 3.7).x * 0.16; }

struct Pebble {
  near: f32,        // to the nearest of scattered points, one per unit square
  gap: f32,         // how much further the second nearest is: 0 on the border between two stones
  climb: vec2f,     // how `gap` grows
  name: u32,        // of the nearest
}

fn pebbles(p: vec2f) -> Pebble {
  let cell = vec2i(floor(p));
  var near = 64.0;
  var next = 64.0;
  var to = vec2f(1.0, 0.0);
  var other = vec2f(0.0, 1.0);
  var name = 0u;
  for (var j = -1; j <= 1; j++) {
    let row = hash(bitcast<u32>(cell.y + j));
    for (var i = -1; i <= 1; i++) {
      let h = hash(bitcast<u32>(cell.x + i) + row);
      let d = p - vec2f(cell + vec2i(i, j)) - pair(h);
      let far = dot(d, d);
      if far < near { next = near; other = to; near = far; to = d; name = h; } else if far < next { next = far; other = d; }
    }
  }
  let a = sqrt(near);
  let b = sqrt(next);
  return Pebble(a, b - a, other / max(b, 1e-4) - to / max(a, 1e-4), hash(name + 1u));
}

// Share of a pixel `size` wide that a line covers, `away` from its middle.
fn line(away: f32, half_width: f32, size: f32) -> f32 {
  return saturate((half_width - away) / max(size, 1e-5) + 0.5) * min(2.0 * half_width / max(size, 1e-5), 1.0);
}

// Tilts a direction against a slope given in the world.
fn bent(normal: vec3f, climb: vec3f) -> vec3f { return normalize(normal - climb + normal * dot(climb, normal)); }

struct Ground {
  color: vec3f,
  rough: f32,
  height: f32,      // 0..1, top of the stones
  climb: vec2f,     // slope along x and z
  crack: f32,
  low: f32,         // 0..1, where water gathers first
  speck: f32,       // fine unevenness, around 0
}

// Grain that is always about two pixels wide and high, however slanted the ground is. `foot` is how far a pixel reaches
// along each axis; four scales blend, so none appears at an edge. Stones are no bigger than `largest`: wider cells hold
// their average and vary less.
fn grains(p: vec2f, foot: vec2f, largest: f32) -> vec2f {
  let level = log2(max(foot * 1.15, vec2f(largest * 0.14)));
  let whole = floor(level);
  let part = level - whole;
  let a = exp2(whole);
  let near = (1.0 - part.x) * hills(p / a).xy + part.x * hills(p / (a * vec2f(2.0, 1.0)) + 0.37).xy;
  let far = (1.0 - part.x) * hills(p / (a * vec2f(1.0, 2.0)) + 5.61).xy + part.x * hills(p / (a * 2.0) + 9.13).xy;
  let mixed = mix(near, far, part.y) - vec2f(0.5, 0.0);
  let sums = (1.0 - part) * (1.0 - part) + part * part;
  let cell = exp2(level);
  return mixed * inverseSqrt(sums.x * sums.y) * min(1.0, 2.0 * largest / sqrt(cell.x * cell.y));
}

// Crumbs of paper, leaf and glass, and cigarette ends: colour, then how much of the pixel they cover.
fn crumbs(at: vec2f, size: f32, crowded: f32) -> vec4f {
  let pitch = 0.105;
  let cell = floor(at / pitch);
  let h = hash_at(vec2i(cell));
  let r = pair(h);
  if r.x > crowded || size > 0.02 { return vec4f(0.0); }
  let q = pair(hash(h + 1u));
  let k = pair(hash(h + 2u));
  let turn = q.x * 6.2832;
  let away = at - (cell + 0.25 + 0.5 * q) * pitch;
  let along = dot(away, vec2f(cos(turn), sin(turn)));
  let across = dot(away, vec2f(-sin(turn), cos(turn)));
  let butt = r.y > 0.86;
  let half = select(vec2f(0.0015 + 0.0060 * k.x * k.x, 0.0010 + 0.0030 * k.y), vec2f(0.0125, 0.0036), butt);
  let ragged = select(abs(along) * abs(across) * 90.0, 0.0, butt);
  let out = max(abs(along) - half.x, abs(across) - half.y) + ragged;
  let cover = saturate(0.5 - out / size) * min(1.0, 4.0 * half.x * half.y / (size * size));
  var color = mix(vec3f(0.42, 0.40, 0.35), vec3f(0.20, 0.13, 0.060), k.y);
  if r.y < 0.30 { color = vec3f(0.055, 0.045, 0.035); }
  if butt { color = select(vec3f(0.50, 0.49, 0.45), vec3f(0.42, 0.22, 0.075), along > 0.002); }
  return vec4f(color, cover);
}

struct Place {
  at: vec2f,        // the world's x and z
  size: f32,        // mean width of a pixel on the ground, in metres
  long: f32,        // its longer side
  lane: f32,        // metres to the middle of the lane
  edge: f32,        // metres to the kerb, for the road
  foot: vec2f,      // how far a pixel reaches along x and z
}

// Detail finer than a pixel melts into its average, relief sooner than colour, so that nothing sparkles.
fn asphalt(place: Place, shift: f32, fresh: f32, grain: f32) -> Ground {
  let at = place.at;
  let size = place.size;
  let coarse = grain > 0.0065;
  var condition = fresh;
  var stones_at = at + shift;
  let wide = (hills(at * 0.45 + 3.0).x * 0.7 + hills(at * 1.3 + 9.0).x * 0.3) - 0.5;
  // Tyres, rain and oil draw everything out along the road.
  let drawn = drift(at * vec2f(0.35, 4.5) + 13.0) - 0.5;
  let speck = grains(at, place.foot, grain);
  let fine = hills(at * 37.0 + 2.0);
  let lumps = hills(at * 13.0 + 6.0);
  let rut = (place.lane - 0.82) / 0.30;
  let track = exp(-rut * rut);
  // Two polished paths, and what drips between them.
  let middle = place.lane / 0.30;
  var oil = 0.0;
  var drops = 0.0;
  if middle < 2.6 {
    oil = exp(-middle * middle) * (0.45 + 0.9 * smoothstep(0.35, 0.75, hills(at * vec2f(0.55, 2.2) + 71.0).x));
    drops = smoothstep(0.55, 0.92, hills(at * vec2f(2.3, 7.1) + 44.0).x) * oil;
  }

  // Trenches that were cut open and filled again, each with asphalt of another age, sealed along the cut.
  var seam = 0.0;
  var fill = 0.0;
  if coarse && place.edge < FAR_OFF * 0.5 {
    let pitch = vec2f(6.7, 3.3);
    let c = vec2i(floor(at / pitch));
    let h = hash_at(c + 91);
    if (h & 7u) < 2u {
      let r = pair(hash(h + 1u));
      let q = pair(hash(h + 2u));
      let half = vec2f(0.35 + 1.5 * r.x * r.x, 0.22 + 0.75 * r.y);
      let away = abs(at - (vec2f(c) + 0.5 + (q - 0.5) * 0.3) * pitch) - half;
      let d = max(away.x, away.y);
      fill = saturate(0.5 - d / size);
      seam = line(abs(d), 0.007 + 0.016 * fine.x * lumps.x, size);
      condition = mix(condition, 0.45 + 0.50 * q.x, fill);
      stones_at += fill * q.y * 40.0;
    }
  }

  let age = 1.0 - condition * condition;
  var height = 0.45;
  var climb = vec2f(0.0);
  var stone = vec3f(0.36);
  let seen = 1.0 - smoothstep(grain * 0.12, grain * 0.75, size);
  if seen > 0.0 {
    let p = pebbles(stones_at / grain);
    let r = pair(p.name);
    let s = pair(hash(p.name));
    // Broken stones of many sizes lie in dark tar. Wear bares more of them, and age bleaches them.
    let small = r.x * r.x * 0.75;
    let soft = 0.22 + 0.5 * size / grain;
    let body = smoothstep(small, small + soft, p.gap);
    let bare = smoothstep(0.0, 0.15, r.y - mix(0.12, 0.66, condition));
    let tone = (0.38 + 0.95 * s.x * s.x * s.x) * mix(vec3f(1.07, 1.0, 0.90), vec3f(0.96, 1.0, 1.04), s.y);
    stone = mix(stone, 0.10 + body * mix(vec3f(0.10), tone, bare), seen);
    height = mix(height, body * (0.55 + 0.45 * bare), seen);
    // Each stone has a broken face with its own tilt and falls off towards the tar. Tyres grind both down.
    let flatter = seen * (1.0 - smoothstep(grain * 0.15, grain * 0.7, place.long)) * mix(1.0, 0.45, track);
    climb = (p.climb * body * (1.0 - body) * 1.5 + (s - 0.5) * 0.55 * body) * flatter;
  }
  // Clusters of stones, which the eye still sees when single ones have melted together.
  let near = 1.0 - smoothstep(0.006, 0.025, place.long);
  let mid = 1.0 - smoothstep(0.02, 0.07, place.long);
  let grit = (fine.x - 0.5) * near + (lumps.x - 0.5) * 0.8 * mid;
  climb += (fine.yz * 0.050 * near + lumps.yz * 0.042 * mid) * select(0.5, 1.0, coarse);

  let tar = mix(0.030, 0.056, age);
  var value = mix(vec3f(tar), vec3f(mix(0.080, 0.285, age)), stone);
  value *= (1.0 + wide * 0.22 + drawn * select(0.10, 0.20, coarse) + grit * select(0.14, 0.17, coarse) + speck.x * mix(1.35, 0.80, seen)) * (vec3f(1.0, 0.985, 0.955) + speck.y * vec3f(0.035, 0.0, -0.045));
  var rough = mix(0.93, 0.84, height);

  value *= 1.0 + 0.16 * track;
  rough -= 0.14 * track;
  value *= 1.0 - saturate(oil * 0.24 + drops * 0.22);
  rough -= oil * 0.10 + drops * 0.12;

  // Long cracks wander; roads crews pour tar over some of them. Tired wheel paths break into a net.
  var crack = 0.0;
  let where_cracked = smoothstep(0.50, 0.60, hills(at * 0.17 + 60.0).x) * (1.0 - smoothstep(0.55, 0.75, condition)) * (1.0 - fill);
  if where_cracked > 0.0 {
    let sway = hills(at * 1.9 + 23.0);
    let bend = vec2f(0.23, 0.47);
    let way = hills((at + (sway.x - 0.5) * vec2f(0.5, 0.36)) * bend + 19.0);
    let away = abs(way.x - 0.5) / max(length(way.yz * bend), 0.04) + (fine.x - 0.5) * 0.006;
    let poured = smoothstep(0.50, 0.53, hills(at * 0.11 + 83.0).x) * f32(coarse);
    seam = max(seam, line(away, 0.024 + 0.020 * lumps.x, size) * where_cracked * poured);
    crack = line(away, 0.0016 + 0.0022 * lumps.x, size) * where_cracked * (1.0 - poured);
  }
  let tired = smoothstep(0.60, 0.74, hills(at * vec2f(0.31, 0.55) + 5.0).x) * max(track, 0.25) * age * f32(coarse) * (1.0 - fill);
  if tired > 0.02 && size < 0.03 {
    let net = pebbles(at / 0.12 + (lumps.x - 0.5) * 0.30);
    crack = max(crack, line(net.gap * 0.06, 0.0018, size) * tired);
  }
  value *= 1.0 - crack * 0.80;
  height *= 1.0 - max(crack, seam * 0.6);
  value = mix(value, TAR * (0.8 + 0.5 * lumps.x), seam * 0.92);
  rough = mix(rough, 0.48, seam);
  climb *= 1.0 - seam * 0.75;

  // Wind and water leave sand along the kerb, and black silt right against it.
  if place.edge < 0.9 {
    let ragged = place.edge + (drift(at * vec2f(1.6, 3.4) + 31.0) - 0.5) * 0.65;
    let sand = (1.0 - smoothstep(0.05, 0.50, ragged)) * (0.30 + 0.75 * fine.x) * (1.0 - 0.6 * height);
    let silt = 1.0 - smoothstep(0.01, 0.10, ragged * 0.35 + place.edge * 0.65);
    value = mix(value, SAND * (0.7 + 0.6 * fine.x), saturate(sand) * 0.62);
    value = mix(value, SILT, silt * 0.75);
    rough = mix(rough, 0.97, saturate(sand + silt));
    climb *= 1.0 - 0.5 * saturate(sand + silt);
  }

  let low = 0.66 * drift(at * vec2f(0.55, 0.9) + 50.0) + 0.42 * (1.0 - smoothstep(0.05, 0.55, place.edge)) + 0.14 * track + 0.06 * (lumps.x - 0.5);
  return Ground(value, rough, height, climb, crack, low, speck.x);
}

// Dirt that gathers where a wall or a post meets the ground: rain washes the open pavement but not this strip.
fn at_the_foot(s: Surface, away: f32, at: vec2f) -> Surface {
  if away > 0.7 { return s; }
  var out = s;
  let ragged = away + (drift(at * 7.0 + 12.0) - 0.5) * 0.16;
  let dirt = (1.0 - smoothstep(0.0, 0.16, ragged)) * 0.72;
  let stain = (1.0 - smoothstep(0.03, 0.42, away + (drift(at * 2.3 + 90.0) - 0.5) * 0.5)) * 0.24;
  out.color = mix(s.color * (1.0 - stain), SILT, dirt);
  out.rough = mix(s.rough, 0.96, dirt);
  // The sky does not reach into the corner. Real corners also do this in the ambient pass, so only a little.
  out.hollow = max(s.hollow, (1.0 - smoothstep(0.0, 0.06, away)) * 0.6);
  return out;
}

// What a thin film of water does to a porous colour: light is caught by reflection inside it.
fn soaked(c: vec3f) -> vec3f { return 0.98 - 0.98 * (1.0 - c) / (1.0 - 0.474 * c); }

// What water finds: how much the surface drinks, where it lies first, and how high the grains stand in it. All 0..1.
struct Bed {
  pores: f32,
  low: f32,
  height: f32,
}

struct Laid {
  s: Surface,
  bed: Bed,
}

fn rained(s: Surface, flat_normal: vec3f, bed: Bed) -> Surface {
  if WET <= 0.0 { return s; }
  let pores = bed.pores;
  let low = bed.low;
  let height = bed.height;
  var out = s;
  let level = smoothstep(0.80, 0.98, flat_normal.y);
  // Hollows dry last, the crown first.
  let dry_above = mix(0.66, 0.0, saturate(WET / 0.75));
  let damp = smoothstep(-0.01, 0.07, low + (0.5 - height) * 0.06 - dry_above) * mix(0.6, 1.0, level);
  let film = smoothstep(0.30, 0.95, WET + (low - 0.5) * 0.4) * mix(0.55, 1.0, level);
  let depth = low - mix(0.92, 0.405, sqrt(WET)) + (0.5 - height) * 0.035;
  let puddle = smoothstep(0.0, 0.025, depth) * level;
  // Fine dirt dries into a line where the water stood.
  let drying = 1.0 - smoothstep(0.35, 0.70, WET);
  let rim = smoothstep(-0.055, -0.035, depth) * (1.0 - smoothstep(-0.035, -0.010, depth)) * level * drying;
  out.color = mix(s.color, soaked(s.color), max(damp, puddle) * pores);
  out.color = mix(out.color, SAND * 0.75, rim * 0.20 * pores);
  out.color = mix(out.color, out.color * 0.82, puddle * pores);
  out.rough = mix(s.rough, s.rough * 0.62, damp);
  out.rough = mix(out.rough, mix(0.10, 0.26, pores), film);
  out.rough = mix(out.rough, 0.04, puddle);
  out.normal = normalize(mix(s.normal, flat_normal, max(film * 0.45, puddle)));
  out.hollow = s.hollow * (1.0 - puddle);
  return out;
}

fn street_material(row: u32) -> Material {
  switch row {
    case 32u: { return Material(vec3f(0.115, 0.113, 0.110), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // road asphalt
    case 33u: { return Material(vec3f(0.105, 0.104, 0.100), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // pavement asphalt
    case 34u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // granite kerb
    case 35u: { return Material(vec3f(0.80, 0.80, 0.80), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // road paint
    case 36u: { return Material(vec3f(0.94, 0.94, 0.94), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // sign film
    case 37u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // painted steel
    case 38u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // lens
    case 39u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // dirt
    case 40u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // granite setts
    case 41u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // enamel
    case 42u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // bark
    case 43u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // leaves
    default: { return Material(vec3f(1.0, 0.0, 1.0), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // a row nobody wrote
  }
}

// Glass beads send light back within about a degree of where it came from.
fn film_return(s: Surface, l: vec3f, v: vec3f) -> vec3f {
  return s.color * max(dot(s.normal, l), 0.0) * 28.0 * smoothstep(0.995, 1.0, max(dot(l, v), 0.0));
}

// Stone cut from a quarry: crystals of feldspar, quartz and mica, a few millimetres across. `flat` is a place on its face.
struct Granite {
  color: vec3f,
  rough: f32,
  climb: vec2f,
}

fn granite(flat: vec2f, luck: u32, size: f32, long: f32) -> Granite {
  let seen = 1.0 - smoothstep(0.0009, 0.0040, size);
  let near = 1.0 - smoothstep(0.0008, 0.003, long);
  let speck = grains(flat + 5.0, vec2f(size), 0.0050);
  var tone = vec3f(1.0 + speck.x * 0.75);
  var rough = 0.76;
  var climb = vec2f(0.0);
  if seen > 0.0 {
    let grain = pebbles(flat / 0.0033 + unit(luck) * 50.0);
    let r = pair(grain.name);
    // White and grey feldspar, smoky quartz, black mica, a little rust.
    var mineral = vec3f(1.05 + 0.55 * r.y);
    if r.x > 0.52 { mineral = vec3f(0.84, 0.83, 0.81) * (0.65 + 0.55 * r.y); }
    if r.x > 0.86 { mineral = vec3f(0.24, 0.23, 0.22) * (0.5 + 1.3 * r.y); }
    if r.x > 0.96 { mineral = vec3f(1.05, 0.80, 0.52); }
    // Crystals grow into each other, so their borders are soft.
    let clear = 0.55 + 0.45 * smoothstep(0.0, 0.25, grain.gap);
    tone *= mix(vec3f(1.0), mix(vec3f(1.0), mineral, clear), seen);
    rough = mix(rough, 0.86 - 0.40 * step(0.86, r.x), seen * 0.8);
    climb = (pair(hash(grain.name)) - 0.5) * 0.32 * near;
  }
  let pit = hills(flat * 90.0 + 4.0);
  climb += pit.yz * 0.09 * (1.0 - smoothstep(0.003, 0.010, long));
  let cloud = drift(flat * 2.2 + unit(luck) * 90.0) - 0.5;
  // Some blocks come from another quarry.
  let hue = unit(hash(luck + 5u));
  var tint = vec3f(1.0);
  if hue < 0.07 { tint = vec3f(1.12, 1.0, 0.90); } else if hue < 0.11 { tint = vec3f(1.08, 1.0, 0.80); }
  return Granite(tint * tone * (0.80 + 0.40 * unit(hash(luck + 3u))) * (1.0 + cloud * 0.42), rough, climb);
}

fn kerb(plain: Surface, p: vec3f, luck: u32, tint: vec3f, size: f32, long: f32, along: f32, above: f32) -> Surface {
  var s = plain;
  let normal = plain.normal;
  let upright = abs(normal.y) < 0.6;
  // Along a face, whichever way it looks. Rounding must not decide it for faces along an axis.
  let turn = select(1.0, -1.0, normal.x * normal.z > 0.001);
  let flat = select(p.xz, vec2f(p.x + turn * p.z, p.y), upright);
  let g = granite(flat, luck, size, long);
  s.color = tint * g.color;
  s.rough = g.rough;
  var climb = g.climb;
  // The nose is where the stone turns over. Wheels and carts broke pieces off it and off the ends.
  let nose = smoothstep(0.10, 0.40, normal.y) * (1.0 - smoothstep(0.80, 0.995, normal.y));
  let end = 1.0 - smoothstep(0.0, 0.035, along);
  let broad = hills(flat * vec2f(19.0, 27.0) + unit(luck) * 70.0);
  let small = hills(flat * 63.0 + 8.0);
  let rim = max(nose, end);
  let chip = smoothstep(0.69, 0.74, broad.x * 0.66 + small.x * 0.34 + smoothstep(0.2, 0.9, rim) * 0.12) * smoothstep(0.05, 0.35, rim);
  climb += (broad.yz * 0.38 + small.yz * 0.20) * chip * (1.0 - smoothstep(0.004, 0.02, long));
  s.color *= 1.0 + chip * 0.22;
  s.hollow = chip * 0.35;
  // Faces are splashed dark and ochre, most just above the gutter; tops are washed and rubbed clean.
  let face = 1.0 - smoothstep(0.25, 0.80, normal.y);
  let mottled = drift(flat * vec2f(2.7, 7.0) + 40.0);
  let splash = face * saturate(0.25 + 0.55 * mottled + 0.55 * (1.0 - smoothstep(0.0, 0.12, above + (mottled - 0.5) * 0.1)));
  s.color *= mix(vec3f(1.0), vec3f(0.40, 0.34, 0.255), splash * 0.88);
  // Tops carry spills, soot and a little rust.
  let spill = drift(flat * 5.3 + 20.0);
  s.color *= mix(vec3f(1.0), vec3f(0.50, 0.485, 0.455), smoothstep(0.54, 0.76, spill + (small.x - 0.5) * 0.24) * (1.0 - face) * 0.75);
  s.color *= mix(vec3f(1.0), vec3f(0.95, 0.70, 0.45), smoothstep(0.66, 0.78, drift(flat * 3.1 + 55.0)) * 0.35);
  // Tyres leave long black smears on the upper half of the face and on the nose.
  let smear = smoothstep(0.55, 0.80, hills(vec2f(flat.x * 1.7 + p.y * 6.0, p.y * 37.0) + 11.0).x) * smoothstep(0.50, 0.68, hills(vec2f(flat.x * 0.75, 3.0)).x);
  let rub = smear * max(face, nose) * smoothstep(0.03, 0.07, above);
  s.color = mix(s.color, vec3f(0.030, 0.029, 0.028), rub * 0.45);
  s.rough = mix(s.rough, 0.55, rub * 0.6);
  // Dirt runs into the joints, and moss lives there and along the gutter where the sun does not dry it.
  let shaded = 1.0 - 0.6 * saturate(dot(normal.xz, SUNNY));
  let foot = (1.0 - smoothstep(0.0, 0.045, above)) * face;
  let joint = 1.0 - smoothstep(0.0, 0.022, along + (broad.x - 0.5) * 0.02);
  s.color = mix(s.color, SILT, max(joint * 0.75, foot * 0.65));
  let green = smoothstep(0.50, 0.66, drift(flat * 5.0 + 77.0)) * max(1.0 - smoothstep(0.0, 0.05, along), foot) * shaded;
  s.color = mix(s.color, MOSS * (0.7 + 0.7 * small.x), green * 0.70);
  s.rough = mix(s.rough, 0.95, max(max(joint, foot), green));
  s.hollow = max(s.hollow, max(joint, foot) * 0.4);
  s.normal = bent(normal, select(vec3f(climb.x, 0.0, climb.y), vec3f(climb.x, climb.y, turn * climb.x), upright));
  return s;
}

// Rows of large setts across the road, each stone a little different, with soil and moss between them.
fn setts(plain: Surface, place: Place, tint: vec3f) -> Laid {
  var s = plain;
  let pitch = vec2f(0.150, 0.212);
  let ragged = hills(place.at * 31.0);
  // Rows are never quite straight.
  let q = (place.at + (hills(place.at * 0.8).x - 0.5) * vec2f(0.05, 0.0)) / pitch;
  let row = floor(q.x);
  let slide = q.y + 0.5 * f32(i32(row) & 1) + (unit(hash(bitcast<u32>(i32(row)) + 7u)) - 0.5) * 0.3;
  let h = hash_at(vec2i(i32(row), i32(floor(slide))));
  let r = pair(h);
  let t = pair(hash(h + 1u));
  let local = (vec2f(fract(q.x), fract(slide)) - 0.5) * pitch - (t - 0.5) * 0.006;
  let half = vec2f(0.0705, 0.1010) - r * vec2f(0.005, 0.008);
  let corner = 0.018 + 0.016 * t.x;
  let past = abs(local) - half + corner;
  let d = length(max(past, vec2f(0.0))) + min(max(past.x, past.y), 0.0) - corner + (ragged.x - 0.5) * 0.011;
  let out = select(select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), past.x > past.y), normalize(max(past, vec2f(1e-5))), all(past > vec2f(0.0))) * sign(local);
  // Far away single setts melt into their average, so that rows do not crawl or form rings.
  let apart = 1.0 - smoothstep(0.42, 1.10, max(place.foot.x / pitch.x, place.foot.y / pitch.y));
  let stone = 1.0 - smoothstep(-0.003 - place.size * 0.5, 0.002 + place.size * 0.5, d);
  let crumb = hills(place.at * 170.0).x;
  let g = granite(place.at, h, place.size, place.long);
  let relief = 1.0 - smoothstep(0.012, 0.05, place.long);
  // Tops are domed and polished by wheels, and none lies level.
  let round = smoothstep(-0.034, 0.0, d);
  let climb = (g.climb * 0.6 - out * round * round * 0.75 + (t - 0.5) * 0.07 + ragged.yz * 0.05) * relief * stone;
  let washed = smoothstep(0.0, 0.024, -d);
  s.color = tint * g.color * (0.60 + 0.75 * r.x) * mix(0.62, 1.0, washed);
  s.rough = mix(0.80, g.rough - 0.16, washed);
  let moist = drift(place.at * 0.9 + 15.0) + 0.30 * (1.0 - smoothstep(0.1, 0.9, place.edge)) + 0.16 * smoothstep(1.0, 2.2, place.lane);
  let green = smoothstep(0.56, 0.78, moist + (ragged.x - 0.5) * 0.35);
  let soil = mix(vec3f(0.060, 0.053, 0.042), MOSS, green * 0.8) * (0.35 + 1.1 * crumb);
  s.color = mix(soil, s.color, stone);
  s.color = mix(s.color, MOSS, green * (1.0 - washed) * stone * 0.6);
  s.color = mix(tint * (0.80 + (moist - 0.6) * 0.5 + (ragged.x - 0.5) * 0.25), s.color, apart);
  s.rough = mix(0.80, mix(0.96, s.rough, stone), apart);
  s.hollow = ((1.0 - stone) * 0.8 + stone * (1.0 - washed) * 0.25) * apart;
  s.normal = bent(plain.normal, vec3f(climb.x, 0.0, climb.y));
  let low = 0.55 * drift(place.at * 0.7 + 50.0) + 0.35 * (1.0 - smoothstep(0.05, 0.5, place.edge)) + 0.30 * (1.0 - stone);
  return Laid(s, Bed(mix(1.0, 0.7, stone), low, stone));
}

// Scratches and chips on a coat of paint: x is bare primer, y is rust. `uv` is in metres on the surface.
fn damage(uv: vec2f, size: f32, much: f32) -> vec2f {
  if size > 0.006 { return vec2f(0.0); }
  let cell = floor(uv / 0.075);
  let h = hash_at(vec2i(cell));
  let r = pair(h);
  var bare = 0.0;
  if r.x < 0.45 * much {
    let q = pair(hash(h + 1u));
    let angle = (q.x - 0.5) * 2.4;
    let away = uv - (cell + 0.35 + 0.3 * q) * 0.075;
    let way = vec2f(cos(angle), sin(angle));
    let along = clamp(dot(away, way), -0.022, 0.022);
    bare = line(length(away - way * along), 0.0003 + 0.0006 * r.y * (1.0 - abs(along) / 0.024), size);
  }
  let blot = hills(uv * 38.0 + 5.0).x * 0.7 + hills(uv * 117.0).x * 0.3;
  let chip = smoothstep(0.86, 0.88, blot + much * 0.05);
  return vec2f(max(bare, chip), smoothstep(0.90, 0.95, blot + much * 0.05));
}

// Paint on metal outdoors. `above` is the height over its foot, `much` how roughly people and cars treat it.
fn weather_beaten(plain: Surface, tint: vec3f, p: vec3f, uv: vec2f, size: f32, above: f32, much: f32, chalk: f32, metal: bool) -> Surface {
  var s = plain;
  let normal = plain.normal;
  let side = 1.0 - abs(normal.y);
  let grime = cloudy(p * vec3f(9.0, 2.5, 9.0));
  // Sun turns the coat pale and matt on the side it shines on.
  let sun = saturate(dot(normal.xz, SUNNY)) * 0.8 + saturate(normal.y) * 0.3;
  let gray = dot(tint, vec3f(0.30, 0.59, 0.11));
  s.color = mix(tint, mix(tint, vec3f(gray), 0.45) * 1.12 + 0.016, sun * chalk);
  s.rough = 0.34 + grime * 0.22 + sun * 0.16;
  s.color = mix(s.color, vec3f(0.10, 0.095, 0.085), smoothstep(0.50, 0.80, grime) * 0.22 * much);
  // Dust settles from above, and rain draws it down in streaks.
  let dust = smoothstep(0.35, 0.95, normal.y) * (0.35 + 0.75 * grime) * smoothstep(0.10, 0.24, much);
  let run = noise3(vec3f(p.x * 61.0, p.y * 1.3, p.z * 61.0)) * 0.65 + noise3(vec3f(p.x * 23.0, p.y * 0.7, p.z * 23.0)) * 0.35;
  let streak = smoothstep(0.56, 0.78, run) * side;
  s.color = mix(s.color, vec3f(0.165, 0.152, 0.128), saturate(dust * 0.55 + streak * 0.20));
  s.rough = mix(s.rough, 0.92, saturate(dust * 0.8 + streak * 0.35));
  // Hands leave grease about a metre up; tyres and dogs see to the foot.
  let reach = (above - 1.08) / 0.24;
  let hands = exp(-reach * reach) * smoothstep(0.30, 0.65, grime) * side * much;
  s.color = mix(s.color, vec3f(0.050, 0.044, 0.037), hands * 0.45);
  s.rough = mix(s.rough, 0.30, hands * 0.5);
  let foot = (1.0 - smoothstep(0.02, 0.42, above + (run - 0.5) * 0.35)) * much;
  s.color = mix(s.color, vec3f(0.105, 0.092, 0.072), foot * 0.55);
  s.rough = mix(s.rough, 0.95, foot * 0.8);
  // Film and print do not rust, and hide the metal below.
  let worn = damage(uv, size, much) * select(0.0, 1.0, metal);
  s.color = mix(s.color, vec3f(0.115, 0.105, 0.095), worn.x * 0.80);
  s.color = mix(s.color, vec3f(0.115, 0.042, 0.017), worn.y * 0.80);
  s.rough = mix(s.rough, 0.75, worn.x);
  return s;
}

// The rows above hold averages. Here they are painted in full, starting from the copy's own colour.
// Three layers of plane bark that flake off one after another. x: how much of the old one is left, y: of the middle one,
// z: height.
fn plates(p: vec3f, girth: f32, size: f32) -> vec3f {
  // Flakes have ragged round edges, and are a little taller than wide.
  let q = p * vec3f(1.0, 0.62, 1.0);
  let bend = vec3f(noise3(q * 21.0), noise3(q * 21.0 + 9.0), noise3(q * 21.0 + 23.0)) - 0.5;
  let w = q + bend * 0.045;
  let fine = (noise3(w * 62.0) - 0.5) * 0.16 * (1.0 - smoothstep(0.006, 0.02, size));
  let a = noise3(w * 13.0 + 3.0) * 0.6 + noise3(w * 29.0 + 11.0) * 0.4 + fine;
  let b = noise3(w * 10.0 + 41.0) * 0.55 + noise3(w * 24.0 + 57.0) * 0.45 + fine;
  let soft = 0.012 + size * 2.2;
  // Old trunks keep their bark, limbs shed nearly all of it.
  let old = smoothstep(-soft, soft, a - mix(0.80, 0.485, smoothstep(0.35, 0.95, girth)));
  let middle = max(old, smoothstep(-soft, soft, b - mix(0.66, 0.49, smoothstep(0.30, 0.95, girth))));
  return vec3f(old, middle, old * 0.6 + middle * 0.4);
}

// Long ridges that part and meet, for limes and pagoda trees. 1 on a ridge, 0 in a furrow.
fn furrows(p: vec3f, scale: f32) -> f32 {
  let bend = vec3f(noise3(p * vec3f(9.0, 4.0, 9.0)), 0.0, noise3(p * vec3f(9.0, 4.0, 9.0) + 19.0)) - 0.5;
  let q = (p + bend * 0.030) * vec3f(scale, scale * 0.085, scale);
  let deep = smoothstep(0.02, 0.24, abs(noise3(q) - 0.5));
  let small = smoothstep(0.0, 0.22, abs(noise3(q * vec3f(2.1, 2.6, 2.1) + 7.0) - 0.5));
  return deep * (0.62 + 0.38 * small);
}

fn bark(in: Out, plain: Surface, size: f32) -> Surface {
  let number = placements[in.copy].seed;
  let tint = placements[in.copy].tint;
  let girth = in.open;
  var s = plain;
  s.rough = 0.86;
  // The crown shades its own wood from the sky.
  let shade = tree_depth(number) * 0.7;
  let wide = cloudy(in.world * 1.7);
  if girth < 0.06 {
    // Bare old wood in a cut: grey, cracked, darker in the middle.
    s.color = tint * vec3f(0.62, 0.56, 0.50) * (0.55 + 0.9 * noise3(in.world * vec3f(60.0, 60.0, 60.0)));
    s.hollow = 0.6;
    return s;
  }
  let p = in.world + f32(number & 255u);
  let normal = normalize(in.normal);
  let across = normalize(cross(vec3f(0.02, 1.0, 0.03), normal));
  let along = cross(normal, across);
  let step = max(0.0022, size * 0.8);
  let near = 1.0 - smoothstep(0.004, 0.016, size);
  if number >> 30u == 0u {
    let k = plates(p, girth, size);
    // Twigs are brown, limbs pale, trunks a jigsaw of all ages of bark.
    let grain = noise3(p * vec3f(170.0, 95.0, 170.0)) * near + 0.5 * (1.0 - near);
    // Old plates are cracked and pocked.
    let pock = smoothstep(0.66, 0.76, noise3(p * vec3f(88.0, 60.0, 88.0) + 31.0)) * k.x * near;
    let line = noise3(p * vec3f(24.0, 17.0, 24.0) + 13.0) + 0.35 * noise3(p * vec3f(70.0, 50.0, 70.0));
    let crack = (1.0 - smoothstep(0.004, 0.016 + size * 4.0, abs(line - 0.70))) * k.x * near * smoothstep(0.42, 0.62, noise3(p * 7.0 + 3.0));
    let fresh = mix(vec3f(0.47, 0.44, 0.33), vec3f(0.40, 0.385, 0.325), smoothstep(0.35, 0.7, wide)) / vec3f(0.235, 0.205, 0.155);
    let olive = vec3f(0.235, 0.226, 0.165) / vec3f(0.235, 0.205, 0.155);
    let brown = mix(vec3f(0.155, 0.128, 0.095), vec3f(0.190, 0.172, 0.138), noise3(p * 9.0)) / vec3f(0.235, 0.205, 0.155);
    var c = mix(mix(fresh, olive, k.y), brown, k.x);
    // The newest wounds are ochre for a summer.
    let ochre = smoothstep(0.66, 0.72, noise3(p * vec3f(5.0, 3.4, 5.0) + 77.0)) * (1.0 - k.y);
    c = mix(c, vec3f(2.05, 1.72, 1.05), ochre * 0.55);
    let young = 1.0 - smoothstep(0.24, 0.46, girth);
    c = mix(c, vec3f(0.62, 0.56, 0.48), young);
    // Rain and soot run down the trunk; the foot stays damp and dark, with a breath of green.
    let foot = exp(-max(in.world.y, 0.0) * 2.2) * smoothstep(0.7, 0.95, girth);
    let streak = smoothstep(0.50, 0.78, noise3(p * vec3f(7.0, 0.7, 7.0) + 5.0)) * smoothstep(0.5, 0.9, girth);
    c *= (0.86 + 0.28 * wide) * (0.84 + 0.32 * grain) * (1.0 - streak * 0.36) * mix(vec3f(1.0), vec3f(0.46, 0.47, 0.42), foot);
    c *= (1.0 - 0.40 * pock) * (1.0 - 0.55 * crack);
    s.color = tint * c;
    if near > 0.0 {
      let e = vec2f(plates(p + across * step, girth, size).z, plates(p + along * step, girth, size).z) - k.z;
      // The old plates stand one to two millimetres proud, and the light catches their edges.
      s.normal = normalize(normal - (across * e.x + along * e.y) * (0.0016 / step) * near * (1.0 - young));
      let edge = saturate(length(e) * 1.4) * (1.0 - young);
      s.color *= 1.0 - edge * 0.42 * near;
      s.hollow = edge * 0.3;
    }
  } else {
    let scale = select(58.0, 38.0, number >> 30u == 2u);
    let thick = smoothstep(0.34, 0.85, girth);
    let r = furrows(p, scale);
    s.color = tint * mix(1.0, 0.38 + 0.98 * r, thick) * (0.80 + 0.40 * wide) * (0.85 + 0.30 * mix(0.5, noise3(p * vec3f(150.0, 60.0, 150.0)), near));
    if near > 0.0 {
      let e = vec2f(furrows(p + across * step, scale), furrows(p + along * step, scale)) - r;
      s.normal = normalize(normal - (across * e.x + along * e.y) * (0.0045 / step) * near * thick);
    }
    s.hollow = (1.0 - r) * 0.8 * thick;
  }
  s.hollow = 1.0 - (1.0 - s.hollow * 0.6) * (1.0 - shade);
  s.hollow /= 0.6;
  return s;
}

// How far a point of a leaf is from its veins. They run from the stalk into the lobes, or from the middle to the rim.
fn veins(uv: vec2f, kind: u32, size: f32) -> f32 {
  let side = vec2f(abs(uv.x), uv.y);
  var d = side.x;
  if kind == 0u {
    let lobe = normalize(vec2f(0.60, 0.52));
    d = min(d, abs(side.x * lobe.y - side.y * lobe.x) + step(dot(side, lobe), 0.0));
    let rib = abs(fract((side.y - side.x * 0.75) * 7.0) - 0.5) / 7.0;
    d = min(d, rib + 0.010);
  } else {
    d = min(d, abs(fract((side.y - side.x * 0.8) * 8.0) - 0.5) / 8.0 + 0.009);
  }
  return 1.0 - smoothstep(0.006, 0.016 + size * 6.0, d);
}

fn leaf(in: Out, plain: Surface, size: f32) -> Surface {
  let copy = placements[in.copy];
  let kind = copy.seed >> 30u;
  let season = tree_turned(copy.seed);
  let luck = hash(in.piece * 7919u + copy.seed * 104729u + 17u);
  // Seen from afar, one triangle stands for several leaves, which differ less.
  let many = select(1.0, mix(0.45, 0.85, step(0.01, season)), abs(abs(in.open - 0.5) - 0.25) < 0.1);
  let one = 0.5 + (unit(luck) - 0.5) * many;
  let two = 0.5 + (unit(hash(luck + 1u)) - 0.5) * many;
  let three = unit(hash(luck + 2u));
  var s = plain;
  // Seen from below a leaf is paler, greyer and matt.
  let under = 1.0 - step(0.5, in.open);
  let vein = veins(in.uv, kind, size) * (1.0 - smoothstep(0.004, 0.014, size));
  var c = copy.tint * (0.78 + 0.44 * one) * mix(vec3f(0.92, 0.97, 1.10), vec3f(1.14, 1.04, 0.80), two);
  if season > 0.0 {
    // Every leaf is somewhere between green, yellow and brown, and turns from its rim inwards.
    let rim = smoothstep(0.15, 0.62, length(in.uv - vec2f(0.0, 0.42)));
    let age = season + (one - 0.5) * 0.95 + (rim - 0.45) * 0.30 + (noise3(vec3f(in.uv * 9.0, three * 40.0)) - 0.5) * 0.25 - vein * 0.10;
    let green = vec3f(0.36, 0.86, 0.80);
    let gold = mix(vec3f(1.45, 1.42, 0.90), vec3f(1.42, 1.08, 0.80), three);
    let brown = mix(vec3f(0.86, 0.47, 0.60), vec3f(0.46, 0.32, 0.60), two);
    c = copy.tint * (0.85 + 0.30 * two) * mix(mix(green, gold, smoothstep(0.18, 0.46, age)), brown, smoothstep(0.56, 0.86, age));
  }
  c = mix(c, c * 1.35 + 0.012, vein * 0.45);
  // Deep in the crown the light has already been through other leaves.
  let depth = tree_depth(copy.seed);
  c *= mix(vec3f(1.0), vec3f(0.50, 0.56, 0.42), depth);
  s.color = mix(c, mix(c, vec3f(brightness(c)), 0.28) * 1.55, under * (1.0 - season * 0.5));
  s.rough = mix(0.46 + 0.2 * three, 0.85, under) + season * 0.2;
  s.hollow = depth * 1.05;
  return s;
}

// Light that has gone through a leaf: more yellow than what it sends back, and darker along the veins. `behind` is what
// falls on its other side.
fn leaf_through(in: Out, s: Surface, behind: vec3f) -> vec3f {
  let season = tree_turned(placements[in.copy].seed);
  let vein = veins(in.uv, placements[in.copy].seed >> 30u, 0.0);
  let under = 1.0 - step(0.5, in.open);
  return s.color * mix(1.0, 0.72, under) * mix(vec3f(1.55, 1.65, 0.48), vec3f(1.45, 1.20, 0.35), season) * (1.0 - 0.35 * vein) * behind;
}

fn street_surface(in: Out, plain: Surface, dx: vec3f, dy: vec3f) -> Surface {
  let copy = placements[in.copy];
  let tint = copy.tint * in.shade;
  let normal = plain.normal;
  let luck = hash(in.piece * 7919u + copy.seed * 104729u + 17u);
  let marked = all(in.uv > vec2f(MARKED * 0.5));
  let marks = select(vec2f(FAR_OFF), in.uv - MARKED, marked);
  let place = Place(in.world.xz, sqrt(length(dx) * length(dy)), max(length(dx), length(dy)), marks.x, marks.y, max(abs(dx.xz), abs(dy.xz)));
  let size = place.size;
  let at = place.at;
  // Meshes that were made in place have no foot of their own.
  let above = select(in.world.y - copy.position.y, FAR_OFF, all(copy.position.xyz == vec3f(0.0)));
  var s = plain;
  s.color = tint;
  var soil = Bed(0.0, 0.3, 0.5);
  // Every large function is called from one place only: graphics compilers copy or spill them otherwise, and that costs
  // far more than the function itself.
  switch in.paint {
    case ROAD, WALK, ROAD_PAINT: {
      let paint = in.paint == ROAD_PAINT;
      let walk = in.paint == WALK;
      let own = select(unit(luck), 0.5, paint);
      var here = place;
      // On a pavement the first distance is to the nearest wall or post.
      if walk { here.lane = FAR_OFF; }
      let g = asphalt(here, select(own * 31.0, 0.0, paint), select(in.open, 0.42, paint), select(0.0078, 0.0055, walk));
      s.color = g.color * select(tint, vec3f(1.0), paint) * (0.88 + 0.24 * own);
      s.rough = g.rough - select(0.0, 0.05, walk);
      s.hollow = (1.0 - g.height) * 0.30;
      var climb = g.climb;
      soil = Bed(1.0, g.low, g.height);
      if walk {
        // Old chewing gum: pale when grey asphalt is dark, dark when it is fresh.
        let cell = floor(at / 0.30);
        let r = pair(hash_at(vec2i(cell) + 53));
        let middle = (cell + 0.12 + 0.76 * pair(hash_at(vec2i(cell) + 71))) * 0.30;
        let wide = 0.007 + 0.013 * r.x;
        let laid = saturate((wide - length(at - middle) + (hills(at * 95.0).x - 0.5) * 0.009) / max(size * 1.5, 0.003)) * min(1.0, wide * wide * 3.0 / (size * size)) * step(0.30, r.y);
        s.color = mix(s.color, s.color * select(0.45, 1.65, r.y > 0.62), laid * 0.75);
        climb *= 1.0 - laid * 0.8;
        s = at_the_foot(s, marks.x, at);
        soil.low -= 0.05;
      }
      let litter = crumbs(at, size, 0.07 + 0.42 * (1.0 - smoothstep(0.05, 0.6, marks.y)) + select(0.0, 0.16 * (1.0 - smoothstep(0.05, 0.5, marks.x)), walk));
      s.color = mix(s.color, litter.rgb, litter.a);
      climb *= 1.0 - litter.a;
      if paint {
        let patchy = drift(at * 5.0 + 1.0);
        // The roller leaves fine lines along the road, and paint frays along them.
        let fine = drift(at * vec2f(9.0, 85.0) + 5.0);
        // Paint goes first from the tops of the stones and in patches, last from the hollows.
        let loss = (1.0 - in.open) * 1.25 + (patchy - 0.5) * 0.85 + (fine - 0.5) * 0.45 + (g.height - 0.45) * 0.36;
        let net = pebbles(at * 6.0 + (patchy - 0.5) * 0.9);
        let split = line(net.gap * 0.085, 0.0012, size) * smoothstep(0.05, 0.45, 1.0 - in.open) * smoothstep(0.42, 0.60, hills(at * 1.1 + 3.0).x);
        let coat = (1.0 - smoothstep(0.47, 0.57 + size * 6.0, loss)) * (1.0 - split * 0.85) * (1.0 - g.crack);
        // A thin coat follows the stones and shows their dirty hollows. Tyres leave grey rubber on it.
        let through = dot(g.color, vec3f(0.33)) / 0.12 - 1.0;
        let rut = (place.lane - 0.82) / 0.34;
        let rubber = 0.20 * exp(-rut * rut) + 0.10 * smoothstep(0.45, 0.7, patchy);
        let grime = (0.74 + 0.30 * in.open) * (1.0 + (drift(at * 1.7 + 8.0) - 0.5) * 0.30 + (fine - 0.5) * 0.16 + clamp(through, -0.8, 0.8) * 0.14 + g.speck * 0.75) * (1.0 - rubber);
        s.color = mix(s.color, tint * grime * mix(vec3f(1.0), vec3f(1.0, 0.98, 0.94), rubber * 4.0), coat);
        s.rough = mix(s.rough, 0.66, coat);
        s.hollow *= mix(1.0, 0.4, coat);
        climb *= mix(1.0, 0.50, coat);
        soil.pores = mix(1.0, 0.45, coat);
        soil.low -= 0.04 * coat;
      }
      s.normal = bent(normal, vec3f(climb.x, 0.0, climb.y));
    }
    case KERB, SETT: {
      // Setts without marks are single stones of a pavement laid one by one.
      if in.paint == SETT && marked {
        let laid = setts(plain, place, tint);
        s = laid.s;
        soil = laid.bed;
      } else {
        s = kerb(plain, in.world, luck, tint, size, place.long, select(marks.x, FAR_OFF, in.paint == SETT), marks.y);
        soil = Bed(0.85, 0.42, 0.5);
      }
    }
    case FILM, STEEL: {
      let film = in.paint == FILM;
      // Leaves, and iron in the ground, are made in place: people and rain keep them clean.
      let used = select(select(1.0, 0.15, above > FAR_OFF * 0.5), 0.25, film);
      s = weather_beaten(plain, tint, in.world, in.uv, size, select(above, FAR_OFF, film), used, select(0.75, 0.55, film), !film);
      if film { s.rough = min(s.rough, 0.70); }
    }
    case LENS: { s.rough = 0.12; }
    case DIRT: {
      s.color = tint * (0.6 + 0.8 * cloudy(in.world * 14.0));
      s.rough = 0.97;
      soil.pores = 0.9;
    }
    case BARK: { s = bark(in, s, size); }
    case LEAF: { s = leaf(in, s, size); }
    default: { s.rough = 0.13; }                     // enamel, and the paint of cars
  }
  if in.paint != LENS { s = rained(s, normal, soil); }
  return s;
}
