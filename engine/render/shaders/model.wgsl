// Detailed models: real materials in sun, sky and lamp light.

struct Out {
  @builtin(position) @invariant clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) open: f32,
  @location(4) @interpolate(flat) paint: u32,
  @location(5) @interpolate(flat) piece: u32,
  @location(6) @interpolate(flat) copy: u32,
  @location(7) @interpolate(flat) shade: vec3f,
}

fn corner(i: u32, n: u32, matrix: mat4x4f) -> Out {
  let p = placed(i, n);
  let v = model[i];
  let open = f32((v.paint >> 8u) & 255u) / 255.0;
  // A corner may bring its own colour, see `shade` in `engine/stage/model.blood`.
  let own = v.paint >> 16u;
  let steps = vec3f(f32(own & 31u) / 31.0, f32((own >> 5u) & 63u) / 63.0, f32(own >> 11u) / 31.0);
  let shade = select(steps * steps, vec3f(1.0), own == 0u);
  return Out(matrix * vec4f(p.world, 1.0), p.world, p.normal, v.uv, open, v.paint & 255u, v.piece, n, shade);
}

@vertex
fn vs_model(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return corner(i, n, globals.view_proj); }

// The two mirrors that show true reflections each have a pass of their own.
@vertex
fn vs_model_in_first(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return corner(i, n, globals.mirrors[0].view_proj); }

