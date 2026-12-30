// Four small pictures from which all daylight follows. Without an open sky they stay black.

@vertex
fn vs_air(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return fullscreen(i); }

// Place of a texel from 0 to 1, with the outermost texels exactly on the ends. Sizes as in graph.json.
fn place(at: vec4f, width: f32, height: f32) -> vec2f { return (at.xy - 0.5) / (vec2f(width, height) - 1.0); }

// Sunlight that gets through the air. Across: height of the sun. Down: height above ground.
@fragment
fn fs_through(@builtin(position) at: vec4f) -> @location(0) vec4f {
  if globals.look.y < 0.5 { return vec4f(0.0); }
  let p = place(at, 256.0, 32.0);
  let height = 100.0 * p.y * p.y;
  let low = horizon_of(height);
  let up = low + (1.0 - low) * p.x * p.x;
  let r = GROUND_RADIUS + height;
  let far = way_out(r, up);
  var lost = vec3f(0.0);
  for (var i = 0; i < 24; i++) {
    let a = f32(i) / 24.0;
    let b = f32(i + 1) / 24.0;
    let t = far * 0.5 * (a * a + b * b);
    let h = sqrt(r * r + t * t + 2.0 * r * t * up) - GROUND_RADIUS;
    lost += air_loss(air_at(max(h, 0.0))) * far * (b * b - a * a);
  }
  return vec4f(exp(-lost), 1.0);
}

// Light that bounced twice, looked at from all sides, and how much of it goes on to bounce again: a sum without end.
@fragment
fn fs_bounce(@builtin(position) at: vec4f) -> @location(0) vec4f {
  if globals.look.y < 0.5 { return vec4f(0.0); }
  let p = place(at, 16.0, 16.0);
  let angle = asin(clamp(globals.sun.y, -1.0, 1.0)) + (p.x * 2.0 - 1.0) * BOUNCE_REACH;
  let sun = vec2f(cos(angle), sin(angle));
  let r = GROUND_RADIUS + max(100.0 * p.y * p.y, 0.01);
  var twice = vec3f(0.0);
  var again = vec3f(0.0);
  for (var k = 0; k < 24; k++) {
    // Directions spread evenly over a sphere.
    let up = 1.0 - (2.0 * f32(k) + 1.0) / 24.0;
    let side = sqrt(1.0 - up * up) * cos(2.3999632 * f32(k));
    let under = r * r * (up * up - 1.0) + GROUND_RADIUS * GROUND_RADIUS;
    let down = up < 0.0 && under >= 0.0;
    let far = select(way_out(r, up), -r * up - sqrt(max(under, 0.0)), down);
    let to_sun = side * sun.x + up * sun.y;
    var left = vec3f(1.0);
    for (var i = 0; i < 12; i++) {
      let a = f32(i) / 12.0;
      let b = f32(i + 1) / 12.0;
      let t = far * 0.5 * (a * a + b * b);
      let here = sqrt(r * r + t * t + 2.0 * r * t * up);
      let height = max(here - GROUND_RADIUS, 0.0);
      let amount = air_at(height);
      let loss = air_loss(amount);
      let scatter = AIR_SCATTER * amount.x + HAZE * HAZE_SCATTERS * amount.y;
      let kept = exp(-loss * far * (b * b - a * a));
      let share = left * (1.0 - kept) / loss * scatter;
      twice += share * sun_through(height, (r * sun.y + t * to_sun) / here) * 0.07957747;
      again += share;
      left *= kept;
    }
    if down {
      let high = (r * sun.y + far * to_sun) / GROUND_RADIUS;
      twice += left * sun_through(0.0, high) * max(high, 0.0) * 0.15 * 0.31830989;
    }
  }
  return vec4f(log2(twice / 24.0 / (1.0 - again / 24.0) + 1e-14), 1.0);
}

