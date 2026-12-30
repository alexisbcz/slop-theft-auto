// Small heaped clouds and thin high wisps, lit by the sun and the sky that the air lets through to them. Lengths in
// kilometres. Colours are held like those of the sky picture, see `air_gain`; alpha is what the cloud lets through.

const CLOUD_FLOOR: f32 = 1.3;
const CLOUD_TOP: f32 = 2.7;
const CLOUD_LOSS: f32 = 26.0;   // share lost per kilometre in full cloud
const CLOUD_COVER: f32 = 0.575; // higher is a clearer sky
const WISP_HEIGHT: f32 = 8.0;

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) ndc: vec2f,
}

@vertex
fn vs_clouds(@builtin(vertex_index) i: u32) -> Out {
  let p = fullscreen(i);
  return Out(p, p.xy);
}

// The first two numbers are chance values: two neighbouring layers share a texel, so one read gives smooth noise in
// space. The third is the plan of the clouds: how far a place lies inside one, 0 outside and 1 in the middle of a large
// one. It repeats after `PLAN_SIDE`, farther away than clouds are drawn.
@fragment
fn fs_grain(in: Out) -> @location(0) vec4f {
  let p = vec2u(in.clip.xy);
  let q = (p + vec2u(37u, 17u)) & vec2u(255u);
  let map = (in.clip.xy - 128.0) * PLAN_SIDE / 256.0;
  let a = noise3(vec3f(map.x * 0.42, 3.5, map.y * 0.42)) * 0.62 + noise3(vec3f(map.x * 1.05 + 9.0, 7.5, map.y * 1.05)) * 0.38;
  return vec4f(unit(hash(p.x + hash(p.y))), unit(hash(q.x + hash(q.y))), clamp((a - CLOUD_COVER) / 0.22, 0.0, 1.0), 1.0);
}

fn grain(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let t = f * f * (3.0 - 2.0 * f);
  let uv = (i.xz + t.xz + vec2f(37.0, 17.0) * i.y + 0.5) / 256.0;
  let two = textureSampleLevel(grain_map, repeat_sampler, uv, 0.0).xy;
  return mix(two.x, two.y, t.y);
}

// Round heads with sharp folds between them, like the edge of a cauliflower.
fn heads(p: vec3f) -> f32 { return abs(2.0 * grain(p) - 1.0); }

fn cloud_plan(p: vec2f) -> f32 { return textureSampleLevel(grain_map, repeat_sampler, p / PLAN_SIDE + 0.5, 0.0).z; }

// What a place in a cloud is like.
struct Puff {
  thick: f32,       // 0 to 1
  fold: f32,        // 0 deep in a fold, 1 on top of a head
}

// `fine` is how many layers of small folds to add, 0 to 3.
fn cloud_at(p: vec3f, high: f32, plan: f32, fine: i32) -> Puff {
  let up = (high - CLOUD_FLOOR) / (CLOUD_TOP - CLOUD_FLOOR);
  // Wide clouds grow taller. All stand on nearly the same floor.
  var body = sqrt(plan) * 1.15 - up * 1.25 - 0.12;
  if body < -0.5 { return Puff(0.0, 0.0); }
  let large = heads(p * 2.6);
  var folds = large * 0.50;
  if fine > 0 { folds += heads(p * 6.1 + 5.0) * 0.27; } else { folds += 0.135; }
  if fine > 1 { folds += heads(p * 14.3 + 11.0) * 0.15; } else { folds += 0.075; }
  if fine > 2 { folds += (heads(p * 34.0 + 17.0) * 0.6 + heads(p * 79.0 + 23.0) * 0.4) * 0.13; } else { folds += 0.065; }
  body += (folds - 0.52) * mix(0.75, 1.05, up);
  // Its underside hangs lower under the heads.
  return Puff(clamp(body * 7.0, 0.0, 1.0) * smoothstep(0.0, 0.08, up + (folds - 0.6) * 0.14), clamp(folds * 1.5 - 0.25, 0.0, 1.0));
}

// Cloud drops throw light mostly forwards, and a little back. The narrow part makes the bright rim around a hidden sun.
fn cloud_phase(c: f32, wide: f32) -> f32 {
  let g = 0.80 * wide;
  let b = -0.25 * wide;
  let forward = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
  let back = (1.0 - b * b) / pow(1.0 + b * b - 2.0 * b * c, 1.5);
  let n = 0.93 * wide * wide;
  let narrow = (1.0 - n * n) / pow(1.0 + n * n - 2.0 * n * c, 1.5);
  return 0.07957747 * (forward * 0.48 + back * 0.36 + narrow * 0.16);
}

