// The last step from light to picture: lens glow, film speed, white balance, film curve and dither. The light comes in
// linear, with the camera's exposure already in it, because 16-bit numbers could not hold a night without it.

// Shows light of `kelvin` as nearly white. At 5500 a little of its warmth stays, as a photographer would leave it: the
// high sun is then nearly white, the sky blue, and bulbs are orange. The slopes fit the colour of glowing bodies from 3500 to
// 6500 kelvin, whose logarithm is almost a straight line over 1 / kelvin.
fn white_balance(kelvin: f32) -> vec3f {
  return vec3f(0.91, 1.01, 1.10) * exp((1000.0 / kelvin - 1000.0 / 5500.0) * vec3f(-3.0, 0.8, 7.2));
}

// How light is shown.
struct Film {
  speed: f32,
  stops: f32,       // from black to white
  contrast: f32,
  color: f32,       // how much stronger colours become
  hue: f32,         // how much of its hue bright light keeps
}

// A camera set by hand gets slide film: real blacks, and white paint in the sun close to white. A camera that measures
// the light itself is used indoors, and keeps a softer film that holds both a lamp and a dark corner.
fn loaded() -> Film {
  if globals.mode.y <= 0.0 { return Film(0.66, 12.4, 2.60, 1.12, 0.7); }
  return Film(select(0.714, 0.42, globals.mode.x > 0.5), 16.5, 1.30, 1.38, 0.0);
}

// How a photograph turns light into a picture: AgX, by Troy Sobotka, in the short form by Benjamin Wrensch. Bright
// colours fade to white instead of clipping, and detail in pale stone and plaster survives. Already in display steps.
fn film(light: vec3f, f: Film) -> vec3f {
  let into = mat3x3f(
    vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
    vec3f(0.0784335999999992, 0.878468636469772, 0.0784336),
    vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let back = mat3x3f(
    vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
    vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
    vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  let x = clamp((log2(max(into * light * f.speed, vec3f(1e-9))) + 12.47393) / f.stops, vec3f(0.0), vec3f(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  var c = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  // More contrast and colour, as in a print.
  c = pow(max(c, vec3f(0.0)), vec3f(f.contrast));
  let gray = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = clamp(back * (gray + (c - gray) * f.color), vec3f(0.0), vec3f(1.0));
  // The curve works on each colour alone, which turns bright orange to yellow. Put the middle colour back where it lay
  // between the weakest and the strongest.
  let seen = pow(max(light, vec3f(0.0)), vec3f(0.4545));
  let least = min(seen.r, min(seen.g, seen.b));
  let most = max(seen.r, max(seen.g, seen.b));
  let dark = min(c.r, min(c.g, c.b));
  let bright = max(c.r, max(c.g, c.b));
  let kept = dark + (bright - dark) * (seen - least) / max(most - least, 1e-6);
  return mix(c, kept, f.hue * smoothstep(0.0, 0.02, (most - least) / max(most, 1e-6)));
}

@vertex
fn vs_tone(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return fullscreen(i); }

// Four samples make a pixel. Each goes through the film before they are averaged. In linear light one sample on a
// lamp would outweigh three on the dark beside it, and the lamp's edge would be a staircase of white pixels.
@fragment
fn fs_tone(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy);
  var share = 0.0;
  for (var level = 1; level <= GLOWS; level++) { share += lens_share(level); }
  let roll = loaded();
  let white = white_balance(abs(globals.mode.z));
  let glare = around(at.xy * 0.5, 0.5);
  let first = textureLoad(scene_ms, p, 0).rgb;
  var last = first;
  var shown = film((first * (1.0 - share) + glare) * white, roll);
  var sum = shown;
  for (var i = 1; i < 4; i++) {
    let light = textureLoad(scene_ms, p, i).rgb;
    // Most pixels hold one colour four times.
    if any(light != last) { shown = film((light * (1.0 - share) + glare) * white, roll); }
    last = light;
    sum += shown;
  }
  // Half a step of ordered noise hides bands in the dark gradients.
  return vec4f(sum * 0.25 + (bayer4(vec2u(at.xy)) - 0.5) / 255.0, 1.0);
}
