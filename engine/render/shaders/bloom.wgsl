// The glow a lens puts around light. A small share of all light, from bright things and dark ones alike, lands beside
// its place, so a lamp glows by how bright it is and a white wall hardly at all. The picture is halved again and again
// (glow_1 to glow_7), then the small pictures are added up from the smallest to the largest.

@vertex
fn vs_bloom(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return fullscreen(i); }

// Every sample counts the same, so that a lamp smaller than a pixel still gives all its light.
@fragment
fn fs_first(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let last = vec2i(textureDimensions(scene_ms)) - 1;
  let corner = vec2i(at.xy) * 2;
  var sum = vec3f(0.0);
  for (var i = 0; i < 16; i++) {
    sum += textureLoad(scene_ms, min(corner + vec2i(i & 1, (i >> 1u) & 1), last), i >> 2u).rgb;
  }
  return vec4f(sum / 16.0, 1.0);
}

@fragment
fn fs_halve(@builtin(position) at: vec4f) -> @location(0) vec4f { return vec4f(around(at.xy * 2.0, 0.75), 1.0); }

// Adds a small picture to the next larger one. The larger one keeps only its own share: blending multiplies it by what
// alpha leaves. The smallest has not had its share taken yet, so `own` does that.
fn risen(at: vec2f, own: f32) -> vec4f {
  return vec4f(around(at * 0.5, 0.5) * own, 1.0 - lens_share(glow_level() - 1));
}

// Which picture of the chain `glow` is.
fn glow_level() -> i32 { return i32(round(log2(globals.viewport.y / f32(textureDimensions(glow).y)))); }

@fragment
fn fs_rise_first(@builtin(position) at: vec4f) -> @location(0) vec4f { return risen(at.xy, lens_share(GLOWS)); }

@fragment
fn fs_rise(@builtin(position) at: vec4f) -> @location(0) vec4f { return risen(at.xy, 1.0); }
