// The open sky, and what polished surfaces see when nothing better is known. Linear light, before exposure.
// The pictures it reads are drawn by atmosphere.wgsl and clouds.wgsl. They hold a sky strength of 1.

// Colours of this moment, from the last column of `day_map`: 0 sun, 1 scale of the sky pictures, 2 and 3 the parts of
// the sky for light worked out beforehand, 4 how much sun the clouds let through here.
fn day(row: i32) -> vec3f { return textureLoad(day_map, vec2i(16, row), 0).rgb; }

// The sun on a surface that faces it: nearly white when high, orange at 8 degrees, red at the horizon. Brightness 1, so
// that a strength of 1.12 stands for 100 000 lux, beside a sky strength of 0.45 for 20 000 lux.
// A studio has no sky pictures; its lamp keeps one colour for each height.
fn sun_color() -> vec3f {
  let lamp = mix(vec3f(1.55, 0.89, 0.41), vec3f(1.14, 0.97, 0.86), smoothstep(0.0, 0.5, globals.sun.y));
  return select(lamp, day(0), globals.look.y > 0.5);
}

fn sun_light() -> vec3f { return sun_color() * globals.sun.w * 1.7; }

// The same where it is not worth asking for every place: with the clouds over the camera.
fn sun_around() -> vec3f { return sun_light() * day(4).x; }

// tools/light works out two skies apart: one that is bright at the horizon, one that is bright straight up. This much of
// each comes closest to the sky of this moment, and gives exactly its light on open ground.
fn sky_low() -> vec3f { return day(2) * globals.sky.w; }

fn sky_deep() -> vec3f { return day(3) * globals.sky.w; }

fn sky_scale() -> f32 { return day(1).x * globals.sky.w; }

// The glow close around the sun, from the largest grains of haze. Too narrow for the sky picture.
fn sun_glow(direction: vec3f) -> vec3f {
  let near = haze_phase(dot(direction, globals.sun.xyz), 0.95);
  return sun_light() * near * 3.14159265 * 0.012 / (max(direction.y, 0.0) + 0.06);
}

// The sun is 0.53 degrees wide and a little darker at its rim. `display` lowers it to what the
// picture can hold, and keeps its colour.
fn sun_disc(direction: vec3f) -> vec3f {
  let off = distance(direction, globals.sun.xyz) / 0.00465;
  if off > 1.1 || globals.sun.w <= 0.0 { return vec3f(0.0); }
  let rim = 0.4 + 0.6 * sqrt(max(1.0 - off * off, 0.0));
  return sun_light() * 46000.0 * rim * (1.0 - smoothstep(0.93, 1.07, off));
}

fn sky_light(direction: vec3f, clouds: bool) -> vec3f {
  if !clouds { return clear_sky(direction) * sky_scale(); }
  let size = vec2f(textureDimensions(dome_map));
  let at = dome_spot(vec3f(direction.x, max(direction.y, 0.0), direction.z));
  return textureSampleLevel(dome_map, linear_sampler, (at * (size - 1.0) + 0.5) / size, 0.0).rgb * sky_scale();
}

// Light from the whole half-sphere around a direction.
fn sky_around(normal: vec3f) -> vec3f {
  if globals.look.y < 0.5 { return mix(vec3f(0.55, 0.53, 0.52), vec3f(1.0), normal.y * 0.5 + 0.5) * globals.sky.rgb * globals.sky.w; }
  let at = (facing_spot(normal) * 15.0 + 0.5) / vec2f(textureDimensions(day_map));
  let sky = textureSampleLevel(day_map, linear_sampler, at, 0.0).rgb * globals.sky.w;
  // A fifth of the street and the walls opposite is in the sun.
  return sky + STREET * sun_around() * max(globals.sun.y, 0.0) * 0.2 * (0.5 - 0.5 * normal.y);
}

// What a smooth surface reflects. `rough` blurs it.
fn surroundings(direction: vec3f, rough: f32) -> vec3f {
  let blurred = sky_around(direction);
  if globals.look.y < 0.5 { return mix(air(direction) * 1.4, blurred, rough); }
  // Across a street the view ends on another row of houses, up to about 35 degrees. Lit as in tools/light.
  let edge = 0.50 + 0.10 * noise3(vec3f(atan2(direction.x, direction.z) * 9.0, 1.0, 1.0));
  let house = vec3f(0.42, 0.38, 0.31) * ((sky_low() + sky_deep()) * 0.45 + sun_around() * max(globals.sun.y, 0.0) * 0.22)
    * mix(0.55, 1.0, smoothstep(-0.2, 0.5, direction.y));
  let soft = 0.02 + rough * 0.6;
  let sharp = mix(house, sky_light(direction, true), smoothstep(edge - soft, edge + soft, direction.y));
  return mix(sharp, blurred, clamp(rough * 1.3, 0.0, 1.0));
}

fn background(direction: vec3f) -> vec3f {
  if globals.look.y < 0.5 { return air(direction); }
  if direction.y < 0.0 { return far_ground(direction); }
  return sky_light(direction, true) + sun_glow(direction) + sun_disc(direction);
}

// Where nothing is built the ground goes on, and fades into the sky at the horizon.
fn far_ground(direction: vec3f) -> vec3f {
  let far = max(globals.eye.y, 1.5) / max(-direction.y, 1e-5);
  // Roofs, trees and shadows: darker than a street.
  let light = STREET * 0.45 * (sky_around(vec3f(0.0, 1.0, 0.0)) + sun_around() * max(globals.sun.y, 0.0));
  return hazed(light, direction, far, 1.0) + sun_glow(over_horizon(direction)) * (1.0 - exp(-far * 0.0003));
}

// The view itself, where the clouds have a sharper picture of their own. `at` is the place on the screen, 0 to 1.
fn open_view(direction: vec3f, at: vec2f) -> vec3f {
  if direction.y < 0.0 { return far_ground(direction); }
  let cloud = clouds_at(at);
  // Even a thin cloud hides the sun's edge.
  return clear_sky(direction) * sky_scale() * cloud.a + cloud.rgb * sky_scale() + sun_glow(direction) * cloud.a + sun_disc(direction) * pow(cloud.a, 4.0);
}

// Clouds are drawn at less than half size with a pattern of two by two dots. Four reads one texel apart take it out exactly.
fn clouds_at(at: vec2f) -> vec4f {
  let texel = 1.0 / vec2f(textureDimensions(cloud_map));
  var sum = textureSampleLevel(cloud_map, linear_sampler, at + vec2f(-0.5, -0.5) * texel, 0.0);
  sum += textureSampleLevel(cloud_map, linear_sampler, at + vec2f(0.5, -0.5) * texel, 0.0);
  sum += textureSampleLevel(cloud_map, linear_sampler, at + vec2f(-0.5, 0.5) * texel, 0.0);
  sum += textureSampleLevel(cloud_map, linear_sampler, at + vec2f(0.5, 0.5) * texel, 0.0);
  return sum * 0.25;
}

// Distance fades into the sky behind it: 2 or 3% over 90 metres. One sees 15 kilometres in such air.
// `daylit` is how much of the open sky lights the air there: none in a closed room.
fn hazed(light: vec3f, direction: vec3f, far: f32, daylit: f32) -> vec3f {
  if globals.look.y < 0.5 { return mix(light, air(direction), 1.0 - exp(-far * globals.air.w)); }
  let kept = exp(-far * (AIR_SCATTER * 0.001 + HAZE * 0.0025 + globals.air.w));
  let behind = clear_sky(over_horizon(direction)) * sky_scale();
  return light * kept + behind * (1.0 - kept) * daylit;
}
