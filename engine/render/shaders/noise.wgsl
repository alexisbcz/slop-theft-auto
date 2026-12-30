// Noise from whole numbers, so that every GPU gives the same value.

fn hash(x: u32) -> u32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}

fn unit(h: u32) -> f32 { return f32(h >> 8u) / 16777216.0; }

fn hash3(p: vec3i) -> f32 {
  let q = bitcast<vec3u>(p);
  return unit(hash(q.x + hash(q.y + hash(q.z))));
}

// Smooth values in 0..1, one bump per unit.
fn noise3(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let t = f * f * (3.0 - 2.0 * f);
  let a = mix(hash3(i), hash3(i + vec3i(1, 0, 0)), t.x);
  let b = mix(hash3(i + vec3i(0, 1, 0)), hash3(i + vec3i(1, 1, 0)), t.x);
  let c = mix(hash3(i + vec3i(0, 0, 1)), hash3(i + vec3i(1, 0, 1)), t.x);
  let d = mix(hash3(i + vec3i(0, 1, 1)), hash3(i + vec3i(1, 1, 1)), t.x);
  return mix(mix(a, b, t.y), mix(c, d, t.y), t.z);
}

fn cloudy(p: vec3f) -> f32 {
  return noise3(p) * 0.5 + noise3(p * 2.03 + 7.1) * 0.27 + noise3(p * 4.1 + 3.7) * 0.15 + noise3(p * 8.3) * 0.08;
}
