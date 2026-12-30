// Which lamps reach a place, the shape of their light, and what plain shapes get of it.

// Squares of the ground, as in engine/stage/lamp_list.blood.
const LIST_SIDE: i32 = 32;
const LIST_SQUARE: f32 = 4.0;

fn lamp_words() -> u32 { return (u32(globals.look.w) + 31u) / 32u; }

// The number of the square that a point stands on.
fn lamp_square(world: vec3f) -> u32 {
  let middle = vec2i(floor(globals.eye.xz / LIST_SQUARE)) - LIST_SIDE / 2;
  let at = clamp(vec2i(floor(world.xz / LIST_SQUARE)) - middle, vec2i(0), vec2i(LIST_SIDE - 1));
  return u32(at.y * LIST_SIDE + at.x);
}

// One bit for each of the lamps `word` * 32 to `word` * 32 + 31 that may reach this square.
fn lamps_near(square: u32, word: u32) -> u32 {
  let count = u32(globals.look.w);
  if globals.mode.z > 0.0 { return 0xffffffffu >> (32u - min(count - word * 32u, 32u)); }
  let at = square * lamp_words() + word;
  let row = count + at / 4u;
  switch at & 3u {
    case 0u: { return lamps[row].shadow; }
    case 1u: { return lamps[row].group; }
    case 2u: { return lamps[row].beam; }
    default: { return lamps[row].aim; }
  }
}

// Share of a lamp's light that goes in a direction. The same shapes as `engine/car_signs/beam.blood`: the dipped beam
// ends at an edge that is level on the left and climbs at 15 degrees on the right.
fn lamp_shape(lamp: Lamp, away: vec3f) -> f32 {
  let shape = lamp.beam & 7u;
  if shape == 0u { return 1.0; }
  if shape == 3u || shape == 4u { return hanging_shape(shape, -away.y); }
  let e = unpack2x16snorm(lamp.aim);
  var ahead = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let fold = max(-ahead.z, 0.0);
  ahead.x += select(fold, -fold, ahead.x >= 0.0);
  ahead.y += select(fold, -fold, ahead.y >= 0.0);
  ahead = normalize(ahead);
  let kerb = normalize(cross(ahead, vec3f(0.0, 1.0, 0.0)));
  let far = dot(away, ahead);
  if far <= 0.001 { return 0.0; }
  let x = dot(away, kerb) / far;
  let y = dot(away, cross(kerb, ahead)) / far;
  if shape == 5u {
    // A tenth of the light at 17 degrees; the hood still gets a glimmer.
    let q = 1.0 + (x * x + y * y) / (0.22 * 0.22);
    return 0.95 / (q * q) + 0.05 * far;
  }
  if shape == 2u {
    let q = x * x / (0.17 * 0.17) + y * y / (0.075 * 0.075);
    return 1.9 / (1.0 + q) / (1.0 + q * 0.2);
  }
  let below = max(x, 0.0) * 0.267949 - 0.01 - y;
  let side = (x - 0.03) / 0.32;
  let deep = max(below, 0.0) / 0.085;
  let spread = 1.0 / (1.0 + side * side) / (1.0 + side * side * 0.25);
  return spread * ((exp(-deep) * 0.86 + 0.14 * exp(-deep * 0.22)) * smoothstep(-0.003, 0.006, below) + 0.012);
}

// Lamps that hang straight, by the cosine of the angle from straight down. The same as `Beam.share` in
// engine/stage/placed.blood. A street lens lights the road evenly: the further out, the stronger, up to 65 degrees.
fn hanging_shape(shape: u32, down: f32) -> f32 {
  if shape == 3u {
    let c = max(down, 0.17);
    return 0.354 * pow(c, -1.4) * smoothstep(0.1736, 0.5, c);
  }
  let c = max(down, 0.2);
  // The iron plate under the lamp keeps some light from the foot of the post.
  let foot = 1.0 - 0.45 * smoothstep(0.90, 0.985, c);
  return 0.354 * pow(c, -1.4) * smoothstep(0.10, 0.5, down) * foot + 0.05 * (1.0 - smoothstep(0.35, 0.9, -down));
}

const ON_SHAPES: u32 = 8u;

// Light of the lamps that also reach plain shapes, already dimmed by the same fog as in `lit`.
fn lamplight(base: vec3f, world: vec3f, normal: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  let square = lamp_square(world);
  for (var word = 0u; word < lamp_words(); word++) {
  for (var near = lamps_near(square, word); near != 0u; near &= near - 1u) {
    let lamp = lamps[word * 32u + firstTrailingBit(near)];
    if (lamp.beam & ON_SHAPES) == 0u { continue; }
    let to = lamp.position - world;
    let far2 = dot(to, to);
    let facing = dot(to, normal);
    if far2 > lamp.reach * lamp.reach || facing <= 0.0 { continue; }
    let l = to / sqrt(far2);
    let q = far2 / (lamp.reach * lamp.reach);
    let fade = 1.0 - q * q;
    sum += lamp.color * fade * fade / max(far2, 0.01) * dot(normal, l) * lamp_shape(lamp, -l);
  }
  }
  let thick = distance(globals.eye.xyz, world) * globals.air.w;
  return base * sum * exp(-thick - pow(thick * 0.9, 2.0));
}
