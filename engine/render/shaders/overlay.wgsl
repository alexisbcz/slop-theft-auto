// Text, panels, lines and triangles, drawn last and at full output resolution. `engine/stage/ink.blood` describes them.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) spot: vec2f,          // where on the screen
  @location(2) @interpolate(flat) copy: u32,
}

const PANEL: u32 = 0u;
const LINE: u32 = 1u;
const TRIANGLE: u32 = 2u;

@vertex
fn vs_overlay(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let g = glyphs[n];
  let kind = g.code & 1023u;
  let corner = quad(i);
  // Room for soft edges.
  let unit = globals.screen.y * globals.viewport.w * 1.5;
  var p = g.pos + corner * g.size;
  if kind == PANEL {
    // Plain panels end exactly where they say.
    let more = select(0.0, unit + g.spare.x, g.spare.x > 0.0 || g.spare.y > 0.0);
    p += (corner * 2.0 - 1.0) * more;
  } else if kind == LINE {
    let along = g.size - g.pos;
    let long = length(along);
    let way = select(vec2f(1.0, 0.0), along / long, long > 1e-4);
    let wide = g.radius + unit;
    p = mix(g.pos, g.size, corner.x) + way * (corner.x * 2.0 - 1.0) * wide + vec2f(-way.y, way.x) * (corner.y * 2.0 - 1.0) * wide;
  } else if kind == TRIANGLE {
    p = select(select(g.spare, g.size, i == 1u), g.pos, i == 0u || i > 2u);
  } else if g.radius != 0.0 {
    // Letters turn around the middle of their cell.
    let half_size = g.size * 0.5;
    let q = (corner - 0.5) * g.size;
    let c = cos(g.radius);
    let s = sin(g.radius);
    p = g.pos + half_size + vec2f(c * q.x - s * q.y, s * q.x + c * q.y);
  }
  var out: Out;
  out.clip = vec4f(p.x / globals.screen.x * 2.0 - 1.0, 1.0 - p.y / globals.screen.y * 2.0, 0.0, 1.0);
  out.uv = letter(max(kind, 32u), corner);
  out.spot = p;
  out.copy = n;
  return out;
}

// Distance to the edge of a rectangle with rounded corners, negative inside.
fn from_panel(p: vec2f, g: Glyph) -> f32 {
  let half_size = g.size * 0.5;
  let q = abs(p - g.pos - half_size) - half_size + g.radius;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - g.radius;
}

@fragment
fn fs_overlay(in: Out) -> @location(0) vec4f {
  // Derivatives are not allowed inside a branch, so these two come first.
  let soft = fwidth(in.spot.x) * 0.7;
  let letters = ink(in.uv);
  let g = glyphs[in.copy];
  let kind = g.code & 1023u;
  let holder = g.code >> 10u;
  let color = pow(clamp(g.color.rgb, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  var shown = 1.0;
  if holder != 0u { shown = 1.0 - smoothstep(-soft, soft, from_panel(in.spot, glyphs[holder - 1u])); }
  if kind >= 32u {
    let d = textureSampleLevel(font_map, linear_sampler, in.uv, 0.0).r;
    let halo = smoothstep(0.18, 0.5, d);
    // Without a halo of its own a letter gets a faint dark one.
    if g.spare.x == 0.0 { return vec4f(color * letters, max(letters, halo * 0.45)) * g.color.a * shown; }
    let around = max(halo * abs(g.spare.x), letters);
    let light = select(vec3f(0.06, 0.07, 0.09), vec3f(1.0), g.spare.x > 0.0);
    return vec4f(mix(light * around, color, letters), around) * g.color.a * shown;
  }
  var cover = 1.0;
  if kind == PANEL {
    let away = from_panel(in.spot, g);
    let edge = max(soft, g.spare.x);
    cover = 1.0 - smoothstep(-edge, edge, away);
    // Only the rim.
    if g.spare.y > 0.0 { cover *= smoothstep(-soft, soft, away + g.spare.y); }
  } else if kind == LINE {
    let along = g.size - g.pos;
    let long2 = max(dot(along, along), 1e-8);
    let t = clamp(dot(in.spot - g.pos, along) / long2, 0.0, 1.0);
    cover = 1.0 - smoothstep(-soft, soft, distance(in.spot, g.pos + along * t) - g.radius);
  }
  return vec4f(color, 1.0) * cover * g.color.a * shown;
}