// The clear sky. Across: turn away from the sun. Down: from the horizon to straight up.
@fragment
fn fs_sky(@builtin(position) at: vec4f) -> @location(0) vec4f {
  if globals.look.y < 0.5 { return vec4f(0.0); }
  let p = place(at, 192.0, 108.0);
  let turn = p.x * p.x * 3.14159265;
  let up = sin(p.y * p.y * 1.5707963);
  let flat_part = sqrt(max(1.0 - up * up, 0.0));
  let sun = globals.sun.xyz;
  let to_sun = clamp(flat_part * cos(turn) * sqrt(max(1.0 - sun.y * sun.y, 0.0)) + up * sun.y, -1.0, 1.0);
  let r = GROUND_RADIUS + 0.2;
  let far = way_out(r, up);
  let by_air = 0.05968310 * (1.0 + to_sun * to_sun);
  let by_haze = haze_phase(to_sun, HAZE_FORWARD);
  var left = vec3f(1.0);
  var light = vec3f(0.0);
  for (var i = 0; i < 24; i++) {
    let a = f32(i) / 24.0;
    let b = f32(i + 1) / 24.0;
    let t = far * 0.5 * (a * a + b * b);
    let here = sqrt(r * r + t * t + 2.0 * r * t * up);
    let height = max(here - GROUND_RADIUS, 0.0);
    let high = (r * sun.y + t * to_sun) / here;
    let amount = air_at(height);
    let loss = air_loss(amount);
    let kept = exp(-loss * far * (b * b - a * a));
    let air = AIR_SCATTER * amount.x;
    let haze = HAZE * HAZE_SCATTERS * amount.y;
    let source = (air * by_air + haze * by_haze) * sun_through(height, high) + (air + haze) * bounced(height, high);
    light += left * (1.0 - kept) / loss * source;
    left *= kept;
  }
  let lamps_glow = CITY_GLOW * (1.0 + 6.0 * exp(-5.0 * up));
  return vec4f((light * SUN_ABOVE * 3.14159265 + lamps_glow) * air_gain(), 1.0);
}

// The sky added up. The left 16 by 16 texels: light on a surface, for every way it can face. Column 16: the single
// colours that `day` in sky.wgsl reads.
@fragment
fn fs_day(@builtin(position) at: vec4f) -> @location(0) vec4f {
  if globals.look.y < 0.5 { return vec4f(0.0); }
  let spot = vec2i(at.xy);
  if spot.x > 16 { return vec4f(0.0); }
  if spot.x == 16 && spot.y == 0 {
    let color = sun_through(0.1, max(globals.sun.y, 0.0)) * SUN_ABOVE;
    return vec4f(color / max(dot(color, vec3f(0.2126, 0.7152, 0.0722)), 1e-6), 1.0);
  }
  let normal = facing_direction((vec2f(spot) / 15.0) * 2.0 - 1.0);
  let sun_turn = atan2(globals.sun.z, globals.sun.x);
  var on_flat = vec3f(0.0);
  var on_this = vec3f(0.0);
  var low = vec3f(0.0);
  var deep = vec3f(0.0);
  var high = vec3f(0.0);
  for (var i = 0; i < 10; i++) {
    let up = (f32(i) + 0.5) / 10.0;
    let w = pow(up, 0.45);
    for (var k = 0; k < 18; k++) {
      // Closer together near the sun, where the sky changes most.
      let q = (f32(k) + 0.5) / 9.0 - 1.0;
      let turn = sun_turn + q * abs(q) * 3.14159265;
      let d = vec3f(cos(turn) * sqrt(1.0 - up * up), up, sin(turn) * sqrt(1.0 - up * up));
      let light = clear_sky(d) * abs(q) * 2.0 / 180.0;
      on_flat += light * 2.0 * up;
      on_this += light * 2.0 * max(dot(d, normal), 0.0);
      low += light * (1.0 - w);
      deep += light * w;
      if up > 0.5 { high += light * 2.0; }
    }
  }
  // docs/lighting.md: a sky strength of 0.45 is 20 000 lux on open ground, and 52 500 lux make a white wall send back 1.
  let scale = 0.847 / max(dot(on_flat, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  if spot.x < 16 {
    // Street and walls opposite fill the lower half.
    let below = STREET * on_flat * 0.9 * (0.5 - 0.5 * normal.y);
    return vec4f((on_this + below) * scale, 1.0);
  }
  if spot.y == 1 { return vec4f(scale, 0.0, 0.0, 1.0); }
  if spot.y == 4 { return vec4f(cloud_shade(globals.eye.xyz), 0.0, 0.0, 1.0); }
  // tools/light knows two skies, 1 - w and w. These are the amounts of each that come closest to the real one. The
  // second never falls far below the real sky high up, or a low sun would turn its colour. The first then makes the
  // light on open ground exact.
  let b = max((deep * 0.147005 - low * 0.163339) / 0.050692, high * 0.8);
  let a = max((on_flat - b * 0.816327) / 0.183673, vec3f(0.0));
  if spot.y == 2 { return vec4f(a * scale, 1.0); }
  if spot.y == 3 { return vec4f(b * scale, 1.0); }
  return vec4f(0.0);
}
