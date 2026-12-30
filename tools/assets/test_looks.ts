// A character file for tests, made from the mannequin's own mesh and flat pictures, so nobody's artwork is in it. The
// layout is the one in docs/architecture.md. Look 1 has every kind of part; look 2 leaves out the lashes and the eyes.

const SIZE = 64;
const HEAD = 5;
type Texel = (x: number, y: number) => number[];

const wave = (x: number) => Math.sin(x / SIZE * Math.PI * 16);
/** Base colour, normal, and occlusion with roughness and metal, for each material. */
const MATERIALS: Texel[][] = [
  // Squares, to show how the texture lies, on something like skin.
  [(x, y) => (x >> 3) + (y >> 3) & 1 ? [214, 160, 132, 255] : [190, 132, 106, 255], () => [128, 128, 255, 255], () => [255, 130, 0, 255]],
  // Ribbed cloth with a band of bare metal.
  [
    (x) => x < 52 ? [44, 62, 92, 255] : [200, 190, 170, 255],
    (x) => [128 + 60 * wave(x), 128, 230, 255],
    (x) => x < 52 ? [200, 215, 0, 255] : [255, 80, 255, 255],
  ],
  // Lashes: dark stripes with nothing between them.
  [(x) => [20, 14, 10, wave(x) > 0 ? 255 : 0], () => [128, 128, 255, 255], () => [255, 180, 0, 255]],
  // Eyes: white with a dark middle.
  [(x, y) => Math.hypot(x - 32, y - 32) < 12 ? [40, 60, 80, 255] : [230, 225, 220, 255], () => [128, 128, 255, 255], () => [255, 15, 0, 255]],
];

/** Every mip of one picture, largest first. */
function picture(texel: Texel): Uint8Array[] {
  let level = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) level.set(texel(i % SIZE, Math.floor(i / SIZE)), i * 4);
  const all = [level];
  for (let side = SIZE >> 1; side; side >>= 1) {
    const next = new Uint8Array(side * side * 4);
    for (let i = 0; i < next.length; i++) {
      const [x, y, c] = [(i >> 2) % side, Math.floor((i >> 2) / side), i & 3];
      const at = (dx: number, dy: number) => level[((y * 2 + dy) * side * 2 + x * 2 + dx) * 4 + c];
      next[i] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4;
    }
    all.push(level = next);
  }
  return all;
}

/** `body` is engine/assets/people.body. */
export function testLooks(body: Uint8Array<ArrayBuffer>): Uint8Array {
  const from = new DataView(body.buffer, body.byteOffset);
  const [count, corners] = [from.getUint32(0, true), from.getUint32(4, true)];
  // The body, then two square cards in front of each eye: one of lashes and one of the eye itself.
  const cards = 4;
  const vertices = new Uint8Array((count + cards * 4) * 48);
  const to = new DataView(vertices.buffer);
  const normal = (i: number, k: number) => to.getFloat32(i * 48 + 16 + k * 4, true);
  const finish = (i: number, u: number, v: number) => {
    // The texture runs along x, as far as the surface lets it.
    const [x, y, z] = [0, 1, 2].map((k) => normal(i, k));
    const along = Math.abs(x) < 0.95 ? [1 - x * x, -x * y, -x * z] : [-z * x, -z * y, 1 - z * z];
    const long = Math.hypot(...along);
    along.forEach((a, k) => to.setInt8(i * 48 + 32 + k, Math.round(a / long * 127)));
    to.setInt8(i * 48 + 35, 127);
    to.setFloat32(i * 48 + 36, u, true);
    to.setFloat32(i * 48 + 40, v, true);
  };
  const joints: boolean[] = [];
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 32;
    vertices.set(body.subarray(at, at + 32), i * 48);
    joints.push(body[at + 31] !== 0);
    vertices[i * 48 + 31] = Math.max(0, 255 - body[at + 28] - body[at + 29] - body[at + 30]);
    finish(i, from.getFloat32(at, true) * 4, -from.getFloat32(at + 4, true) * 4);
  }
  const lists: number[][] = [[], [], [], []];
  for (let t = 0; t < corners; t += 3) {
    const three = [0, 1, 2].map((k) => from.getUint32(8 + count * 32 + (t + k) * 4, true));
    // A corner belongs to one material, so the colour of the first one decides.
    lists[joints[three[0]] ? 1 : 0].push(...three);
  }
  for (let c = 0; c < cards; c++) {
    const wet = c >= 2;
    for (let k = 0; k < 4; k++) {
      const [x, y] = [k & 1, k >> 1];
      const i = count + c * 4 + k;
      const place = [(c & 1 ? 0.035 : -0.035) + (x - 0.5) * 0.05, 1.70 + (y - 0.5) * 0.03 + (wet ? 0 : 0.03), 0.125];
      place.forEach((p, a) => to.setFloat32(i * 48 + a * 4, p, true));
      to.setUint8(i * 48 + 12, HEAD);
      to.setFloat32(i * 48 + 24, 1, true);
      to.setUint8(i * 48 + 28, 255);
      finish(i, x, 1 - y);
    }
    lists[wet ? 3 : 2].push(...[0, 1, 3, 0, 3, 2].map((k) => count + c * 4 + k));
  }

  // Triangles whose corners disagree would share a corner between two materials: give those corners a copy.
  const owner = new Map<number, number>();
  const copies: Uint8Array[] = [];
  const total = () => vertices.length / 48 + copies.length;
  for (const [m, list] of lists.entries()) {
    const mine = new Map<number, number>();
    for (const [at, i] of list.entries()) {
      if (!owner.has(i)) owner.set(i, m);
      if (owner.get(i) === m) continue;
      if (!mine.has(i)) {
        mine.set(i, total());
        copies.push(vertices.slice(i * 48, i * 48 + 48));
      }
      list[at] = mine.get(i)!;
    }
  }

  const words = (list: number[]) => new Uint8Array(new Uint32Array(list).buffer);
  const kinds = [0, 0, 1, 2];
  let first = 0;
  const parts = lists.flatMap((list, m) => {
    const part = [first, list.length, m, kinds[m]];
    first += list.length;
    return part;
  });
  const images = MATERIALS.flatMap((m) => m.flatMap(picture));
  const blocks: Uint8Array[][] = [[words([0, 4, 0, 0, 0, 2, 0, 0])], [words(parts)], [vertices, ...copies], [words(lists.flat())], images];
  const length = (block: Uint8Array[]) => block.reduce((sum, b) => sum + b.length, 0);
  const starts: number[] = [];
  let at = 64;
  for (const block of blocks) {
    starts.push(at);
    at = Math.ceil((at + length(block)) / 16) * 16;
  }
  const out = new Uint8Array(at);
  const mips = Math.log2(SIZE) + 1;
  out.set(words([0x4b4f4f4c, 1, 2, 4, 4, total(), first, MATERIALS.length * 3, SIZE, mips, ...starts, 0]));
  blocks.forEach((block, i) => {
    let spot = starts[i];
    for (const b of block) out.set(b, spot), spot += b.length;
  });
  return out;
}
