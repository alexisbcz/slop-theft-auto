// Light on a surface, shared by everything in the lit image. It gives final display colour, so edges are smoothed
// after tone mapping.

fn tone(x: vec3f) -> vec3f {
  let y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return clamp(y, vec3f(0.0), vec3f(1.0));
}

// How a photograph turns light into a picture: AgX, by Troy Sobotka, in the short form by Benjamin Wrensch. Bright
// colours fade to white instead of clipping, and detail in pale stone and plaster survives. Already in display steps.
fn film(light: vec3f) -> vec3f {
  let into = mat3x3f(
    vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
    vec3f(0.0784335999999992, 0.878468636469772, 0.0784336),
    vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let back = mat3x3f(
    vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
    vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
    vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  let x = clamp((log2(max(into * light, vec3f(1e-9))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  var c = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  // A little more contrast and colour, as in a print.
  c = pow(max(c, vec3f(0.0)), vec3f(1.30));
  let gray = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  return clamp(back * (gray + (c - gray) * 1.38), vec3f(0.0), vec3f(1.0));
}

// 1 is a sunny street: white in the sun is then a little under the brightest the film can hold.
// Set for daylight, as a photographer would: the high sun is then nearly white, the sky blue, and bulbs are orange.
const WHITE_BALANCE = vec3f(0.91, 1.01, 1.10);

// Demos without worked-out light have less of it to show, and get a faster film.
const FILM_SPEED: f32 = 0.42;

// Brightness of the picture. When the demo asks for it, dark places are shown brighter, as an eye would see them.
fn exposure() -> vec3f {
  if globals.mode.x < 0.5 || globals.mode.y <= 0.0 { return vec3f(globals.look.x); }
  let here = textureLoad(meter_map, vec2i(0), 0);
  let gain = clamp(pow(0.95 / max(here.w, 1e-6), 0.95), 0.7, 8000.0);
  return globals.look.x * mix(vec3f(1.0), gain * here.rgb, globals.mode.y);
}

// The mirror's picture is kept squeezed into 0..1, so that edges of bright bulbs are smoothed like all others.
fn squeezed(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }

fn unsqueezed(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.004); }

fn display(light: vec3f, at: vec2f) -> vec4f {
  if globals.look.y > 0.5 { return vec4f(film(light * WHITE_BALANCE * select(FILM_SPEED * 1.7, FILM_SPEED, globals.mode.x > 0.5)) + (bayer4(vec2u(at)) - 0.5) / 255.0, 1.0); }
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
  let light = base * (sky + sun * vec3f(1.0, 0.965, 0.91)) + vec3f(shine * sun) + globals.sky.rgb * rim;

  let fog = 1.0 - exp(-distance * globals.air.w - pow(distance * globals.air.w * 0.9, 2.0));
  return mix(light, air(-view), fog);
}
