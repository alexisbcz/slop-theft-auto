// The open sky, and what polished surfaces see when nothing better is known. Linear light, before exposure.

// The sun on a surface that faces it: 5500 K when it is high, 3500 K when it is low. Its strength is set so that 1.12
// stands for 100 000 lux, beside a sky strength of 0.45 for 20 000 lux.
fn sun_color() -> vec3f { return mix(vec3f(1.55, 0.89, 0.41), vec3f(1.14, 0.97, 0.86), smoothstep(0.0, 0.5, globals.sun.y)); }

fn sun_light() -> vec3f { return sun_color() * globals.sun.w * 1.7; }

// The clear sky is a blend of these two, from the horizon to straight up. tools/light works out both apart.
fn sky_high() -> f32 { return clamp(globals.sun.y * 2.5, 0.0, 1.0); }

fn sky_deep() -> vec3f { return mix(vec3f(0.10, 0.14, 0.26), vec3f(0.15, 0.28, 0.58), sky_high()) * globals.sky.w * 2.0; }

fn sky_low() -> vec3f { return mix(vec3f(0.62, 0.42, 0.30), vec3f(0.66, 0.74, 0.84), sky_high()) * globals.sky.w * 2.0; }

fn sky_light(direction: vec3f, clouds: bool) -> vec3f {
  let sun = globals.sun.xyz;
  let up = max(direction.y, 0.0);
  var color = mix(sky_low(), sky_deep(), pow(up, 0.45));
  let near = max(dot(direction, sun), 0.0);
  color += sun_color() * globals.sun.w * (pow(near, 6.0) * 0.05 + pow(near, 90.0) * 0.25);
  if clouds && direction.y > 0.01 {
    let p = direction / (direction.y + 0.12) * 1.6;
    let c = smoothstep(0.50, 0.78, cloudy(vec3f(p.xz, 1.0)));
    let thick = cloudy(vec3f(p.xz + sun.xz * 0.35, 1.0));
    let lit_cloud = mix(vec3f(1.15, 1.10, 1.02), vec3f(0.55, 0.59, 0.66), smoothstep(0.45, 0.85, thick)) * globals.sky.w * 2.1;
    color = mix(color, lit_cloud, c * smoothstep(0.01, 0.18, direction.y));
  }
  return color;
}

// Light from the whole half-sphere around a direction.
fn sky_around(normal: vec3f) -> vec3f {
  if globals.look.y < 0.5 { return mix(vec3f(0.55, 0.53, 0.52), vec3f(1.0), normal.y * 0.5 + 0.5) * globals.sky.rgb * globals.sky.w; }
  let up = normal.y * 0.5 + 0.5;
  let above = mix(vec3f(0.62, 0.66, 0.72), vec3f(0.55, 0.66, 0.86), clamp(normal.y, 0.0, 1.0)) * globals.sky.w * 1.5;
  // Street and facades opposite, lit by the sun and sky themselves.
  let below = vec3f(0.30, 0.27, 0.23) * (globals.sky.w * 0.8 + globals.sun.w * max(globals.sun.y, 0.0) * 0.35);
  return mix(below, above, smoothstep(0.0, 1.0, up));
}

// What a smooth surface reflects. `rough` blurs it.
fn surroundings(direction: vec3f, rough: f32) -> vec3f {
  let blurred = sky_around(direction);
  if globals.look.y < 0.5 { return mix(air(direction) * 1.4, blurred, rough); }
  // Across a street the view ends on another row of houses, up to about 35 degrees.
  let edge = 0.50 + 0.10 * noise3(vec3f(atan2(direction.x, direction.z) * 9.0, 1.0, 1.0));
  let house = vec3f(0.42, 0.38, 0.31) * (globals.sky.w * 0.9 + globals.sun.w * 0.15)
    * mix(0.55, 1.0, smoothstep(-0.2, 0.5, direction.y));
  let soft = 0.02 + rough * 0.6;
  let sharp = mix(house, sky_light(direction, true), smoothstep(edge - soft, edge + soft, direction.y));
  return mix(sharp, blurred, clamp(rough * 1.3, 0.0, 1.0));
}

fn background(direction: vec3f) -> vec3f {
  if globals.look.y < 0.5 { return air(direction); }
  return sky_light(normalize(vec3f(direction.x, max(direction.y, 0.0), direction.z)), true);
}
