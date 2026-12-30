// Mannequins: smooth plastic, a little glossier than the blocks around them.

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
}

@vertex
fn vs_person(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

// In a place whose light was worked out beforehand, people stand in the same light as the walls.
fn among_models(in: Out, eye: vec3f, contact: f32) -> vec3f {
  let n = normalize(in.normal);
  let v = normalize(eye - in.world);
  let around = setting(in.world, n, n, 1.0);
  let base = in.color * 0.85;
  let rough = 0.42;
  let f0 = vec3f(0.04);
  var light = base * around.sky * cornered(contact, base);
  if dot(n, globals.sun.xyz) > 0.0 && globals.sun.w > 0.0 {
    light += (base * dot(n, globals.sun.xyz) + highlight(n, v, globals.sun.xyz, rough, f0)) * sun_light() * sun_reaching(in.world, n);
  }
  light += reflected(around, in.world, reflect(-v, n), rough, contact) * mirrored(f0, rough, max(dot(n, v), 0.0)) * contact;
  for (var i = 0u; i < u32(globals.look.w); i++) {
    let lamp = lamps[i];
    let to = lamp.position - in.world;
    let far2 = dot(to, to);
    if far2 > lamp.reach * lamp.reach || dot(to, n) <= 0.0 { continue; }
    let l = to / sqrt(far2);
    let q = far2 / (lamp.reach * lamp.reach);
    let fade = 1.0 - q * q;
    light += (base * dot(n, l) + highlight(n, v, l, rough, f0)) * lamp.color * fade * fade / max(far2, 0.01) * lamp_reaches(lamp, in.world, n) * lamp_shape(lamp, -l);
  }
  return light * exposure();
}

// The same person in the image of each mirror, still in linear light.
@vertex
fn vs_person_in_first(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.mirrors[0].view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

@vertex
fn vs_person_in_second(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let s = skinned(i, n);
  return Out(globals.mirrors[1].view_proj * vec4f(s.world, 1.0), s.world, s.normal, s.color);
}

fn person_in_mirror(in: Out, which: u32) -> vec4f {
  let color = among_models(in, mirrored_eye(which), 1.0);
  if behind_mirror(in.world, which) { discard; }
  return vec4f(squeezed(color), 1.0);
}

@fragment
fn fs_person_in_first(in: Out) -> @location(0) vec4f { return person_in_mirror(in, 0u); }

@fragment
fn fs_person_in_second(in: Out) -> @location(0) vec4f { return person_in_mirror(in, 1u); }

@fragment
fn fs_person(in: Out) -> @location(0) vec4f {
  if globals.mode.x > 0.5 { return display(among_models(in, globals.eye.xyz, textureLoad(ao_map, vec2i(in.clip.xy), 0).r), in.clip.xy); }
  let n = normalize(in.normal);
  return display(lit(in.color, 0.35, 36.0, in.world, n, in.clip.xy) + lamplight(in.color, in.world, n), in.clip.xy);
}
