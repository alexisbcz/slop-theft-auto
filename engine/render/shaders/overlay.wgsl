// Text and panels, drawn last and at full output resolution.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) spot: vec2f,
  @location(3) @interpolate(flat) half_size: vec2f,
  @location(4) @interpolate(flat) radius: f32,
  @location(5) @interpolate(flat) code: u32,
}

@vertex
fn vs_overlay(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let g = glyphs[n];
  let corner = quad(i);
  let p = g.pos + corner * g.size;
  var out: Out;
  out.clip = vec4f(p.x / globals.screen.x * 2.0 - 1.0, 1.0 - p.y / globals.screen.y * 2.0, 0.0, 1.0);
  out.uv = letter(max(g.code, 32u), corner);
  out.color = g.color;
  out.spot = (corner - 0.5) * g.size;
  out.half_size = g.size * 0.5;
  out.radius = g.radius;
  out.code = g.code;
  return out;
}

@fragment
fn fs_overlay(in: Out) -> @location(0) vec4f {
  // Everything is worked out for both kinds, because derivatives are not allowed inside a branch.
  let letters = ink(in.uv);
  let halo = smoothstep(0.18, 0.5, textureSampleLevel(font_map, linear_sampler, in.uv, 0.0).r) * 0.45;
  let q = abs(in.spot) - in.half_size + in.radius;
  let away = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - in.radius;
  let soft = fwidth(in.spot.x) * 0.7;
  let panel = 1.0 - smoothstep(-soft, soft, away);
  let solid = in.code == 0u;
  let color = pow(clamp(in.color.rgb, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)) * in.color.a;
  if solid { return vec4f(color * panel, in.color.a * panel); }
  return vec4f(color * letters, max(letters, halo) * in.color.a);
}
