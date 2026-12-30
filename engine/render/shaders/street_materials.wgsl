// Rows 32 to 63 belong to the street: ground, road paint, sign film and painted steel. They match
// `engine/street/materials.blood`. The light tool reads the average colours from `street_material`.
// On ground and paint, `open` is not shelter but condition: 1 is new, 0 is worn out.

const ROAD: u32 = 32u;
const WALK: u32 = 33u;
const KERB: u32 = 34u;
const ROAD_PAINT: u32 = 35u;
const FILM: u32 = 36u;
const STEEL: u32 = 37u;
const LENS: u32 = 38u;
const DIRT: u32 = 39u;
const SETT: u32 = 40u;
const ENAMEL: u32 = 41u;

// Nearest and second nearest of scattered points, one per unit square, and a number for the nearest.
fn pebbles(p: vec2f) -> vec3f {
  let cell = floor(p);
  var near = 8.0;
  var next = 8.0;
  var name = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let c = vec2i(cell) + vec2i(i, j);
      let h = hash(bitcast<u32>(c.x) + hash(bitcast<u32>(c.y)));
      let at = vec2f(c) + vec2f(unit(h), unit(hash(h + 1u)));
      let d = distance(p, at);
      if d < near { next = near; near = d; name = unit(hash(h + 2u)); } else if d < next { next = d; }
    }
  }
  return vec3f(near, next, name);
}

struct Ground {
  color: vec3f,
  rough: f32,
  height: f32,   // 0..1, top of the stones
}

// `size` is the width of a pixel on the ground, in metres. Detail finer than that melts into its average.
fn asphalt(at: vec2f, condition: f32, size: f32, grain: f32) -> Ground {
  let wide = cloudy(vec3f(at * 0.45, 3.0)) - 0.5;
  // Tyres, rain and oil draw everything out along the road.
  let drawn = cloudy(vec3f(at.x * 0.35, at.y * 4.5, 13.0)) - 0.5;
  let spot = smoothstep(0.62, 0.84, cloudy(vec3f(at.x * 0.8, at.y * 1.9, 29.0))) * smoothstep(0.45, 0.65, noise3(vec3f(at * 0.31, 41.0)));
  let close = cloudy(vec3f(at * 5.0, 9.0)) - 0.5;
  var stone = 0.5;
  var shade = 0.40;
  let seen = 1.0 - smoothstep(grain * 0.12, grain * 0.7, size);
  if seen > 0.0 {
    let p = pebbles(at / grain);
    // Grains of every size lie apart in dark tar. Wear bares more of them, and age bleaches them.
    let reach = mix(0.16, 0.62, fract(p.z * 13.0));
    let body = 1.0 - smoothstep(reach * 0.65, reach, p.x);
    let bare = step(p.z, mix(0.92, 0.45, condition));
    stone = mix(stone, body, seen);
    shade = mix(shade, 0.22 + body * mix(0.10, 0.25 + 0.75 * fract(p.z * 7.0), bare), seen);
  }
  // Clusters of grains, which the eye still sees when single stones have melted together.
  let grit = (noise3(vec3f(at * 34.0, 2.0)) - 0.5) * (1.0 - smoothstep(0.008, 0.03, size))
    + (noise3(vec3f(at * 13.0, 6.0)) - 0.5) * 0.8 * (1.0 - smoothstep(0.02, 0.08, size));
  let age = 1.0 - condition * condition;
  let tar = mix(0.030, 0.060, age);
  let value = mix(tar, mix(0.065, 0.190, age), shade) * (1.0 + wide * 0.40 + close * 0.22 + drawn * 0.38 + grit * select(0.24, 0.12, grain < 0.008)) * (1.0 - spot * 0.40);
  return Ground(value * vec3f(1.0, 0.985, 0.955), mix(0.92, 0.84, stone), stone);
}

