// Letters from the font atlas, shared by text on screen and text in the world.

// Corner 0..1 of a two-triangle square.
fn quad(i: u32) -> vec2f { return vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u)); }

fn letter(code: u32, corner: vec2f) -> vec2f {
  let cell = code - 32u;
  return (vec2f(f32(cell % 16u), f32(cell / 16u)) + corner) / vec2f(16.0, 16.0);
}

// The font stores distance to the letter's edge: 0.5 is the edge itself.
fn ink(uv: vec2f) -> f32 {
  let d = textureSampleLevel(font_map, linear_sampler, uv, 0.0).r;
  let soft = max(fwidth(d) * 0.7, 0.002);
  return smoothstep(0.5 - soft, 0.5 + soft, d);
}
