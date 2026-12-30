// Light on a surface, shared by everything in the lit image. Under the open sky it stays linear until tone.wgsl; the
// plain studio turns it into display colour here, so that its edges are smoothed after tone mapping.

fn tone(x: vec3f) -> vec3f {
  let y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return clamp(y, vec3f(0.0), vec3f(1.0));
}

// Brightness of the picture. When the demo asks for it, dark places are shown brighter, as an eye would see them.
fn exposure() -> vec3f {
  if globals.mode.x < 0.5 || globals.mode.y <= 0.0 { return vec3f(globals.look.x); }
  let here = textureLoad(meter_map, vec2i(0), 0);
  let gain = clamp(pow(0.95 / max(here.w, 1e-6), 0.95), 0.7, 8000.0);
  return globals.look.x * mix(vec3f(1.0), gain * here.rgb, globals.mode.y);
}

// The mirror's picture is kept squeezed into 0..1, so that edges of bright bulbs are smoothed like all others.
fn squeezed(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }

fn unsqueezed(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.0005); }

// The brightest a sample can be, with exposure. Far above white, so that lamps glow by how bright they are, but single
// sparks on rough metal cannot light up the whole picture.
const BRIGHTEST: f32 = 400.0;

// What the picture keeps of light that has its exposure.
fn display(light: vec3f, at: vec2f) -> vec4f {
  if globals.look.y > 0.5 {
    let c = max(light, vec3f(0.0));
    return vec4f(c * min(1.0, BRIGHTEST / max(max(c.r, max(c.g, c.b)), 1e-6)), 1.0);
  }
  let c = tone(light);
  let low = c * 12.92;
  let high = 1.055 * pow(max(c, vec3f(1e-6)), vec3f(1.0 / 2.4)) - 0.055;
  let srgb = select(high, low, c <= vec3f(0.0031308));
  // Half a step of ordered noise hides bands in the dark gradients.
  let dither = (bayer4(vec2u(at)) - 0.5) / 255.0;
  return vec4f(srgb + dither, 1.0);
}

// Background and fog share this, so the floor melts into the distance with no visible edge.
fn air(direction: vec3f) -> vec3f {
  let up = clamp(direction.y * 1.6 + 0.12, 0.0, 1.0);
  return globals.air.rgb * mix(1.15, 0.55, up);
}

fn sunlight(world: vec3f, normal: vec3f, facing: f32) -> f32 {
  if facing <= 0.0 { return 0.0; }
  let shift = globals.lens.z * (1.0 + 2.5 * (1.0 - facing));
  let p = (globals.sun_view_proj * vec4f(world + normal * shift, 1.0)).xyz;
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let edge = max(abs(p.x), abs(p.y));
  if edge >= 1.0 || p.z >= 1.0 { return 1.0; }
  let quality = i32(globals.screen.z);
  if quality == 0 { return 1.0; }
  let r = quality;
  var lit = 0.0;
  for (var y = -r; y <= r; y++) {
    for (var x = -r; x <= r; x++) {
      let spot = uv + vec2f(f32(x), f32(y)) * globals.lens.w * 1.25;
      lit += textureSampleCompareLevel(shadow_map, shadow_sampler, spot, p.z - 0.0002);
    }
  }
  return mix(lit / f32((2 * r + 1) * (2 * r + 1)), 1.0, smoothstep(0.85, 1.0, edge));
}

// `gloss` is how strong the highlight is and `tight` how small.
fn lit(base: vec3f, gloss: f32, tight: f32, world: vec3f, normal: vec3f, at: vec2f) -> vec3f {
  let to_eye = globals.eye.xyz - world;
  let distance = length(to_eye);
  let view = to_eye / distance;
  let facing = dot(normal, globals.sun.xyz);
  let sun = sunlight(world, normal, facing) * max(facing, 0.0) * globals.sun.w;
  let open = textureLoad(ao_map, vec2i(at), 0).r;
  let sky = mix(vec3f(0.55, 0.53, 0.52), vec3f(1.0), normal.y * 0.5 + 0.5) * globals.sky.rgb * globals.sky.w * open;

  let half_way = normalize(view + globals.sun.xyz);
  let shine = pow(max(dot(normal, half_way), 0.0), tight) * gloss;
  let rim = pow(1.0 - max(dot(normal, view), 0.0), 5.0) * 0.12 * open;
  if globals.look.y > 0.5 {
    // The same sun and sky as on models.
    let day = sunlight(world, normal, facing) * max(facing, 0.0) * cloud_shade(world) * sun_light();
    return hazed((base + shine) * day + (base * open + rim) * sky_around(normal), -view, distance, 1.0);
  }
  let light = base * (sky + sun * vec3f(1.0, 0.965, 0.91)) + vec3f(shine * sun) + globals.sky.rgb * rim;

  let fog = 1.0 - exp(-distance * globals.air.w - pow(distance * globals.air.w * 0.9, 2.0));
  return mix(light, air(-view), fog);
}
