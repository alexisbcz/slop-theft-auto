// The air above us: how it scatters and swallows sunlight. After S. Hillaire, "A Scalable and Production Ready Sky and
// Atmosphere Rendering Technique", 2020. Lengths in kilometres. Light is written as in docs/lighting.md: what a white wall
// would send back.

const GROUND_RADIUS: f32 = 6360.0;
const AIR_RADIUS: f32 = 6460.0;

// Per kilometre at sea level. Air and ozone were fitted, so that three colours give the same sky as 23 wavelengths do.
const AIR_SCATTER = vec3f(6.78e-3, 13.6e-3, 31.9e-3);
const OZONE = vec3f(2.39e-3, 1.88e-3, 0.05e-3);
// The haze of a clear day over a city: a vertical beam loses 12% to it. With less, a low sun is too yellow and too strong,
// and the sky across from it turns green.
const HAZE = vec3f(0.088, 0.107, 0.147);
const HAZE_SCATTERS: f32 = 0.93;
const HAZE_HEIGHT: f32 = 1.2;
const HAZE_FORWARD: f32 = 0.76;
// Sunlight above the air: 133 100 lux.
const SUN_ABOVE = vec3f(2.87, 2.60, 2.39);
// Lamps of a city shine on the air at night: 0.03 lux come back from a clear sky, mostly from low down, and 0.3 lux from
// clouds, which are then the brightest part of the sky.
const CITY_GLOW = vec3f(1.40, 0.92, 0.62) * 3.9e-7;
const CITY_CLOUD = vec3f(1.77, 0.85, 0.34) * 5.7e-6;

// Twilight is a million times darker than noon. The small pictures hold it multiplied by this, so that 16 bits suffice.
fn air_gain() -> f32 { return exp2(clamp(-globals.sun.y * 110.0, 0.0, 17.5)); }

// How much air, haze and ozone there is at a height.
fn air_at(height: f32) -> vec3f {
  return vec3f(exp(-height / 8.0), exp(-height / HAZE_HEIGHT), max(0.0, 1.0 - abs(height - 25.0) / 15.0));
}

fn air_loss(amount: vec3f) -> vec3f { return AIR_SCATTER * amount.x + HAZE * amount.y + OZONE * amount.z; }

// Way to the top of the air from a distance `r` to the middle of the earth, upwards by `up`.
fn way_out(r: f32, up: f32) -> f32 {
  return -r * up + sqrt(max(r * r * (up * up - 1.0) + AIR_RADIUS * AIR_RADIUS, 0.0));
}

fn horizon_of(height: f32) -> f32 {
  let q = GROUND_RADIUS / (GROUND_RADIUS + height);
  return -sqrt(max(1.0 - q * q, 0.0));
}

// Sunlight that gets through to a height, for a sun that stands at `up` there. Its lower part may be under the horizon.
fn sun_through(height: f32, up: f32) -> vec3f {
  let low = horizon_of(height);
  let size = vec2f(textureDimensions(air_through_map));
  let at = vec2f(sqrt(max(up - low, 0.0) / (1.0 - low)), sqrt(clamp(height / 100.0, 0.0, 1.0)));
  let light = textureSampleLevel(air_through_map, linear_sampler, (at * (size - 1.0) + 0.5) / size, 0.0).rgb;
  return light * clamp((up - low) / 0.0093 + 0.5, 0.0, 1.0);
}

// Light that has bounced more than once, for sunlight of 1. The picture holds its logarithm, for suns up to this many
// radians above and below the real one: along one line of sight the sun's height changes, because the earth is round.
const BOUNCE_REACH: f32 = 0.2;

fn bounced(height: f32, up: f32) -> vec3f {
  let size = vec2f(textureDimensions(air_bounce_map));
  let away = asin(clamp(up, -1.0, 1.0)) - asin(clamp(globals.sun.y, -1.0, 1.0));
  let at = vec2f(clamp(0.5 + 0.5 * away / BOUNCE_REACH, 0.0, 1.0), sqrt(clamp(height / 100.0, 0.0, 1.0)));
  return exp2(textureSampleLevel(air_bounce_map, linear_sampler, (at * (size - 1.0) + 0.5) / size, 0.0).rgb);
}

