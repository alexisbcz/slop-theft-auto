// Depth of every shape as seen from the sun.

@vertex
fn vs_shadow(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> @builtin(position) vec4f {
  let s = shapes[n];
  let v = vertices[i];
  let local = v.normal.xyz * s.center_radius.w + v.corner.xyz * s.half_size.xyz;
  let world = s.center_radius.xyz + rotate(s.rotation, local);
  if (s.flags & NO_SHADOW) != 0u { return vec4f(0.0, 0.0, -1.0, 1.0); }
  return globals.sun_view_proj * vec4f(world, 1.0);
}

@vertex
fn vs_shadow_person(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> @builtin(position) vec4f {
  return globals.sun_view_proj * vec4f(skinned(i, n).world, 1.0);
}

@vertex
fn vs_shadow_look(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> @builtin(position) vec4f {
  return globals.sun_view_proj * vec4f(dressed(i, n).world, 1.0);
}

struct Cut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) paint: u32,
}

@vertex
fn vs_shadow_look_cut(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Cut {
  let c = dressed(i, n);
  return Cut(globals.sun_view_proj * vec4f(c.world, 1.0), c.uv, c.paint);
}

@fragment
fn fs_shadow_look_cut(in: Cut) {
  // The map is coarse, so a small mip will do.
  if textureSampleLevel(look_color, repeat_sampler, in.uv, i32(in.paint & 255u), 2.0).a < 0.5 { discard; }
}
