// Models in the passes that need no materials: both sun maps and the depth and direction for ambient occlusion.

@vertex
fn vs_model_shadow(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> @builtin(position) vec4f {
  return globals.sun_view_proj * vec4f(placed(i, n).world, 1.0);
}

@vertex
fn vs_model_far_shadow(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> @builtin(position) vec4f {
  return globals.far_sun_view_proj * vec4f(placed(i, n).world, 1.0);
}

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
}

@vertex
fn vs_model_prepass(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let p = placed(i, n);
  return Out(globals.view_proj * vec4f(p.world, 1.0), (globals.view * vec4f(p.normal, 0.0)).xyz);
}

@fragment
fn fs_model_prepass(in: Out) -> @location(0) vec4f { return vec4f(normalize(in.normal), 1.0); }
