// Views for developers, in place of the finished picture. See engine/stage/tools.blood.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  // The first corner of a triangle decides, so that neighbours get different colours.
  @location(2) @interpolate(flat, first) corner: u32,
}

@vertex
fn vs_tools_model(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let p = placed(i, n);
  return Out(globals.view_proj * vec4f(p.world, 1.0), p.world, p.normal, i + n * 7919u);
}

@vertex
fn vs_tools_shape(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = shapes[n];
  let v = vertices[i];
  let local = v.normal.xyz * s.center_radius.w + v.corner.xyz * s.half_size.xyz;
  let world = s.center_radius.xyz + rotate(s.rotation, local);
  return Out(globals.view_proj * vec4f(world, 1.0), world, rotate(s.rotation, v.normal.xyz), i + n * 7919u);
}

@vertex
fn vs_tools_person(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.view_proj * vec4f(s.world, 1.0), s.world, s.normal, i + n * 7919u);
}

// Added up over everything behind a point: dark red for one surface, white for very many.
@fragment
fn fs_overdraw(in: Out) -> @location(0) vec4f { return vec4f(0.11, 0.045, 0.02, 0.0); }

@fragment
fn fs_overdraw_glass(in: Out) -> @location(0) vec4f { return vec4f(0.0, 0.07, 0.2, 0.0); }

@fragment
fn fs_triangles(in: Out) -> @location(0) vec4f {
  var h = in.corner * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  h = (h >> 22u) ^ h;
  let color = vec3f(f32(h & 255u), f32((h >> 8u) & 255u), f32((h >> 16u) & 255u)) / 255.0;
  let shade = 0.65 + 0.35 * abs(dot(normalize(in.normal), normalize(globals.eye.xyz - in.world)));
  return vec4f((0.25 + 0.75 * color) * shade, 1.0);
}

@fragment
fn fs_lamps(in: Out) -> @location(0) vec4f {
  var count = 0.0;
  for (var i = 0u; i < u32(globals.look.w); i++) {
    let to = lamps[i].position - in.world;
    if dot(to, to) < lamps[i].reach * lamps[i].reach { count += 1.0; }
  }
  let shade = 0.6 + 0.4 * abs(dot(normalize(in.normal), normalize(globals.eye.xyz - in.world)));
  var color = vec3f(0.12);
  if count > 0.0 { color = mix(vec3f(0.1, 0.25, 0.9), vec3f(0.1, 0.8, 0.3), clamp((count - 1.0) / 3.0, 0.0, 1.0)); }
  color = mix(color, vec3f(1.0, 0.85, 0.1), clamp((count - 4.0) / 4.0, 0.0, 1.0));
  color = mix(color, vec3f(1.0, 0.12, 0.08), clamp((count - 8.0) / 8.0, 0.0, 1.0));
  return vec4f(color * shade, 1.0);
}
