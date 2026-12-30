// Depth and view-space normal at each pixel centre, for ambient occlusion.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
}

@vertex
fn vs_prepass(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = shapes[n];
  let v = vertices[i];
  let local = v.normal.xyz * s.center_radius.w + v.corner.xyz * s.half_size.xyz;
  let world = s.center_radius.xyz + rotate(s.rotation, local);
  var out: Out;
  out.clip = globals.view_proj * vec4f(world, 1.0);
  if (s.flags & UNLIT) != 0u { out.clip = vec4f(0.0, 0.0, -1.0, 1.0); }
  out.normal = (globals.view * vec4f(rotate(s.rotation, v.normal.xyz), 0.0)).xyz;
  return out;
}

@vertex
fn vs_prepass_person(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  var out: Out;
  out.clip = globals.view_proj * vec4f(s.world, 1.0);
  out.normal = (globals.view * vec4f(s.normal, 0.0)).xyz;
  return out;
}

@vertex
fn vs_prepass_look(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let c = dressed(i, n);
  return Out(globals.view_proj * vec4f(c.world, 1.0), (globals.view * vec4f(c.normal, 0.0)).xyz);
}

@fragment
fn fs_prepass(in: Out) -> @location(0) vec4f {
  return vec4f(normalize(in.normal), 1.0);
}