@vertex
fn vs_model_in_second(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out { return corner(i, n, globals.mirrors[1].view_proj); }

fn surface(in: Out, dx: vec3f, dy: vec3f, du: vec2f, dv: vec2f) -> Surface {
  let m = material(in.paint);
  let copy = placements[in.copy];
  let luck = hash(in.piece * 7919u + copy.seed * 104729u + 17u);
  let flat_normal = normalize(in.normal);
  var normal = flat_normal;
  var s = Surface(m.color * copy.tint * in.shade, normal, m.rough.x, m.metal, 0.0, m.coat, m.sheen, normal);
  var uv = in.uv;
  var ux = du;
  var uy = dv;
  // The kit draws grain along u; these two pictures have it along v.
  if in.paint == OAK || in.paint == WALNUT {
    uv = uv.yx;
    ux = ux.yx;
    uy = uy.yx;
  }
  if m.tile > 0.0 {
    // Each piece is cut from another part of the texture. Rugs and damask (24 to 31) have a design that must stay put.
    let at = uv / m.tile + select(vec2f(unit(luck), unit(hash(luck + 1u))), vec2f(0.0), in.paint >= 24u && in.paint < 32u);
    let layer = i32(select(in.paint, STONE, in.paint == WORN_STONE));
    let c = sampled(surface_color, at, ux / m.tile, uy / m.tile, layer);
    let d = sampled(surface_detail, at, ux / m.tile, uy / m.tile, layer);
    s.color = min(s.color * c.rgb, vec3f(1.0));
    s.rough = mix(m.rough.x, m.rough.y, saturate((c.a - m.given.x) / (m.given.y - m.given.x)));
    s.hollow = 1.0 - d.b;
    // Directions along the texture, from how position and uv change across the pixel.
    let across = cross(dy, normal) * ux.x + cross(normal, dx) * uy.x;
    let along = cross(dy, normal) * ux.y + cross(normal, dx) * uy.y;
    let size = max(dot(across, across), dot(along, along));
    if size > 0.0 {
      let bump = (d.rg * 2.0 - 1.0) * m.bump;
      normal = normalize(normal + (across * bump.x + along * bump.y) / sqrt(size));
    }
  }
  let tone = unit(hash(luck + 2u)) - 0.5;
  s.color *= 1.0 + tone * m.variety;
  if in.paint <= WORN_STONE {
    // Beds of the quarry differ: some blocks are yellower, some greyer. Whole stretches of wall differ a little too.
    let warm = unit(hash(luck + 3u)) - 0.5;
    s.color *= vec3f(1.0 + warm * 0.05, 1.0, 1.0 - warm * 0.12) * (0.94 + 0.12 * cloudy(in.world * 0.23));
    if in.paint == WORN_STONE { s.color *= mix(vec3f(1.0), vec3f(0.62, 0.61, 0.60), smoothstep(0.42, 0.68, cloudy(in.world * 1.7 + 5.0))); }
  }
  if in.paint == OAK {
    // Every strip lies a little differently, so each one mirrors its own piece of the room.
    let lean = vec3f(unit(hash(luck + 3u)), unit(hash(luck + 4u)), unit(hash(luck + 5u))) - 0.5;
    s.coat_normal = normalize(flat_normal + lean * 0.014 + (normal - flat_normal) * 0.10);
    normal = normalize(normal + lean * 0.02);
    s.coat += (unit(hash(luck + 6u)) - 0.5) * 0.10 + (cloudy(in.world * 1.3) - 0.45) * 0.20;
  }
  s.normal = normal;
  return s;
}

// Soot stays where rain cannot wash it off, and runs down in thin streaks from edges. `rain` is how much falls here.
fn weathered(s: Surface, amount: f32, rain: f32, contact: f32, world: vec3f, facing_up: f32) -> Surface {
  var out = s;
  // Undersides and deep corners stay dry even where nobody worked out the rain.
  let dry = 1.0 - smoothstep(0.12, 0.5, rain) * smoothstep(-0.7, -0.1, facing_up) * smoothstep(0.35, 0.9, contact);
  let patchy = cloudy(world * 0.9);
  let along = world.x * 0.8 + world.z * 0.83;
  let streak = smoothstep(0.55, 0.8, noise3(vec3f(along * 22.0, world.y * 0.9, 3.0))) * smoothstep(0.35, 0.65, noise3(vec3f(along * 3.0, world.y * 0.5, 8.0)));
  let soot = saturate(dry * (0.30 + 0.55 * patchy) + s.hollow * 0.25 + streak * 0.22 * (1.0 - abs(facing_up)));
  // Washed stone is paler and less yellow.
  let washed = mix(s.color, vec3f(brightness(s.color)), 0.15) * 1.10;
  out.color = mix(mix(s.color, washed, (1.0 - dry) * amount), vec3f(0.10, 0.09, 0.075), soot * amount * 0.66);
  out.rough = mix(s.rough, 0.95, soot * amount);
  return out;
}

fn shaded(in: Out, eye: vec3f, contact: f32, front: bool) -> vec3f {
  let dx = dpdx(in.world);
  let dy = dpdy(in.world);
  let du = dpdx(in.uv);
  let dv = dpdy(in.uv);
  let turn = dpdx(in.normal);
  let tilt = dpdy(in.normal);
  var s = surface(in, dx, dy, du, dv);
  // A lamp that is off is still white glass.
  let power = placements[in.copy].tint;
  // A glow without a tint is a bulb of 3000 K, the colour of the light it gives. A tint says exactly what comes out, for
  // milky globes and windows. `open` is the share of it that a place gives, for walls that a lamp lights unevenly.
  let bulb = select(s.color * 3.0, vec3f(16.4, 7.9, 2.5), all(power.rgb > vec3f(0.99))) * in.open;
  let glowing = select(vec3f(0.0), bulb, in.paint == GLOW);
  if in.paint == GLOW { s.color = vec3f(0.6); }
  if in.paint >= 32u { s = street_surface(in, s, dx, dy); }
  if in.paint == GILDING {
    // Gold leaf over red clay: it rubs off where the carving stands proud, and dulls in patches.
    let bend = max(dot(turn, dx) / max(dot(dx, dx), 1e-9), dot(tilt, dy) / max(dot(dy, dy), 1e-9));
    let patchy = cloudy(in.world * 23.0);
    let bare = smoothstep(90.0, 420.0, bend) * smoothstep(0.50, 0.66, patchy) * 0.8;
    s.color = mix(s.color * vec3f(1.0, 0.93, 0.80) * (0.72 + 0.5 * cloudy(in.world * 6.0)), vec3f(0.26, 0.075, 0.035), bare);
    s.metal = 1.0 - bare;
    s.rough = mix(s.rough + 0.12 * patchy, 0.55, bare);
  }
  let flat_normal = normalize(in.normal);
  let to_eye = eye - in.world;
  let distance = length(to_eye);
  let v = to_eye / distance;
  let around = setting(in.world, flat_normal, s.normal, mix(1.0, select(in.open, 1.0, in.paint >= 32u), 1.0 - 0.6 * globals.mode.x));
  let m = material(in.paint);
  if m.weather > 0.0 { s = weathered(s, m.weather, around.near.rain, contact, in.world, flat_normal.y); }

  // Where the direction changes inside one pixel, a sharp highlight would flicker: blur it instead.
  let curved = min(2.0 * (dot(turn, turn) + dot(tilt, tilt)), 0.18);
  let rough = clamp(sqrt(s.rough * s.rough + curved), 0.05, 1.0);
  let coat = clamp(sqrt(s.coat * s.coat + curved), 0.05, 1.0);
  let f0 = mix(vec3f(0.04), s.color, s.metal);
  let nv = max(dot(s.normal, v), 0.0);
  let coated = s.coat > 0.0;
  let coat_share = select(0.0, mirrored(vec3f(0.04), coat, max(dot(s.coat_normal, v), 0.0)).x, coated);
  // What the clear layer sends back never reaches the wood.
  let matt = s.color * (1.0 - s.metal) * (1.0 - coat_share);
  let open = contact * (1.0 - s.hollow * 0.6);

  var light = matt * around.sky * cornered(open, matt);
  let facing = dot(flat_normal, globals.sun.xyz);
  if facing > 0.0 && globals.sun.w > 0.0 {
    let sun = sun_reaching(in.world, flat_normal) * cloud_shade(in.world) * sun_light();
    var shine = highlight(s.normal, v, globals.sun.xyz, rough, f0, SUN_LIMIT);
    if coated { shine = highlight(s.coat_normal, v, globals.sun.xyz, coat, vec3f(0.04), SUN_LIMIT); }
    light += (matt * max(dot(s.normal, globals.sun.xyz), 0.0) + shine) * sun;
  }
  let thin = in.paint == CLOTH;
  if thin && facing < 0.0 && globals.sun.w > 0.0 {
    // Sun on the other side of a curtain shines through it.
    light += matt * s.color * -facing * 0.45 * sun_reaching(in.world, -flat_normal) * cloud_shade(in.world) * sun_light();
  }
  // Leaves let light through: the sun and sky on their other side.
  if in.paint == LEAF { light += leaf_through(in, s, max(-facing, 0.0) * sun_reaching(in.world, -flat_normal) * cloud_shade(in.world) * sun_light() + sky_around(-s.normal) * open * 0.7); }
  let bounce = reflect(-v, s.normal);
  let hidden = saturate(pow(nv + contact, exp2(-16.0 * rough - 1.0)) - 1.0 + contact);
  if coated {
    light += reflected(around, in.world, reflect(-v, s.coat_normal), coat, contact) * coat_share * hidden;
  } else {
    light += reflected(around, in.world, bounce, rough, open) * mirrored(f0, rough, nv) * hidden;
  }
  if s.sheen > 0.0 { light += around.sky * s.sheen * pow(1.0 - nv, 3.0) * 4.0 * mix(vec3f(1.0), s.color, 0.5) * open; }

  let square = lamp_square(in.world);
  for (var word = 0u; word < lamp_words(); word++) {
  for (var near = lamps_near(square, word); near != 0u; near &= near - 1u) {
    let lamp = lamps[word * 32u + firstTrailingBit(near)];
    let to = lamp.position - in.world;
    let far2 = dot(to, to);
    if far2 > lamp.reach * lamp.reach { continue; }
    let l = to / sqrt(far2);
    if dot(l, flat_normal) <= 0.0 {
      // A lampshade glows from within.
      if thin && far2 < 0.09 { light += matt * vec3f(1.0, 0.80, 0.55) * -dot(l, flat_normal) * 0.4 * lamp.color / max(far2, 0.01); }
      continue;
    }
    let q = far2 / (lamp.reach * lamp.reach);
    let fade = 1.0 - q * q;
    let strength = lamp.color * fade * fade / max(far2, 0.01) * lamp_reaches(lamp, in.world, flat_normal) * lamp_shape(lamp, -l);
    // A ball that glows gives a wider and weaker highlight than a point.
    let top = select(rough, coat, coated);
    let wide = clamp(top + lamp.size / sqrt(far2) * 0.5, 0.0, 1.0);
    let shine = highlight(select(s.normal, s.coat_normal, coated), v, l, wide, select(f0, vec3f(0.04), coated), lamp_limit(lamp, far2)) * pow(top / wide, 4.0);
    light += (matt * max(dot(s.normal, l), 0.0) + shine) * strength;
    if in.paint == FILM { light += film_return(s, l, v) * strength; }
  }
  }
  return hazed(light + glowing, -v, distance, daylit(around.near, flat_normal)) * exposure();
}

// Every view first writes only its depth. The costly part below then runs once for each pixel, not once for each of the
// surfaces that lie behind it.
@fragment
fn fs_depth(in: Out) -> @location(0) vec4f { return vec4f(0.0); }

@fragment
fn fs_depth_in_first(in: Out) -> @location(0) vec4f {
  if behind_mirror(in.world, 0u) { discard; }
  return vec4f(0.0);
}

@fragment
fn fs_depth_in_second(in: Out) -> @location(0) vec4f {
  if behind_mirror(in.world, 1u) { discard; }
  return vec4f(0.0);
}

@fragment
fn fs_model(in: Out) -> @location(0) vec4f {
  // Probes already shade corners and niches, so only a little contact shade is added where they are known.
  let near = textureLoad(ao_map, vec2i(in.clip.xy), 0).r;
  let contact = mix(1.0, near, select(0.55, 0.35, globals.mode.x > 0.5));
  return display(shaded(in, globals.eye.xyz, contact, true), in.clip.xy);
}

// Drawn into a mirror's own image, still in linear light. Whatever stands behind the glass is left out.
fn in_mirror(in: Out, which: u32) -> vec4f {
  let color = shaded(in, mirrored_eye(which), 1.0, true);
  if behind_mirror(in.world, which) { discard; }
  return vec4f(squeezed(color), 1.0);
}

@fragment
fn fs_model_in_first(in: Out) -> @location(0) vec4f { return in_mirror(in, 0u); }

@fragment
fn fs_model_in_second(in: Out) -> @location(0) vec4f { return in_mirror(in, 1u); }

struct Sky {
  @builtin(position) clip: vec4f,
  @location(0) ndc: vec2f,
}

@vertex
fn vs_mirror_sky(@builtin(vertex_index) i: u32) -> Sky {
  let p = fullscreen(i);
  return Sky(p, p.xy);
}

fn sky_in_mirror(in: Sky, which: u32) -> vec4f {
  let v = vec3f(in.ndc / globals.lens.xy, -1.0);
  let world = normalize(v * mat3x3f(globals.view[0].xyz, globals.view[1].xyz, globals.view[2].xyz));
  let seen = reflect(world, globals.mirrors[which].plane.xyz);
  return vec4f(squeezed(background(seen) * exposure()), 1.0);
}

@fragment
fn fs_sky_in_first(in: Sky) -> @location(0) vec4f { return sky_in_mirror(in, 0u); }

@fragment
fn fs_sky_in_second(in: Sky) -> @location(0) vec4f { return sky_in_mirror(in, 1u); }

// Window glass: it adds its reflection and takes a little of what is behind it.
fn glass(in: Out, eye: vec3f) -> vec4f {
  let v = normalize(eye - in.world);
  var n = normalize(in.normal);
  if dot(n, v) < 0.0 { n = -n; }
  // Drawn glass is uneven, so straight lines bend in it, differently in every pane.
  let luck = f32((hash(in.piece + placements[in.copy].seed * 31u) & 1023u)) * 0.37;
  let p = vec3f(in.uv * 3.1, luck);
  let bend = vec3f(noise3(p), noise3(p + 17.0), noise3(p + 31.0)) - 0.5;
  let tilt = vec3f(unit(hash(u32(luck * 100.0))), unit(hash(u32(luck * 100.0) + 5u)), 0.5) - 0.5;
  n = normalize(n + bend * 0.035 + tilt * 0.02);
  let nv = max(dot(n, v), 0.0);
  // Two faces of the pane reflect.
  let one = fresnel(vec3f(0.043), nv).x;
  let share = 2.0 * one / (1.0 + one);
  // Panes sit deep in the wall, so look for the room or the street a little in front of them.
  let front = in.world + n * 0.35;
  let around = setting(front, n, n, 1.0);
  let sun = highlight(n, v, globals.sun.xyz, 0.06, vec3f(0.043), SUN_LIMIT) * sun_light() * sun_reaching(in.world, n) * cloud_shade(in.world);
  let seen = reflected(around, front, reflect(-v, n), 0.0, 1.0) * share + sun;
  // Bulbs flash in it: in every cut face of a crystal, and as points in a window at night.
  var flash = vec3f(0.0);
  let square = lamp_square(in.world);
  for (var word = 0u; word < lamp_words(); word++) {
  for (var near = lamps_near(square, word); near != 0u; near &= near - 1u) {
    let i = word * 32u + firstTrailingBit(near);
    let to = lamps[i].position - in.world;
    let far2 = dot(to, to);
    if far2 > lamps[i].reach * lamps[i].reach { continue; }
    let l = to / sqrt(far2);
    // Light also comes through and leaves on the near side.
    let through = dot(l, n) < 0.0;
    let side = select(l, reflect(l, n), through);
    let open = lamp_reaches(lamps[i], in.world, select(n, -n, through)) * lamp_shape(lamps[i], -l);
    flash += highlight(n, v, side, 0.16, vec3f(0.06), lamp_limit(lamps[i], far2)) * lamps[i].color * open / max(far2, 0.02);
  }
  }
  // What the two faces send back does not pass, and the pane itself takes a little.
  return vec4f((seen + flash) * exposure(), 1.0 - 0.92 * (1.0 - share));
}

@fragment
fn fs_glass(in: Out) -> @location(0) vec4f {
  let pane = glass(in, globals.eye.xyz);
  let color = display(pane.rgb, in.clip.xy).rgb;
  if globals.look.y > 0.5 { return vec4f(color, pane.a); }
  // The studio adds display steps instead of light: this comes close to the sum without ever passing white.
  return vec4f(color, saturate(0.08 + 0.85 * brightness(color)));
}

fn glass_in_mirror(in: Out, which: u32) -> vec4f {
  let color = squeezed(glass(in, mirrored_eye(which)).rgb);
  if behind_mirror(in.world, which) { discard; }
  return vec4f(color, saturate(0.08 + 0.85 * brightness(color)));
}

@fragment
fn fs_glass_in_first(in: Out) -> @location(0) vec4f { return glass_in_mirror(in, 0u); }

@fragment
fn fs_glass_in_second(in: Out) -> @location(0) vec4f { return glass_in_mirror(in, 1u); }