fn street_material(row: u32) -> Material {
  switch row {
    case 32u: { return Material(vec3f(0.115, 0.113, 0.110), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // road asphalt
    case 33u: { return Material(vec3f(0.105, 0.104, 0.100), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // pavement asphalt
    case 34u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // granite kerb
    case 35u: { return Material(vec3f(0.80, 0.80, 0.80), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // road paint
    case 36u: { return Material(vec3f(0.94, 0.94, 0.94), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // sign film
    case 37u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // painted steel
    case 38u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // lens
    case 39u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // dirt
    case 40u: { return Material(vec3f(0.90, 0.90, 0.90), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // granite setts
    case 41u: { return Material(vec3f(1.00, 1.00, 1.00), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // enamel
    default: { return Material(vec3f(1.0, 0.0, 1.0), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // a row nobody wrote
  }
}

// Glass beads send light back within about a degree of where it came from.
fn film_return(s: Surface, l: vec3f, v: vec3f) -> vec3f {
  return s.color * max(dot(s.normal, l), 0.0) * 28.0 * smoothstep(0.995, 1.0, max(dot(l, v), 0.0));
}

// The rows above hold averages. Here they are painted in full, starting from the copy's own colour.
fn street_surface(in: Out, plain: Surface, dx: vec3f, dy: vec3f) -> Surface {
  let tint = placements[in.copy].tint * in.shade;
  let normal = plain.normal;
  let size = sqrt(length(dx) * length(dy));
  let luck = hash(in.piece * 7919u + placements[in.copy].seed * 104729u + 17u);
  let at = in.world.xz;
  var s = plain;
  s.color = tint;
  switch in.paint {
    case ROAD, WALK: {
      let g = asphalt(at + unit(luck) * 31.0, in.open, size, select(0.011, 0.0055, in.paint == WALK));
      s.color = g.color * tint * (0.86 + 0.28 * unit(luck));
      s.rough = g.rough;
      s.hollow = (1.0 - g.height) * 0.35;
      if in.paint == WALK {
        // Old chewing gum: pale when grey asphalt is dark, dark when it is fresh.
        let gum = pebbles(at / 0.42);
        let round = 1.0 - smoothstep(0.026, 0.042 + size * 2.0, gum.x * (0.7 + gum.z));
        let laid = round * step(0.35, gum.z);
        s.color = mix(s.color, select(vec3f(0.24, 0.235, 0.225), vec3f(0.045), gum.z > 0.8), laid * 0.6);
      }
    }
    case ROAD_PAINT: {
      let g = asphalt(at, 0.55, size, 0.011);
      let patchy = cloudy(vec3f(at * 5.0, 1.0));
      // The roller leaves fine lines along the road, and paint frays along them.
      let fine = cloudy(vec3f(at.x * 9.0, at.y * 85.0, 5.0));
      // Paint goes first from the tops of the stones and in patches, last from the hollows.
      let loss = (1.0 - in.open) * 1.25 + (patchy - 0.5) * 0.75 + (fine - 0.5) * 0.55 + (g.height - 0.5) * 0.22;
      let crack = pebbles(at * 6.0 + (patchy - 0.5) * 0.9);
      let split = 1.0 - smoothstep(0.0, 0.035 + size * 5.0, crack.y - crack.x);
      let coat = (1.0 - smoothstep(0.42, 0.62, loss)) * (1.0 - split * smoothstep(0.1, 0.5, 1.0 - in.open) * 0.7);
      let grime = 0.72 + 0.28 * in.open + (cloudy(vec3f(at * 1.7, 8.0)) - 0.5) * 0.25;
      s.color = mix(g.color, tint * grime, coat);
      s.rough = mix(g.rough, 0.62, coat);
      s.hollow = (1.0 - g.height) * mix(0.5, 0.18, coat);
    }
    case KERB, SETT: {
      // Crystals of quartz, feldspar and mica, a few millimetres across.
      let p = in.world * 1.0;
      let flat = select(p.xz, vec2f(p.x + p.z, p.y), abs(normal.y) < 0.6);
      let seen = 1.0 - smoothstep(0.0012, 0.006, size);
      let grain = pebbles(flat / 0.0042 + unit(luck) * 50.0);
      let kind = select(select(0.80, 1.28, grain.z < 0.60), 0.18, grain.z > 0.85);
      let crystal = mix(1.0, kind, seen);
      let dull = cloudy(p * 2.2 + unit(luck) * 9.0) - 0.5;
      let stain = smoothstep(0.52, 0.78, cloudy(p * vec3f(5.0, 5.0, 5.0) + 20.0));
      s.color = tint * crystal * (0.84 + 0.32 * unit(hash(luck + 3u))) * (1.0 + dull * 0.55) * (1.0 - stain * 0.30);
      // Faces that wheels splash are dark and a little ochre; tops are washed and rubbed clean.
      let splash = (1.0 - smoothstep(0.25, 0.75, normal.y)) * (0.45 + 0.55 * cloudy(p * vec3f(3.0, 9.0, 3.0) + 40.0));
      s.color *= mix(vec3f(1.0), vec3f(0.52, 0.45, 0.35), splash * 0.85);
      s.rough = 0.78 - 0.2 * grain.z * seen;
    }
    case FILM: {
      let dust = cloudy(in.world * 6.0) * 0.12;
      s.color = tint * (1.0 - dust);
      s.rough = 0.34;
    }
    case STEEL: {
      let grime = cloudy(in.world * vec3f(9.0, 2.5, 9.0));
      s.color = mix(tint, vec3f(0.10, 0.095, 0.085), smoothstep(0.55, 0.85, grime) * 0.35);
      s.rough = 0.36 + grime * 0.25;
    }
    case LENS: { s.rough = 0.12; }
    case DIRT: { s.color = tint * (0.6 + 0.8 * cloudy(in.world * 14.0)); s.rough = 0.97; }
    default: { s.rough = 0.13; }                     // enamel
  }
  return s;
}