// Haze throws most light forwards. Cornette and Shanks.
fn haze_phase(c: f32, g: f32) -> f32 {
  return 0.11936621 * (1.0 - g * g) * (1.0 + c * c) / ((2.0 + g * g) * pow(max(1.0 + g * g - 2.0 * g * c, 1e-5), 1.5));
}

// Directions of the upper half-sphere on a square, and back.
fn dome_spot(d: vec3f) -> vec2f {
  let p = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  return vec2f(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

fn dome_direction(at: vec2f) -> vec3f {
  let q = at * 2.0 - 1.0;
  let p = vec2f(q.x + q.y, q.x - q.y) * 0.5;
  return normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}

// The clear sky without the sun itself, times `air_gain()`. Finest near the horizon and near the sun.
fn clear_sky(direction: vec3f) -> vec3f {
  let size = vec2f(textureDimensions(sky_map));
  let away = turned_from_sun(direction);
  let at = vec2f(sqrt(away / 3.14159265), sqrt(asin(clamp(direction.y, 0.0, 1.0)) / 1.5707963));
  return textureSampleLevel(sky_map, linear_sampler, (at * (size - 1.0) + 0.5) / size, 0.0).rgb;
}

// Below the horizon the sky at the horizon goes on.
fn over_horizon(d: vec3f) -> vec3f { return normalize(vec3f(d.x, max(d.y, 0.0), d.z)); }

// Angle between the sun and a direction, seen on a map.
fn turned_from_sun(direction: vec3f) -> f32 {
  let a = direction.xz;
  let b = globals.sun.xz;
  if dot(a, a) < 1e-9 || dot(b, b) < 1e-9 { return 1.5707963; }
  return abs(atan2(a.x * b.y - a.y * b.x, dot(a, b)));
}

// The plan of the clouds, `z` of `grain_map`, repeats after so many kilometres.
const PLAN_SIDE: f32 = 40.0;

// Wind carries the clouds: 9 metres a second. The tick of the packet counts, so every host shows the same sky.
fn blown() -> vec2f { return START + vec2f(1.36e-4, 0.63e-4) * globals.mode.w; }

const START = vec2f(19.5, 12.0);

// How much sun the clouds let through to a place on the ground. The plan changes over 150 metres, so edges are soft.
fn cloud_shade(world: vec3f) -> f32 {
  let sun = globals.sun.xyz;
  let at = world.xz * 0.001 + sun.xz * 1.75 / max(sun.y, 0.08) + blown();
  let plan = textureSampleLevel(grain_map, repeat_sampler, at / PLAN_SIDE + 0.5, 0.0).z;
  // A studio has no sky, so no clouds either.
  return select(1.0, 1.0 - 0.85 * smoothstep(0.02, 0.22, plan), globals.look.y > 0.5);
}

// Average colour of the street and the walls opposite.
const STREET = vec3f(0.30, 0.27, 0.23);

// All directions on a square: straight up in the middle, straight down in the corners.
fn facing_spot(d: vec3f) -> vec2f {
  let n = d / (abs(d.x) + abs(d.y) + abs(d.z));
  var p = n.xz;
  if n.y < 0.0 { p = (1.0 - abs(n.zx)) * select(vec2f(-1.0), vec2f(1.0), n.xz >= vec2f(0.0)); }
  return p * 0.5 + 0.5;
}

fn facing_direction(q: vec2f) -> vec3f {
  let up = 1.0 - abs(q.x) - abs(q.y);
  var p = q;
  if up < 0.0 { p = (1.0 - abs(q.yx)) * select(vec2f(-1.0), vec2f(1.0), q >= vec2f(0.0)); }
  return normalize(vec3f(p.x, up, p.y));
}
