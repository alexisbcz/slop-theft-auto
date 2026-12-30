// What each material is. Rows match `engine/building/materials.blood`; rows 32 to 63 are in street_materials.wgsl.
// Colours and roughness follow measured values. The light tool reads colour and tile size from this text, so keep each
// row on one line.

struct Material {
  color: vec3f,     // multiplies the texture
  tile: f32,        // metres covered by one texture; 0 means no texture
  given: vec2f,     // the texture's own roughness, from and to
  rough: vec2f,     // what that range becomes
  metal: f32,
  bump: f32,
  weather: f32,     // how much soot and rain show
  variety: f32,     // difference in brightness from piece to piece
  coat: f32,        // roughness of a clear layer of wax or polish; 0 means none
  sheen: f32,       // how much short fibres shine at the edges
}

// A switch and not an array: Metal cannot build a constant array of these.
fn material(row: u32) -> Material {
  if row >= 32u { return street_material(row); }
  switch row {
    case 0u: { return Material(vec3f(1.48, 1.60, 1.65), 3.0, vec2f(0.60, 0.65), vec2f(0.70, 0.90), 0.0, 0.7, 1.0, 0.24, 0.0, 0.0); }  // dressed stone
    case 1u: { return Material(vec3f(1.22, 1.36, 1.46), 3.0, vec2f(0.60, 0.65), vec2f(0.80, 0.95), 0.0, 1.0, 1.0, 0.24, 0.0, 0.0); }  // worn stone: the same, greyer
    case 2u: { return Material(vec3f(1.00, 1.00, 0.93), 2.0, vec2f(0.87, 0.89), vec2f(0.55, 0.85), 0.0, 0.3, 0.0, 0.0, 0.0, 0.0); }  // plaster
    case 3u: { return Material(vec3f(1.05, 1.04, 0.98), 2.0, vec2f(0.90, 0.93), vec2f(0.85, 0.95), 0.0, 1.0, 0.8, 0.0, 0.0, 0.0); }  // lime render
    case 4u: { return Material(vec3f(0.66, 0.70, 0.74), 1.0, vec2f(0.21, 0.34), vec2f(0.40, 0.65), 0.6, 1.0, 0.5, 0.26, 0.0, 0.0); }  // zinc
    case 5u: { return Material(vec3f(0.46, 0.47, 0.53), 1.5, vec2f(0.46, 0.77), vec2f(0.45, 0.70), 0.0, 1.0, 0.3, 0.40, 0.0, 0.0); }  // slate
    case 6u: { return Material(vec3f(0.83, 0.81, 0.82), 1.83, vec2f(0.32, 0.72), vec2f(0.35, 0.60), 0.0, 0.5, 0.0, 0.42, 0.24, 0.0); }  // oak
    case 7u: { return Material(vec3f(0.39, 0.34, 0.31), 1.8, vec2f(0.50, 0.64), vec2f(0.30, 0.50), 0.0, 0.5, 0.0, 0.12, 0.11, 0.0); }  // walnut
    case 8u: { return Material(vec3f(0.97, 0.97, 0.97), 1.5, vec2f(0.09, 0.33), vec2f(0.10, 0.35), 0.0, 0.5, 0.0, 0.05, 0.0, 0.0); }  // white marble
    case 9u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.09, 0.15), vec2f(0.08, 0.25), 0.0, 1.0, 0.0, 0.08, 0.0, 0.0); }  // dark marble
    case 10u: { return Material(vec3f(3.04, 0.25, 0.21), 0.5, vec2f(0.84, 0.92), vec2f(0.90, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.07); }  // carpet
    case 11u: { return Material(vec3f(1.22, 1.12, 0.93), 0.3, vec2f(0.75, 0.90), vec2f(0.80, 0.95), 0.0, 0.6, 0.0, 0.0, 0.0, 0.05); }  // cloth
    case 12u: { return Material(vec3f(0.99, 0.98, 0.92), 1.0, vec2f(0.53, 0.62), vec2f(0.30, 0.50), 0.0, 0.12, 0.10, 0.03, 0.0, 0.0); }  // painted wood
    case 13u: { return Material(vec3f(1.47, 1.15, 1.22), 0.5, vec2f(0.22, 0.38), vec2f(0.35, 0.60), 0.0, 1.0, 0.1, 0.0, 0.0, 0.0); }  // painted iron
    case 14u: { return Material(vec3f(1.03, 1.28, 1.94), 0.5, vec2f(0.11, 0.22), vec2f(0.15, 0.45), 1.0, 0.5, 0.0, 0.05, 0.0, 0.0); }  // brass
    case 15u: { return Material(vec3f(1.14, 1.51, 2.46), 1.0, vec2f(0.10, 0.18), vec2f(0.75, 0.92), 0.0, 1.0, 0.5, 0.25, 0.0, 0.0); }  // terracotta
    case 16u: { return Material(vec3f(0.72, 0.69, 0.69), 1.05, vec2f(0.33, 0.94), vec2f(0.75, 0.95), 0.0, 1.0, 0.6, 0.10, 0.0, 0.0); }  // brick
    case 17u: { return Material(vec3f(0.54, 0.56, 0.56), 4.04, vec2f(0.91, 0.95), vec2f(0.80, 0.95), 0.0, 1.0, 0.0, 0.0, 0.0, 0.0); }  // asphalt
    case 18u: { return Material(vec3f(0.65, 0.66, 0.67), 0.5, vec2f(0.00, 0.07), vec2f(0.60, 0.85), 0.0, 1.0, 0.2, 0.14, 0.0, 0.0); }  // granite
    case 19u: { return Material(vec3f(0.91, 1.01, 1.24), 1.0, vec2f(0.28, 0.39), vec2f(0.25, 0.50), 0.0, 0.5, 0.0, 0.08, 0.0, 0.0); }  // floor stone
    case 20u: { return Material(vec3f(1.00, 0.92, 0.94), 0.5, vec2f(0.20, 0.39), vec2f(0.18, 0.45), 1.0, 0.6, 0.0, 0.0, 0.0, 0.0); }  // gilding
    case 21u: { return Material(vec3f(0.70, 0.78, 0.76), 0.0, vec2f(0.0, 1.0), vec2f(0.04, 0.04), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // glass
    case 22u: { return Material(vec3f(1.00, 0.72, 0.38), 0.0, vec2f(0.0, 1.0), vec2f(1.00, 1.00), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // glowing lamp
    case 23u: { return Material(vec3f(0.30, 0.31, 0.33), 1.0, vec2f(0.21, 0.34), vec2f(0.45, 0.70), 0.6, 0.6, 0.4, 0.10, 0.0, 0.0); }  // lead
    // 24 to 31 are woven: a row holds one whole design, placed exactly where uv says. See `engine/building/textiles.blood`.
    case 24u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // French carpet, middle
    case 25u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // French carpet, ends
    case 26u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // Persian rug, middle
    case 27u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // Persian rug, ends
    case 28u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // plain runner
    case 29u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.05); }  // runner with leaves
    case 30u: { return Material(vec3f(1.00, 1.00, 1.00), 0.6, vec2f(0.00, 1.00), vec2f(0.42, 0.85), 0.0, 0.8, 0.0, 0.0, 0.0, 0.03); }  // damask
    case 31u: { return Material(vec3f(1.00, 1.00, 1.00), 1.0, vec2f(0.00, 1.00), vec2f(0.80, 1.00), 0.0, 1.0, 0.0, 0.0, 0.0, 0.0); }  // coir
    default: { return Material(vec3f(1.0, 0.0, 1.0), 0.0, vec2f(0.0, 1.0), vec2f(0.5), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }  // a row nobody wrote
  }
}
const STONE: u32 = 0u;
const WORN_STONE: u32 = 1u;
const CLOTH: u32 = 11u;
const GILDING: u32 = 20u;
const GLOW: u32 = 22u;
const OAK: u32 = 6u;
const WALNUT: u32 = 7u;

struct Surface {
  color: vec3f,
  normal: vec3f,
  rough: f32,
  metal: f32,
  hollow: f32,      // 0..1, dark in small dents
  coat: f32,        // roughness of the clear layer, 0 for none
  sheen: f32,
  coat_normal: vec3f,
}

// Picks the mip itself and takes four taps along the longer side of the pixel, so that floors stay sharp into the
// distance and both graphics systems agree.
fn sampled(map: texture_2d_array<f32>, uv: vec2f, dx: vec2f, dy: vec2f, layer: i32) -> vec4f {
  let size = f32(textureDimensions(map).x);
  let a = length(dx);
  let b = length(dy);
  let long = select(dy, dx, a > b);
  let wide = max(a, b);
  let narrow = max(min(a, b), wide * 0.125);
  let lod = log2(max(narrow * size, 1.0));
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    sum += textureSampleLevel(map, repeat_sampler, uv + long * (f32(i) * 0.25 - 0.375), layer, lod);
  }
  return sum * 0.25;
}
