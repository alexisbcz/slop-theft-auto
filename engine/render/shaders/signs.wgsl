// Characters painted in the world.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) far: f32,
}

@vertex
fn vs_sign(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = signs[n];
  let corner = quad(i);
  let world = s.origin + s.right.xyz * corner.x + s.down.xyz * corner.y;
  return Out(globals.view_proj * vec4f(world, 1.0), letter(s.code, corner), s.color, distance(world, globals.eye.xyz));
}

@fragment
fn fs_sign(in: Out) -> @location(0) vec4f {
  let a = ink(in.uv) * in.color.a * exp(-in.far * globals.air.w);
  // Under the open sky the picture is still linear, and painted signs shine as unlit shapes do.
  if globals.look.y > 0.5 { return vec4f(max(in.color.rgb, vec3f(0.0)) * 1.6 * a, a); }
  return vec4f(pow(clamp(in.color.rgb, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)) * a, a);
}
