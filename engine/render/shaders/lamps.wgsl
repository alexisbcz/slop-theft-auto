// Lamps on everything that is not a model: the shape of their light, and what plain shapes and mannequins get of it.

// Share of a lamp's light that goes in a direction. The same shapes as `engine/car_signs/beam.blood`: the dipped beam
// ends at an edge that is level on the left and climbs at 15 degrees on the right.
fn lamp_shape(lamp: Lamp, away: vec3f) -> f32 {
  let shape = lamp.beam & 3u;
  if shape == 0u { return 1.0; }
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

const ON_SHAPES: u32 = 4u;

// Light of the lamps that also reach plain shapes, already dimmed by the same fog as in `lit`.
fn lamplight(base: vec3f, world: vec3f, normal: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0u; i < u32(globals.look.w); i++) {
    let lamp = lamps[i];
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
  let thick = distance(globals.eye.xyz, world) * globals.air.w;
  return base * sum * exp(-thick - pow(thick * 0.9, 2.0));
}
