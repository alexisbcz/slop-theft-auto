// Shapes and background in the lit image.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) shape: u32,
}

@vertex
fn vs_scene(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = shapes[n];
  let v = vertices[i];
  let local = v.normal.xyz * s.center_radius.w + v.corner.xyz * s.half_size.xyz;
  var out: Out;
  out.world = s.center_radius.xyz + rotate(s.rotation, local);
  out.normal = rotate(s.rotation, v.normal.xyz);
  out.clip = globals.view_proj * vec4f(out.world, 1.0);
  out.shape = n;
  return out;
}

// Coverage of lines `width` metres wide every `gap` metres, fading out before it can shimmer.
fn lines(p: vec2f, gap: f32, width: f32, pixel: vec2f) -> f32 {
  let dist = abs(fract(p / gap - 0.5) - 0.5) * gap;
  let drawn = max(vec2f(width), pixel);
  let edge = smoothstep(drawn * 0.5 + pixel, max(drawn * 0.5 - pixel, vec2f(0.0)), dist) * (width / drawn);
  return max(edge.x, edge.y) * clamp(1.0 - max(pixel.x, pixel.y) / gap * 2.0, 0.0, 1.0);
}

// A plus sign, with arms `arm` metres long, every `gap` metres.
fn crosses(p: vec2f, gap: f32, arm: f32, width: f32, pixel: vec2f) -> f32 {
  let d = abs(fract(p / gap - 0.5) - 0.5) * gap;
  let soft = max(pixel.x, pixel.y);
  let a = smoothstep(width * 0.5 + soft, width * 0.5 - soft, d.x) * smoothstep(arm + soft, arm - soft, d.y);
  let b = smoothstep(width * 0.5 + soft, width * 0.5 - soft, d.y) * smoothstep(arm + soft, arm - soft, d.x);
  return max(a, b) * clamp(1.0 - soft / gap * 4.0, 0.0, 1.0);
}

@fragment
fn fs_scene(in: Out) -> @location(0) vec4f {
  let s = shapes[in.shape];
  let pixel = fwidth(in.world.xz);
  if (s.flags & UNLIT) != 0u { return display(s.color * 1.6, in.clip.xy); }

  let normal = normalize(in.normal);
  var base = s.color;
  if (s.flags & GRID) != 0u && normal.y > 0.5 {
    base = mix(base, base * 2.1, lines(in.world.xz, 1.0, 0.018, pixel) * 0.55);
    base = mix(base, vec3f(0.24), crosses(in.world.xz, 5.0, 0.42, 0.075, pixel) * 0.8);
  }

  return display(lit(base, 0.18, 48.0, in.world, normal, in.clip.xy) + lamplight(base, in.world, normal), in.clip.xy);
}

struct Sky {
  @builtin(position) clip: vec4f,
  @location(0) ndc: vec2f,
}

@vertex
fn vs_backdrop(@builtin(vertex_index) i: u32) -> Sky {
  let p = fullscreen(i);
  return Sky(p, p.xy);
}

@fragment
fn fs_backdrop(in: Sky) -> @location(0) vec4f {
  let v = vec3f(in.ndc / globals.lens.xy, -1.0);
  // The view matrix only turns directions, so its transpose turns them back.
  let world = normalize(v * mat3x3f(globals.view[0].xyz, globals.view[1].xyz, globals.view[2].xyz));
  if globals.look.y < 0.5 { return display(background(world) * exposure(), in.clip.xy); }
  return display(open_view(world, in.clip.xy * globals.viewport.zw) * exposure(), in.clip.xy);
}