// Sunlight after a depth of cloud. Light that bounces inside goes deeper and spreads wider: three rounds stand for all.
fn cloud_sun(c: f32, depth: f32) -> f32 {
  return exp(-depth) * cloud_phase(c, 1.0) + 1.1 * exp(-depth * 0.35) * cloud_phase(c, 0.5) + 1.2 * exp(-depth * 0.09) * cloud_phase(c, 0.2);
}

// Way along a direction to a height above the round earth.
fn way_up(up: f32, height: f32) -> f32 {
  let a = GROUND_RADIUS * up;
  // Written so that no large numbers cancel out.
  let b = 2.0 * GROUND_RADIUS * height + height * height;
  return b / (a + sqrt(a * a + b));
}

fn clouds(d: vec3f, steps: i32, shift: f32) -> vec4f {
  if d.y <= 0.0 { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let sun = globals.sun.xyz;
  let c = dot(d, sun);
  let gain = air_gain();
  let above = textureLoad(day_map, vec2i(16, 1), 0).x;
  let roof = textureSampleLevel(day_map, linear_sampler, (vec2f(7.5) + 0.5) / vec2f(24.0, 16.0), 0.0).rgb / max(above, 1e-9);
  let behind = clear_sky(d);
  var color = vec3f(0.0);
  var left = 1.0;

  let near = way_up(d.y, CLOUD_FLOOR);
  let far = min(way_up(d.y, CLOUD_TOP), near + 14.0);
  // Long steps through clear air, short ones in cloud.
  let stride = max((far - near) / f32(steps), 0.16);
  let step = max(stride * 0.25, 0.05);
  let sunny = sun_through(CLOUD_FLOOR + 0.6, sun.y) * SUN_ABOVE * 3.14159265 * gain;
  // Below: the ground in sun and sky, and at night the lamps of the city.
  let floor_light = STREET * 0.8 * (roof + sunny * 0.31830989 * max(sun.y, 0.0)) + CITY_CLOUD * 3.2 * gain;
  if near < 45.0 {
    let wind = vec3f(blown(), 0.0).xzy;
    // Folds smaller than a few dots of the picture would only flicker.
    let fine = select(select(1, 2, near < 16.0), 3, near < 6.0);
    var t = near + shift * step;
    var short = false;
    for (var i = 0; i < steps * 2; i++) {
      if t > far { break; }
      var p = d * t;
      let high = p.y + dot(p.xz, p.xz) / (2.0 * GROUND_RADIUS);
      p += wind;
      let plan = cloud_plan(p.xz);
      if plan <= 0.0 {
        short = false;
        t += stride;
        continue;
      }
      if !short {
        // Over the edge of a cloud: go back and look closer.
        short = true;
        t = max(t - stride, near) + step;
        continue;
      }
      let puff = cloud_at(p, high, plan, fine);
      let thick = puff.thick;
      if thick <= 0.0 {
        t += step;
        continue;
      }
      var depth = 0.0;
      var reach = 0.06;
      for (var k = 0; k < 3; k++) {
        let q = p + sun * reach;
        depth += cloud_at(q, high + sun.y * reach, cloud_plan(q.xz), 1 - k).thick * reach * 1.2;
        reach *= 2.4;
      }
      let up = clamp((high - CLOUD_FLOOR) / (CLOUD_TOP - CLOUD_FLOOR), 0.0, 1.0);
      let from_sky = mix(floor_light * 0.7 + roof * 0.16, roof * 0.95, smoothstep(0.0, 0.75, up));
      let light = sunny * cloud_sun(c, depth * CLOUD_LOSS) + from_sky * mix(0.55, 1.15, puff.fold) * (1.0 - 0.35 * plan * (1.0 - up));
      let kept = exp(-thick * CLOUD_LOSS * step);
      color += left * (1.0 - kept) * light;
      left *= kept;
      if left < 0.02 { break; }
      t += step;
    }
  }
  color = through_air(color, left, near, d.y, behind);
  // Far clouds melt into the pale horizon.
  let fade = smoothstep(0.012, 0.07, d.y);
  color *= fade;
  left = mix(1.0, left, fade);

  let wisp = wisps(d);
  if wisp > 0.0 {
    let veil = 1.0 - exp(-wisp);
    let ice = sun_through(WISP_HEIGHT, sun.y) * SUN_ABOVE * 3.14159265 * gain;
    let light = ice * (0.12 + 0.5 * cloud_phase(c, 1.0)) + roof * 0.45 + CITY_CLOUD * 0.4 * gain;
    let seen = through_air(light * veil, 1.0 - veil, way_up(d.y, WISP_HEIGHT), d.y, behind);
    color += seen * left;
    left *= 1.0 - veil;
  }
  // At night a thin veil that no one notices by day hangs over the city, and catches its light. Low down one looks
  // through more of it.
  let patchy = 0.6 + 0.8 * grain(vec3f(d.xz * way_up(d.y, 4.0) * 0.16, 51.0).xzy);
  color += left * CITY_CLOUD * gain * 0.40 * patchy * (1.0 + 2.0 * exp(-6.0 * d.y));
  return vec4f(color, left);
}

// The air between us and a cloud takes some of its light and adds its own.
fn through_air(color: vec3f, left: f32, far: f32, up: f32, behind: vec3f) -> vec3f {
  let rise = far * up;
  let kept = exp(-far * (AIR_SCATTER * (1.0 - exp(-rise / 8.0)) * 8.0 + HAZE * (1.0 - exp(-rise / HAZE_HEIGHT)) * HAZE_HEIGHT) / max(rise, 1e-3));
  return color * kept + behind * (1.0 - kept) * (1.0 - left);
}

// Ice high up, combed into threads by the wind.
fn wisps(d: vec3f) -> f32 {
  let p = (d.xz * way_up(d.y, WISP_HEIGHT) + blown() * 1.6) * 0.055;
  let turned = vec2f(p.x * 0.82 + p.y * 0.57, p.y * 0.82 - p.x * 0.57);
  let bend = vec2f(grain(vec3f(turned.x * 1.7, 21.0, turned.y * 1.7)), grain(vec3f(turned.x * 1.7, 25.0, turned.y * 1.7))) - 0.5;
  let q = turned + bend * 0.7;
  let where_ = smoothstep(0.50, 0.85, grain(vec3f(q.x * 0.9, 31.0, q.y * 1.3)));
  if where_ <= 0.0 { return 0.0; }
  let threads = grain(vec3f(q.x * 2.2, 35.0, q.y * 11.0)) * 0.5 + grain(vec3f(q.x * 5.0, 38.0, q.y * 27.0)) * 0.3
    + grain(vec3f(q.x * 11.0, 43.0, q.y * 61.0)) * 0.2;
  return where_ * smoothstep(0.25, 0.85, threads) * 0.55 * smoothstep(0.03, 0.2, d.y);
}

// What the camera sees, at less than half size. Places hidden by walls stay empty.
@fragment
fn fs_clouds(in: Out) -> @location(0) vec4f {
  let clear = vec4f(0.0, 0.0, 0.0, 1.0);
  if globals.look.y < 0.5 { return clear; }
  let v = vec3f(in.ndc / globals.lens.xy, -1.0);
  let d = normalize(v * mat3x3f(globals.view[0].xyz, globals.view[1].xyz, globals.view[2].xyz));
  let full = vec2f(textureDimensions(depth_map));
  let middle = vec2f(in.ndc.x * 0.5 + 0.5, 0.5 - in.ndc.y * 0.5) * full;
  // Wide enough for the four reads of `clouds_at`.
  let reach = full / vec2f(768.0, 432.0) * 1.6;
  var nearest = 1.0;
  for (var i = 0; i < 16; i++) {
    let at = middle + vec2f(f32(i % 4) - 1.5, f32(i / 4) - 1.5) * reach;
    nearest = min(nearest, textureLoad(depth_map, vec2i(clamp(at, vec2f(0.0), full - 1.0)), 0));
  }
  if nearest > 0.0 { return clear; }
  // Neighbours start at different depths: a quarter of a step apart.
  let odd = vec2u(in.clip.xy) & vec2u(1u);
  return clouds(d, 24, (f32(((odd.x ^ odd.y) << 1u) | odd.y) + 0.5) * 0.25);
}

// The whole upper half of the sky with its clouds, for mirrors and glass.
@fragment
fn fs_dome(in: Out) -> @location(0) vec4f {
  if globals.look.y < 0.5 { return vec4f(0.0); }
  let d = dome_direction((in.clip.xy - 0.5) / 127.0);
  let cloud = clouds(d, 12, 0.5);
  return vec4f(clear_sky(d) * cloud.a + cloud.rgb, 1.0);
}
