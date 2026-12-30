// Draws our own carpets, runners, damask and doormat, and writes their maps next to the other materials.
//
//   deno run -A tools/assets/textiles.ts            every design
//   deno run -A tools/assets/textiles.ts persian    one of them, with a flat picture of the design in out/textiles/
//
// A rug is the same in its four quarters, so only one is drawn. It fills two layers, so that a knot is about two
// texels: layer `a` goes from the middle to halfway along the length, `b` from there to the short end. Both have a
// margin of 16 texels that repeats what lies beyond, or the edges would bleed into each other from afar.
import { dirname, join } from "node:path/posix";
import {
  abs, arc, atan2, bezier, clamp, cloud, cos, exp, floor, hypot, Loom, luck, max, min, mix, mod, type P, PI, png, round, sin,
  smooth, spiral, TURN, walk, weave,
} from "./loom.ts";

const root = dirname(dirname(dirname(new URL(import.meta.url).pathname)));
const folder = join(root, "engine/assets/materials");

/** Numbers the dyes of a design and keeps their colours in the same order. */
function dyeBook<K extends string>(colors: Record<K, number>): { id: Record<K, number>; dyes: number[] } {
  const names = Object.keys(colors) as K[];
  return { id: Object.fromEntries(names.map((n, i) => [n, i])) as Record<K, number>, dyes: names.map((n) => colors[n]) };
}

// Ornament shared by the designs. Dyes go from the outline inwards.

/** A flower seen from above. */
function blossom(l: Loom, x: number, y: number, r: number, turn: number, petals: number, [line, outer, inner, ring, heart]: number[]) {
  const knot = l.kx / r;
  l.disc(x, y, r, turn, (d, a) => {
    const lobe = abs(cos(a * petals / 2)) ** 0.55;
    const edge = 0.74 + 0.26 * lobe;
    if (d > edge) return -1;
    if (d > edge - knot * 0.95) return line;
    if (d < 0.17) return heart;
    if (d < 0.17 + knot * 0.9) return line;
    if (d < 0.36) return ring;
    const between = abs(sin(a * petals / 2 + PI / 2)) < 0.16;
    if (between && d < 0.8) return line;
    return d > 0.40 + 0.26 * lobe ? outer : inner;
  });
}

/** A lotus palmette: three fans of petals inside each other, opening towards `turn`, with two curled sepals. */
function palmette(l: Loom, x: number, y: number, size: number, turn: number, dyes: number[], leaf: number[]) {
  const [line, outer, middle, inner, heart, light] = dyes;
  for (const side of [-1, 1]) {
    pointed(l, arc([x, y], turn + side * 1.9, size * 0.62, side * -2.3), size * 0.13, leaf);
  }
  const base: P = [x - cos(turn) * size * 0.30, y - sin(turn) * size * 0.30];
  const fan = (scale: number, petals: number, fill: (r: number, a: number, lobe: number) => number) => {
    const reach = size * scale;
    const knot = l.kx / reach;
    l.disc(base[0], base[1], reach, turn, (d, a) => {
      const open = abs(a) / 2.0;
      if (open > 1) return -1;
      const lobe = abs(cos(a * petals / 2)) ** 0.5;
      const edge = (1 - 0.52 * open ** 1.7) * (0.84 + 0.16 * lobe);
      if (d > edge) return -1;
      if (d > edge - knot || (lobe < 0.35 && d > edge * 0.62)) return line;
      return fill(d / edge, a, lobe);
    });
  };
  fan(1.30, 13, (r, _a, lobe) => r > 0.88 && lobe > 0.6 ? light : outer);
  fan(0.98, 9, (r) => r > 0.86 ? light : middle);
  fan(0.70, 7, (r) => r > 0.80 ? outer : inner);
  blossom(l, x + cos(turn) * size * 0.02, y + sin(turn) * size * 0.02, size * 0.24, turn, 5, [line, light, light, heart, line]);
}

/** A leaf that follows a curve: outline, body, lit half, vein. `teeth` cuts its edge. */
function pointed(l: Loom, curve: P[], half: number, [line, body, light, vein]: number[], teeth = 0) {
  l.along(curve, half * 1.1 + l.kx, (s, d) => {
    const cut = teeth ? 0.80 + 0.20 * abs(sin(PI * (s * teeth - abs(d) / half * 0.7))) : 1;
    const wide = half * sin(PI * clamp(s) ** 0.72) ** 0.8 * cut;
    const left = wide - abs(d);
    if (left < 0) return -1;
    if (left < l.kx * 0.9) return line;
    if (abs(d) < l.kx * 0.55 && s < 0.85 && half > l.kx * 3) return vein;
    return d > 0 ? light : body;
  });
}

function stem(l: Loom, curve: P[], half: number, dye: number, line = -1) {
  if (line >= 0) l.along(curve, half + l.kx, () => line);
  l.along(curve, half, () => dye);
}

/** Leaves on both sides of a stem, bending with it. */
function leaves(l: Loom, curve: P[], count: number, size: number, dyes: number[], from = 0.08, to = 0.86) {
  for (let i = 0; i < count; i++) {
    const p = walk(curve, mix(from, to, (i + 0.5) / count));
    const side = i % 2 ? 1 : -1;
    pointed(l, arc([p.x, p.y], p.angle + side * 0.95, size * (1.1 - 0.35 * i / count), side * -0.9), size * 0.17, dyes);
  }
}

/** Four stripes round a rug: calls `place` at even steps from the middle of each side to the corner. */
function around(hx: number, hy: number, inset: number, step: number, place: (x: number, y: number, out: number, k: number, last: number) => void) {
  const [x, y] = [hx - inset, hy - inset];
  const [nx, ny] = [round(x / step), round(y / step)];
  for (let k = 0; k < nx; k++) place(x * k / nx, y, PI / 2, k, nx);
  for (let k = 0; k < ny; k++) place(x, y * k / ny, 0, k, ny);
  place(x, y, PI / 4, -1, -1);
}

/** Signed distance to an ellipse, nearly: below 0 inside. */
function oval(x: number, y: number, a: number, b: number): number {
  const k = hypot(x / a, y / b);
  return k * (k - 1) / max(hypot(x / (a * a), y / (b * b)), 1e-6);
}

/** Distance to the edge of a scalloped oval, below 0 inside. */
function scalloped(x: number, y: number, a: number, b: number, lobes: number, depth: number): number {
  const t = atan2(y / b, x / a);
  const edge = 1 - depth + depth * abs(cos(t * lobes / 2)) ** 0.6 + 0.10 * abs(sin(t)) ** 12;
  return (hypot(x / a, y / b) - edge) * (a + b) / 2;
}

// Weaving.

interface Rug { name: string; about: string; loom: Loom; dyes: number[]; seed: number; age: number; pile: number; bands: number }

const MARGIN = 16;
const INNER = 1024 - 2 * MARGIN;
const HALF_KNOTS = INNER / 2;

/** A loom for one quarter of a rug, `hx` by `hy` metres, with its margins. */
function quarter(hx: number, hy: number): Loom {
  const [kx, ky] = [hx / HALF_KNOTS, hy / (HALF_KNOTS * 2)];
  return new Loom(HALF_KNOTS + MARGIN, HALF_KNOTS * 2 + MARGIN, kx, ky, -kx * MARGIN / 2, -ky * MARGIN / 2);
}

/** The threads around knot (i, j), at texel (x, y): how bright, how high. Wool is dyed in batches, so each batch of
 * yarn leaves bands across the rug (`abrash`), and every colour changes at its own places. */
function wool(dye: number, i: number, j: number, x: number, y: number, seed: number, age: number, bands: number) {
  const batch = (cloud(j / 34 + dye * 7.3, dye * 3.1, seed) - 0.5) * bands + (luck(floor((j + 6 * cloud(i / 60, j / 40, seed + 3)) / 9), dye, seed + 1) - 0.5) * 0.09;
  const own = (luck(i, j, seed + 2) - 0.5) * 0.17;
  const fibre = (luck(x, y, seed + 4) - 0.5) * 0.24;
  // Pile leans in patches, and lies lower where people walk.
  const lean = (cloud(i / 46, j / 60, seed + 5) - 0.5) * 0.12 + (cloud(i / 11, j / 13, seed + 6) - 0.5) * 0.07;
  const trodden = age * smooth(0.52, 0.85, 0.65 * cloud(i / 120, j / 150, seed + 7) + 0.35 * cloud(i / 24, j / 28, seed + 8));
  // Runners repeat, so bands and patches of this length would show a join.
  const fade = bands ? 1 : 0;
  const between = (y & 1 ? 0.10 : 0) + (x & 1 ? 0.05 : 0);
  const height = clamp(0.72 + (luck(i, j, seed + 9) - 0.5) * 0.34 + (luck(x, y, seed + 10) - 0.5) * 0.46 - between - trodden * 0.20);
  return {
    shade: 0.98 + batch * fade + own + fibre * 0.8 + lean * fade + trodden * 0.17 * fade + (height - 0.66) * 0.30,
    height,
    rough: clamp(0.78 - trodden * 0.35 + (luck(x, y, seed + 11) - 0.5) * 0.35),
  };
}

/** The knot whose wool shows at texel (x, y). Cut pile splays, so fibres cross into the next colour and no edge is a
 * clean step. `far` is how many texels they reach. */
function splayed(x: number, y: number, seed: number, far: number): [number, number] {
  const tuft = (n: number) => (cloud(x / 2.3, y / 2.3, seed + n) - 0.5) * 1.5 + (luck(x, y, seed + n + 1) - 0.5);
  return [floor((x + tuft(20) * far) / 2), floor((y + tuft(24) * far) / 2)];
}

async function finishRug(r: Rug): Promise<number> {
  const l = r.loom;
  let bytes = 0;
  for (const [part, first] of [["a", 0], ["b", HALF_KNOTS]] as const) {
    bytes += await weave(folder, {
      name: `${r.name}_${part}`,
      about: r.about,
      dyes: r.dyes,
      relief: 0.75,
      texel: (x, y) => {
        let [i, j] = splayed(x, y + first * 2, r.seed, r.pile);
        // The middle lines are mirrors.
        [i, j] = [clamp(i, 0, l.columns - 1), clamp(j, 0, l.rows - 1)];
        if (i < MARGIN / 2) i = MARGIN - 1 - i;
        if (j < MARGIN / 2) j = MARGIN - 1 - j;
        const dye = l.cells[j * l.columns + i];
        return { dye, ...wool(dye, i, j, x, y + first * 2, r.seed, r.age, r.bands) };
      },
    });
  }
  return bytes;
}

/** The whole design as a flat picture, to judge the drawing without the wool. */
async function flat(name: string, l: Loom, dyes: number[], mirrored: boolean) {
  const m = mirrored ? MARGIN / 2 : 0;
  const [w, h] = [l.columns - 2 * m, l.rows - 2 * m];
  const [fw, fh] = mirrored ? [w * 2, h * 2] : [w, h];
  const out = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const i = mirrored ? (x < w ? w - 1 - x : x - w) : x;
      const j = mirrored ? (y < h ? h - 1 - y : y - h) : y;
      out[y * fw + x] = l.cells[(j + m) * l.columns + i + m];
    }
  }
  await Deno.mkdir(join(root, "out/textiles"), { recursive: true });
  await Deno.writeFile(join(root, "out/textiles", `${name}.png`), await png(out, dyes.map((c) => [c >> 16, (c >> 8) & 255, c & 255]), fw, fh));
}

// 1. Persian: a lobed medallion on a madder field of spiralling vines, corner pieces, a deep blue border.

function persian(): Rug {
  const { id: c, dyes } = dyeBook({
    line: 0x2a1c1a, red: 0x6f2f29, rose: 0x9a6151, blush: 0xbd977f, blue: 0x262e41, mid: 0x4a5f74,
    sky: 0x84979a, ivory: 0xcdbd98, cream: 0xbca67c, camel: 0xa67c4c, gold: 0xb8934f, olive: 0x66683f, moss: 0x8a8a5a,
    brown: 0x55382a, end: 0xb9a986,
  });
  const [hx, hy] = [1.0, 1.5];
  const l = quarter(hx, hy);
  const edge = (x: number, y: number) => min(hx - x, hy - y);
  /** How far a spot is from the middle of its own side, for stripes that must meet at the corner. */
  const run = (x: number, y: number) => hx - x < hy - y ? y : x;
  const palettes = [
    [c.line, c.rose, c.ivory, c.blue, c.gold, c.cream], [c.line, c.sky, c.red, c.ivory, c.rose, c.ivory],
    [c.line, c.camel, c.blue, c.rose, c.ivory, c.cream], [c.line, c.ivory, c.rose, c.olive, c.gold, c.blush],
  ];
  const flowers = [
    [c.line, c.ivory, c.rose, c.gold, c.red], [c.line, c.rose, c.blush, c.ivory, c.blue], [c.line, c.sky, c.ivory, c.rose, c.gold],
    [c.line, c.gold, c.cream, c.red, c.ivory], [c.line, c.blush, c.rose, c.blue, c.ivory],
  ];
  const green = [c.line, c.olive, c.moss, c.line], teal = [c.line, c.mid, c.sky, c.line], warm = [c.line, c.camel, c.gold, c.line];

  // Ground of every band.
  const stripes: [number, number][] = [
    [0.012, c.brown], [0.022, c.blue], [0.026, c.ivory], [0.068, c.rose], [0.072, c.ivory], [0.082, -2], [0.086, c.line],
    [0.300, c.blue], [0.304, c.line], [0.314, -2], [0.318, c.ivory], [0.358, c.camel], [0.362, c.ivory], [0.370, c.blue], [0.374, c.line],
  ];
  const FIELD = 0.374;
  const [fx, fy] = [hx - FIELD, hy - FIELD];
  l.all((x, y) => {
    if (hy - y < 0.014) return c.end;
    const e = edge(x, y);
    for (const [to, dye] of stripes) {
      if (e < to) return dye === -2 ? [c.ivory, c.red, c.blue, c.gold][floor((run(x, y) + e * 1.6) / 0.0085) & 3] : dye;
    }
    return c.red;
  });

  const medallion = (x: number, y: number) => scalloped(x, y, 0.335, 0.50, 16, 0.12);
  const corner = (x: number, y: number) => scalloped(fx - x, fy - y, 0.47, 0.60, 16, 0.12);
  const field = (x: number, y: number) => x < fx && y < fy;

  // The field: vines in spirals, each turning against its neighbours.
  l.clip = field;
  const R = 0.118;
  for (let row = 0; row < 12; row++) {
    for (let col = -1; col < 6; col++) {
      const [x, y] = [(col + (row % 2) / 2) * R * 1.92, row * R * 1.12];
      if (x > fx + R || y > fy + R || medallion(x, y) < -0.09 || corner(x, y) < -0.09) continue;
      const way = (row + col) % 2 ? 1 : -1;
      const n = mod(row * 3 + col, 20);
      const s = spiral(x, y, R, (row * 1.7 + col * 2.3), way * 1.55, 0.10);
      stem(l, s, 0.0019, n % 3 ? c.gold : c.cream);
      leaves(l, s, 11, 0.036, n % 2 ? green : teal);
      for (const [t, r] of [[0.02, 0.0225], [0.36, 0.0175], [0.63, 0.015]]) {
        const p = walk(s, t);
        blossom(l, p.x, p.y, r, p.angle, r > 0.02 ? 8 : 6, flowers[(n + floor(t * 9)) % flowers.length]);
      }
      const p = walk(s, 0.99);
      palmette(l, p.x, p.y, 0.036, p.angle, palettes[n % palettes.length], green);
    }
  }
  l.fillGaps([c.red], field, 0.0098, (x, y, room, n) => sprig(x, y, room, n), 6);

  // Corner pieces and the medallion lie on top, in the same shape.
  l.clip = undefined;
  const plate = (inside: (x: number, y: number) => number, grounds: [number, number][]) =>
    l.all((x, y) => {
      if (!field(x, y)) return -1;
      const d = inside(x, y);
      for (let i = grounds.length - 1; i >= 0; i--) if (d < -grounds[i][0]) return grounds[i][1];
      return -1;
    });
  plate(corner, [[0, c.line], [0.003, c.ivory], [0.009, c.line], [0.012, c.blue]]);
  // A small crown and a pendant on the long axis carry the eye from the medallion to the border.
  l.along([[0, 0.45], [0, 0.63]], 0.01, () => c.line);
  l.disc(0, 0.655, 0.105, PI / 2, (r, a) => {
    const e = (0.74 + 0.26 * abs(cos(a * 4)) ** 0.6) * (1 - 0.25 * abs(sin(a)));
    return r > e ? -1 : r > e - 0.03 ? c.line : r > e - 0.10 ? c.ivory : r > e - 0.13 ? c.line : c.blue;
  });
  palmette(l, 0, 0.655, 0.045, PI / 2, palettes[1], warm);
  for (const turn of [0.35, -0.55]) pointed(l, arc([0.052, 0.655], turn + PI / 2, 0.05, 0.5), 0.0085, green);
  palmette(l, 0, 0.785, 0.040, PI / 2, palettes[0], green);
  plate(medallion, [[0, c.line], [0.003, c.ivory], [0.010, c.line], [0.013, c.blue], [0.105, c.line], [0.108, c.gold], [0.114, c.line], [0.117, c.ivory], [0.225, c.line], [0.228, c.rose]]);

  // Corner piece: palmettes on its diagonal, vines beside them.
  l.clip = (x, y) => field(x, y) && corner(x, y) < -0.014;
  palmette(l, fx - 0.075, fy - 0.095, 0.062, -2.2, palettes[1], warm);
  palmette(l, fx - 0.205, fy - 0.265, 0.060, -2.2, palettes[2], green);
  for (const [x, y, r, a, t] of [[0.26, 0.085, 0.082, 1.0, 1.4], [0.09, 0.30, 0.088, 0.4, -1.4], [0.40, 0.055, 0.050, 0.8, 1.2], [0.052, 0.47, 0.055, 2.0, -1.2]]) {
    const s = spiral(fx - x, fy - y, r, a, t, 0.1);
    stem(l, s, 0.0019, c.camel);
    leaves(l, s, 9, 0.034, green);
    const p = walk(s, 0.99);
    blossom(l, p.x, p.y, r * 0.30, p.angle, 8, flowers[round(r * 500) % 5]);
    const q = walk(s, 0.3);
    blossom(l, q.x, q.y, 0.016, q.angle, 6, flowers[1]);
  }
  l.fillGaps([c.blue], () => true, 0.0098, (x, y, room, n) => sprig(x, y, room, n + 2), 6);

  // Medallion: a ring of flowers on blue, a ring of split leaves on ivory, a rose heart.
  l.clip = (x, y) => medallion(x, y) < -0.014;
  const ring = (k: number, n: number, share: number) => {
    const t = k / n * TURN;
    return [cos(t) * 0.335 * share, sin(t) * 0.50 * share, atan2(sin(t) / 0.50, cos(t) / 0.335)] as const;
  };
  stem(l, Array.from({ length: 121 }, (_, i): P => {
    const [x, y] = ring(i, 120, 0.775 + 0.055 * sin(i / 120 * TURN * 8));
    return [x, y];
  }), 0.0019, c.gold);
  for (let k = -1; k < 6; k++) {
    const [x, y, a] = ring(k, 16, 0.775);
    if (k % 2) blossom(l, x, y, 0.026, a, 8, flowers[mod(k, 5)]);
    else palmette(l, x, y, 0.036, a, palettes[mod(k / 2, 3) ? 0 : 3], green);
    const [ux, uy, ua] = ring(k + 0.5, 16, 0.775);
    for (const side of [-1, 1]) pointed(l, arc([ux, uy], ua + side * 1.3, 0.042, side * -1.2), 0.0075, k % 2 ? green : warm);
  }
  for (let k = -1; k < 5; k++) {
    const [x, y, a] = ring(k + 0.5, 12, 0.44);
    for (const side of [-1, 1]) pointed(l, arc([x, y], a + side * 0.5, 0.085, side * 1.5), 0.0125, side > 0 ? [c.line, c.red, c.rose, c.line] : [c.line, c.mid, c.sky, c.line], 5);
    const [fx2, fy2, fa] = ring(k, 12, 0.49);
    blossom(l, fx2, fy2, 0.022, fa, 6, [c.line, c.red, c.rose, c.gold, c.blue]);
  }
  for (let k = 0; k < 3; k++) pointed(l, arc([0, 0], k * PI / 4 + 0.001, 0.115, 0), 0.018, [c.line, c.olive, c.moss, c.line], 4);
  blossom(l, 0, 0, 0.066, 0, 12, [c.line, c.blue, c.sky, c.ivory, c.red]);
  l.fillGaps([c.blue, c.ivory, c.rose], (x, y) => medallion(x, y) < -0.018, 0.0098, (x, y, room, n) => sprig(x, y, room, n + 1), 5);
  l.clip = undefined;

  /** Small things for the gaps: a bud with two leaves, a star flower, or a dot where there is no room. */
  function sprig(x: number, y: number, room: number, n: number) {
    const a = luck(n, 5, 31) * TURN;
    if (room < 0.0112) return blossom(l, x, y, room * 0.72, a, 4, [c.line, c.gold, c.cream, c.gold, c.line]);
    if (n % 3 === 0) return blossom(l, x, y, min(room * 0.86, 0.017), a, 5, flowers[n % 5]);
    const size = min(room * 0.9, 0.022);
    for (const side of [-1, 1]) pointed(l, arc([x - cos(a) * size * 0.5, y - sin(a) * size * 0.5], a + side * 0.9, size * 1.4, side * -0.7), size * 0.24, n % 2 ? green : teal);
    blossom(l, x + cos(a) * size * 0.35, y + sin(a) * size * 0.35, size * 0.5, a, 5, flowers[(n >> 1) % 5]);
  }

  // The main border: palmettes facing in and out by turns, on a vine that meets under the corner palmette.
  const MID = 0.193;
  const inBorder = (x: number, y: number) => edge(x, y) > 0.088 && edge(x, y) < 0.298;
  l.clip = inBorder;
  const STEP = 0.155;
  for (const upright of [true, false]) {
    const long = (upright ? hy : hx) - MID, across = (upright ? hx : hy) - MID;
    const n = round(long / STEP);
    const at = (t: number, off: number): P => upright ? [across + off, t] : [t, across + off];
    const vine = Array.from({ length: n * 14 + 15 }, (_, i): P => {
      const t = (i - 14) / 14;
      return at(t * long / n, 0.062 * sin(t * PI));
    });
    stem(l, vine, 0.0023, c.gold);
    for (let k = -1; k < n; k++) {
      // Each crest of the vine carries a flower, a pair of long leaves and two tendrils.
      const s = k % 2 ? -1 : 1;
      const [x, y] = at((k + 0.5) * long / n, 0.056 * s);
      const inward = upright ? (s > 0 ? PI : 0) : (s > 0 ? -PI / 2 : PI / 2);
      for (const side of [-1, 1]) {
        pointed(l, arc([x, y], inward + side * 0.75, 0.098, side * 1.15), 0.0125, side > 0 ? green : [c.line, c.rose, c.blush, c.line], 6);
        const curl = spiral(x + cos(inward + side * 1.75) * 0.044, y + sin(inward + side * 1.75) * 0.044, 0.021, inward, side * 1.1, 0.2);
        stem(l, curl, 0.0016, c.camel);
      }
      blossom(l, x, y, 0.030, inward, 8, flowers[mod(k * 2 + (upright ? 0 : 1), 5)]);
    }
    for (let k = 0; k < n; k++) {
      const [x, y] = at(k * long / n, 0);
      palmette(l, x, y, 0.052, (upright ? 0 : PI / 2) + (k % 2 ? PI : 0), palettes[k % 4], green);
    }
  }
  palmette(l, hx - MID, hy - MID, 0.068, PI / 4, palettes[1], warm);
  l.fillGaps([c.blue], inBorder, 0.0098, (x, y, room, n) => sprig(x, y, room, n), 6);

  // Guards: a flower and a leaf by turns.
  for (const [inset, ground, seed] of [[0.047, c.rose, 0], [0.338, c.camel, 1]]) {
    l.clip = undefined;
    around(hx, hy, inset, 0.038, (x, y, out, k) => {
      const along = out + PI / 2;
      if (k < 0 || k % 2 === 0) return blossom(l, x, y, 0.0145, out, 8, seed ? [c.line, c.ivory, c.blush, c.red, c.gold] : [c.line, c.ivory, c.sky, c.blue, c.gold]);
      for (const side of [0, PI]) pointed(l, arc([x, y], along + side + 0.55, 0.019, -1.1), 0.0048, [c.line, seed ? c.blue : c.olive, seed ? c.mid : c.moss, c.line]);
      blossom(l, x, y, 0.0075, out, 4, [c.line, c.red, c.red, c.ivory, c.ivory]);
    });
    l.fillGaps([ground], (x, y) => abs(edge(x, y) - inset) < 0.021, 0.0062, (x, y, room) => l.disc(x, y, room * 0.6, 0, () => seed ? c.red : c.blue), 1);
  }
  return { name: "rug_persian", about: "knotted wool rug with a medallion, one quarter, 2.0 x 3.0 m in all", loom: l, dyes, seed: 11, age: 0.8, pile: 1.1, bands: 0.34 };
}

// 2. French: shaded flowers and gilt leaves, as if painted, on quiet grounds.

/** A curling leaf with lobes cut slantwise, lit from one side. `tones` run from dark to light. */
function acanthus(l: Loom, curve: P[], half: number, lobes: number, tones: number[], taper = 0.9) {
  l.along(curve, half * 1.05, (s, d) => {
    const side = abs(d) / half;
    const q = s * lobes - side * 0.55;
    const f = q - floor(q);
    const wide = half * (0.50 + 0.50 * sin(PI * clamp(f)) ** 0.55) * min(1, s * 9 + 0.3) * (1 - s ** 1.6 * taper);
    const left = wide - abs(d);
    if (left < 0) return -1;
    if (left < l.kx * 0.9) return tones[0];
    if (abs(d) < l.kx * (s < 0.7 ? 1.1 : 0.6)) return tones[3];
    const light = (d > 0 ? 0.60 : 0.30) + 0.50 * (f - 0.45) + 0.22 * (side - 0.4);
    return tones[clamp(floor(light * 4 + hatch(s * 300, d / l.kx)), 0, 3)];
  });
}

/** Weavers blend two tones by mixing their knots along the line between them. */
const hatch = (a: number, b: number) => (luck(round(a), round(b), 91) - 0.5) * 1.1;

/** A leaf scroll: it rolls up round a small flower. */
function scroll(l: Loom, x: number, y: number, radius: number, from: number, turns: number, half: number, tones: number[], eye: number[]) {
  const s = spiral(x, y, radius, from, turns, 0.25);
  acanthus(l, s, half, round(abs(turns) * 9 + 2), tones, 0.75);
  const way = Math.sign(turns);
  for (const t of [0.12, 0.38]) {
    // Side leaves leave the outer edge and bend back.
    const p = walk(s, t);
    acanthus(l, arc([p.x, p.y], p.angle - way * 0.5, radius * 0.85, way * -1.5), half * 0.62, 5, tones);
  }
  rose(l, x, y, radius * 0.36, from, eye);
}

/** A cabbage rose: rings of petals, each pale at its rim and dark where the next one covers it. */
function rose(l: Loom, x: number, y: number, r: number, turn: number, tones: number[]) {
  const rings = [1, 0.76, 0.52, 0.30, 0];
  const count = [5, 5, 4, 3];
  l.disc(x, y, r, 0, (d, a) => {
    for (let k = 3; k >= 0; k--) {
      const t = a - turn - k * 0.75;
      const lobe = abs(cos(t * count[k] / 2)) ** 0.6;
      const edge = rings[k] * (0.82 + 0.18 * lobe);
      if (d > edge) continue;
      const out = clamp((d - rings[k + 1]) / (edge - rings[k + 1]));
      if (lobe < 0.33) return tones[0];
      const light = out * 0.75 + 0.26 * cos(a - 2.3) + 0.10;
      return tones[clamp(floor(light * 4 + hatch(a * d * 30, d * 24) * 0.7), k === 0 && out < 0.3 ? 0 : 1 - (out < 0.2 ? 1 : 0), 3)];
    }
    return -1;
  });
}

/** A flower with separate shaded petals. */
function daisy(l: Loom, x: number, y: number, r: number, turn: number, petals: number, tones: number[], heart: number[]) {
  l.disc(x, y, r, turn, (d, a) => {
    const lobe = abs(cos(a * petals / 2));
    if (d < 0.26) return heart[d < 0.13 ? 1 : 0];
    if (d > 0.55 + 0.45 * lobe ** 0.6) return -1;
    if (lobe < 0.36) return tones[0];
    return tones[clamp(floor((d * 0.9 + 0.2 * sin(a * petals) - 0.05) * 4), 1, 3)];
  });
}

function french(): Rug {
  const { id: c, dyes } = dyeBook({
    dark: 0x32271f, g0: 0x59432a, g1: 0x86693f, g2: 0xad9060, g3: 0xcdb98a, r0: 0x5c2c2d, r1: 0x8d4c47, r2: 0xb27a6c, r3: 0xd3ac98,
    v0: 0x3b4132, v1: 0x5d6648, v2: 0x858a64, v3: 0xaaaa84, b0: 0x3d4b55, b1: 0x64777e, b2: 0x93a2a0, w0: 0x9c8a6c, w1: 0xb9a884, w2: 0xd8caac, w3: 0xad9b77,
    band: 0x586a66, heart: 0x6d3f3b, tan: 0xb7a683,
  });
  const gold = [c.g0, c.g1, c.g2, c.g3], pink = [c.r0, c.r1, c.r2, c.r3], green = [c.v0, c.v1, c.v2, c.v3];
  const blue = [c.b0, c.b0, c.b1, c.b2], white = [c.w0, c.w0, c.w1, c.w2];
  const leaf = [c.v0, c.v1, c.v2, c.v0], pale = [c.v0, c.v2, c.v3, c.v1];
  const [hx, hy] = [1.5, 2.0];
  const l = quarter(hx, hy);
  const edge = (x: number, y: number) => min(hx - x, hy - y);
  const FIELD = 0.545;
  const [fx, fy] = [hx - FIELD, hy - FIELD];
  const [A, B] = [0.54, 0.74];

  const stripes: [number, number][] = [
    [0.014, c.g0], [0.052, c.dark], [0.058, c.g2], [0.064, c.g0], [0.122, c.heart], [0.128, c.g0], [0.134, c.g3], [0.140, c.g1], [0.146, c.dark],
    [0.446, c.band], [0.452, c.dark], [0.458, c.g1], [0.464, c.g3], [0.470, c.g0], [0.524, c.b0], [0.530, c.g0], [0.537, c.g3], [0.545, c.g1],
  ];
  l.all((x, y) => {
    const e = edge(x, y);
    for (const [to, dye] of stripes) if (e < to) return dye;
    // The field, with the frame of the medallion.
    const d = -oval(x, y, A, B);
    const rings: [number, number][] = [
      [0, c.w1], [0.006, c.g0], [0.012, c.g3], [0.034, c.g1], [0.040, c.g0], [0.150, c.w2], [0.155, c.g0], [0.165, c.g2], [0.170, c.g0],
    ];
    for (const [to, dye] of rings) {
      if (d >= to) continue;
      if (dye !== c.w1) return dye;
      // A trellis in nearly the same colour keeps the plain ground alive.
      const [p, q] = [mod(x / 0.0955 + y / 0.1335, 1), mod(x / 0.0955 - y / 0.1335, 1)];
      const node = min(hypot(min(p, 1 - p), min(q, 1 - q)), 9);
      const eye = hypot(p - 0.5, q - 0.5) * (1 + 0.25 * cos(4 * atan2(q - 0.5, p - 0.5)));
      return node < 0.10 || min(p, 1 - p, q, 1 - q) < 0.035 || (eye < 0.20 && eye > 0.09) ? c.w3 : c.w1;
    }
    return c.heart;
  });

  // Outer border: a gilt row of leaves and beads.
  around(hx, hy, 0.093, 0.068, (x, y, out, k) => {
    if (k < 0) return daisy(l, x, y, 0.030, out, 8, gold, [c.r1, c.g3]);
    const t = out + PI / 2;
    acanthus(l, arc([x + cos(out) * 0.024, y + sin(out) * 0.024], out + PI, 0.05, 0), 0.021, 3, gold, 0.8);
    if (k > 0) l.disc(x - cos(t) * 0.034, y - sin(t) * 0.034, 0.009, 0, (r) => r > 0.65 ? c.g0 : c.g3);
    else l.disc(x + cos(t) * 0.034, y + sin(t) * 0.034, 0.009, 0, (r) => r > 0.65 ? c.g0 : c.g3);
  });

  // Main border: a garland that sways round a gilt ribbon, with a rosette in each corner.
  const MID = 0.296;
  for (const upright of [true, false]) {
    const long = (upright ? hy : hx) - MID, across = (upright ? hx : hy) - MID;
    const n = 2 * round(long / 0.42) + 1;
    const at = (t: number, off: number): P => upright ? [across + off, t * long / n] : [t * long / n, across + off];
    const wave = (sway: number, from = -1) => Array.from({ length: (n - from) * 16 + 1 }, (_, i): P => {
      const t = from + i / 16;
      return at(t, sway * cos(t * PI));
    });
    l.clip = (x, y) => edge(x, y) > 0.148 && edge(x, y) < 0.444;
    const ribbon = wave(-0.082);
    l.along(ribbon, 0.0125, (s, d) => abs(d) > 0.0095 ? c.g0 : (d + 0.02 * sin(s * n * 26)) > 0 ? c.g3 : c.g2);
    const vine = wave(0.078);
    stem(l, vine, 0.0035, c.v1, c.v0);
    leaves(l, vine, (n + 1) * 14, 0.058, leaf, 0, 1);
    leaves(l, vine, (n + 1) * 7, 0.075, pale, 0.02, 1);
    for (let k = -1; k < n; k++) {
      // Large roses on the crests, small flowers between them.
      for (const [t, kind] of [[0.30, 1], [0.70, 2], [0.5, 3], [0.17, 4], [0.83, 5]]) {
        const [x, y] = at(k + t, 0.078 * cos((k + t) * PI) + (kind > 3 ? 0.024 : kind === 3 ? 0 : 0.012 * (kind - 1.5)));
        const turn = luck(k, kind, upright ? 3 : 4) * TURN;
        if (kind === 3) daisy(l, x, y, 0.034, turn, 6, k % 2 ? blue : white, [c.g1, c.g3]);
        else if (kind > 3) daisy(l, x, y, 0.017, turn, 5, kind === 4 ? blue : pink, [c.g1, c.g3]);
        else daisy(l, x, y, 0.028, turn, 5, kind === 1 ? white : pink, [c.g1, c.g3]);
      }
      const [x, y] = at(k, 0.078 * cos(k * PI));
      rose(l, x, y, 0.052, luck(k, 1, 9) * TURN, pink);
      if (k >= 0) {
        // Where ribbon and garland cross, a tie.
        const [tx, ty] = at(k, -0.082 * cos(k * PI));
        daisy(l, tx, ty, 0.027, 0, 8, gold, [c.r1, c.g3]);
        for (const side of [-1, 1]) {
          const a = (upright ? PI / 2 : 0) + (side > 0 ? 0 : PI);
          acanthus(l, arc([tx + cos(a) * 0.018, ty + sin(a) * 0.018], a, 0.085, side * (k % 2 ? -1 : 1) * (upright ? -0.9 : 0.9)), 0.016, 4, gold);
        }
      }
    }
    l.clip = undefined;
  }
  l.disc(hx - MID, hy - MID, 0.142, 0, (r) => r > 0.97 ? c.dark : r > 0.93 ? c.g3 : r > 0.86 ? c.g1 : r > 0.83 ? c.g0 : c.heart);
  for (let k = 0; k < 8; k++) acanthus(l, arc([hx - MID, hy - MID], PI / 4 + k * PI / 4, 0.114, 0), 0.044, 4, gold, 0.8);
  rose(l, hx - MID, hy - MID, 0.050, 0.4, pink);

  // Inner border: interlaced bands with a flower in every eye.
  const eye = (long: number) => long / round(long / 0.058);
  l.all((x, y) => {
    const e = edge(x, y);
    if (e < 0.472 || e > 0.522) return -1;
    const upright = hx - x < hy - y;
    const t = (upright ? y : x) * PI / eye((upright ? hy : hx) - 0.497);
    const v = (e - 0.497) / 0.0205;
    const [p, q] = [abs(v - cos(t)), abs(v + cos(t))];
    const over = sin(t) * cos(t) > 0;
    for (const w of over ? [p, q] : [q, p]) if (w < 0.42) return w > 0.30 ? c.g0 : w > 0.13 ? c.g2 : c.g3;
    return -1;
  });
  around(hx, hy, 0.497, 0.058, (x, y, out, k) => daisy(l, x, y, k < 0 ? 0.024 : 0.0125, out, 5, k % 2 ? pink : white, [c.g0, c.g3]));

  // Field: gilt scrolls in the corners and beside the medallion, garlands hung between them.
  l.clip = (x, y) => x < fx - 0.004 && y < fy - 0.004 && oval(x, y, A, B) > 0.002;
  const hang = (curve: P[], count: number, size: number) => {
    stem(l, curve, 0.0035, c.v1, c.v0);
    leaves(l, curve, count * 5, size * 1.5, leaf, 0.01, 0.99);
    leaves(l, curve, count * 3, size * 1.9, pale, 0.03, 0.97);
    for (let i = 0; i < count * 2; i++) {
      const p = walk(curve, (i + 0.5) / count / 2);
      daisy(l, p.x, p.y, size * 0.55, i, 5, [blue, white, pink][i % 3], [c.g1, c.g3]);
    }
    for (let i = 0; i < count; i++) {
      const p = walk(curve, (i + 0.5) / count);
      const big = 0.75 + 0.35 * sin(PI * (i + 0.5) / count);
      rose(l, p.x, p.y, size * big, i * 1.3, i % 2 ? white : pink);
    }
  };
  hang(bezier([fx - 0.20, fy - 0.50], [fx - 0.08, 0.66], [fx - 0.13, 0.42], [fx - 0.05, 0.15]), 7, 0.042);
  hang(bezier([fx - 0.46, fy - 0.20], [0.42, fy - 0.33], [0.24, fy - 0.34], [0, fy - 0.17]), 6, 0.044);
  // The corner: a great leaf on the diagonal between two scrolls that roll away from it.
  scroll(l, fx - 0.150, fy - 0.42, 0.125, -2.6, 1.2, 0.042, gold, pink);
  scroll(l, fx - 0.40, fy - 0.150, 0.125, -2.1, -1.2, 0.042, gold, pink);
  for (const [a, b, long] of [[-1.72, 0.7, 0.30], [-2.98, -0.7, 0.30], [-2.05, -0.55, 0.42], [-2.66, 0.55, 0.42]]) acanthus(l, arc([fx - 0.03, fy - 0.03], a, long, b), 0.044, 7, gold);
  acanthus(l, bezier([fx - 0.02, fy - 0.02], [fx - 0.14, fy - 0.15], [fx - 0.26, fy - 0.31], [fx - 0.33, fy - 0.50]), 0.082, 8, gold, 0.92);
  daisy(l, fx - 0.345, fy - 0.535, 0.030, 0.3, 6, blue, [c.g1, c.g3]);
  rose(l, fx - 0.062, fy - 0.062, 0.062, 0.4, pink);
  // Above the medallion a shell between two scrolls, beside it a smaller one; a spray of flowers closes each.
  acanthus(l, arc([0.27, B - 0.055], 0.55, 0.30, -1.1), 0.036, 7, gold);
  scroll(l, 0.175, B + 0.135, 0.105, 2.9, -1.15, 0.036, gold, white);
  for (let k = 0; k < 5; k++) acanthus(l, arc([0, B + 0.02], PI / 2 - k * 0.34, 0.25 - k * 0.026, k * -0.12), 0.036, 6, gold);
  rose(l, 0, B + 0.040, 0.052, 0.2, pink);
  daisy(l, 0, B + 0.300, 0.030, 0.3, 6, blue, [c.g1, c.g3]);
  for (const a of [0.9, 0.25]) pointed(l, arc([0.018, B + 0.300], a, 0.075, 0.5), 0.0125, a > 0.5 ? leaf : pale);
  acanthus(l, arc([A - 0.035, 0.20], 1.15, 0.25, 0.9), 0.030, 7, gold);
  scroll(l, A + 0.125, 0.130, 0.076, -1.8, 1.15, 0.029, gold, white);
  for (let k = 0; k < 4; k++) acanthus(l, arc([A + 0.015, 0], k * 0.38, 0.19 - k * 0.02, k * 0.12), 0.030, 5, gold);
  rose(l, A + 0.034, 0, 0.040, 0.2, pink);

  // Medallion: beads, a wreath, then gilt leaves that open round a bunch of roses.
  l.clip = undefined;
  const beads = 72, wreath = 40;
  const ring = (t: number, inset: number): [number, number, number] => {
    const [a, b] = [A - inset, B - inset];
    return [a * cos(t), b * sin(t), atan2(a * sin(t), b * cos(t))];
  };
  for (let k = 0; k <= beads / 4; k++) {
    const [x, y] = ring((k + 0.5) / beads * TURN, 0.023);
    l.disc(x, y, 0.0125, 0, (r, a) => r > 0.78 ? c.g0 : r < 0.6 && cos(a - 2.3) > 0 ? c.w2 : c.g3);
  }
  l.clip = (x, y) => oval(x, y, A - 0.041, B - 0.041) < 0 && oval(x, y, A - 0.149, B - 0.149) > 0;
  const loop = Array.from({ length: 81 }, (_, i): P => {
    const [x, y] = ring((i / 80 * 0.5 - 0.125) * TURN, 0.095);
    return [x, y];
  });
  leaves(l, loop, 44, 0.062, leaf, 0, 1);
  leaves(l, loop, 26, 0.066, pale, 0.01, 1);
  for (let k = -2; k <= wreath / 4 + 1; k++) {
    const [x, y, a] = ring(k / wreath * TURN, 0.095 + (k % 2 ? 0.012 : -0.006));
    if (k % 2) daisy(l, x, y, 0.028, a, 6, [blue, white, gold][mod(floor(k / 2), 3)], [c.g1, c.g3]);
    else rose(l, x, y, k % 4 ? 0.036 : 0.043, a, k % 4 ? white : pink);
  }
  l.clip = (x, y) => oval(x, y, A - 0.171, B - 0.171) < 0;
  const spokes = 16;
  const spoke = (k: number, share: number, half: number, tones: number[]) => {
    const t = k / spokes * TURN;
    const [x, y] = [cos(t) * (A - 0.18) * share, sin(t) * (B - 0.18) * share];
    acanthus(l, bezier([0, 0], [x * 0.3, y * 0.3], [x * 0.7, y * 0.7], [x, y]), half, 6, tones, 0.88);
  };
  for (let k = 0; k <= 4; k++) spoke(k + 0.5, 0.95, 0.058, [c.r0, c.r0, c.r1, c.r2]);
  for (let k = 0; k <= 4; k++) spoke(k, 0.86, 0.060, gold);
  for (let k = 0; k <= 4; k++) {
    const t = (k + 0.5) / spokes * TURN;
    daisy(l, cos(t) * 0.335, sin(t) * 0.51, 0.020, t, 5, white, [c.g1, c.g3]);
  }
  l.disc(0, 0, 0.175, 0, (r) => r > 0.96 ? c.g0 : r > 0.89 ? c.g3 : r > 0.86 ? c.g0 : c.b0);
  l.clip = undefined;
  for (let k = 0; k < 6; k++) pointed(l, arc([0, 0], k * 0.40 - 0.2, 0.148, k % 2 ? 0.5 : -0.5), 0.021, k % 2 ? leaf : pale, 5);
  for (const [t, r, tones] of [[0.4, 0.092, pink], [1.17, 0.092, white]] as const) rose(l, cos(t) * r, sin(t) * r, 0.040, t, tones);
  daisy(l, 0.108, 0, 0.026, 0.3, 6, blue, [c.g1, c.g3]);
  daisy(l, 0, 0.108, 0.026, 0.3, 6, blue, [c.g1, c.g3]);
  rose(l, 0, 0, 0.068, 0.5, pink);
  return { name: "rug_french", about: "large pile carpet with garlands and scrolls, one quarter, 3.0 x 4.0 m in all", loom: l, dyes, seed: 23, age: 0.7, pile: 1.5, bands: 0.16 };
}

// 3. Stair runners, 0.70 m wide. They repeat along the stair; the two edges are alike.

function runner(rich: boolean) {
  const { id: c, dyes } = dyeBook({
    edge: 0x2a1314, field: rich ? 0x2a3345 : 0x5d2224, band: rich ? 0x9d8350 : 0xa08a58, dark: rich ? 0x1c2436 : 0x3a1416, line: 0x2c2118,
    g0: 0x57432a, g1: 0x8a6d3f, g2: 0xb3955c, g3: 0xccb888, rose: 0x9a564c, soft: rich ? 0x37435a : 0x7a2a2b,
  });
  const n = 512;
  const width = 0.70;
  const k = width / n;
  const l = new Loom(n, n, k, k, 0, 0, true);
  const side = (x: number) => min(x, width - x);
  if (rich) {
    l.all((x) => {
      const e = side(x);
      return e < 0.008 ? c.edge : e < 0.016 ? c.dark : e < 0.020 ? c.g2 : e < 0.024 ? c.line : e < 0.098 ? c.edge : c.field;
    });
    const gold = [c.g0, c.g1, c.g2, c.g3];
    // The border grows into the field: one scroll per half repeat, turning by turns.
    for (const right of [false, true]) {
      const at = (x: number): number => right ? width - x : x;
      const f = right ? -1 : 1;
      const turned = (a: number) => right ? PI - a : a;
      for (let i = 0; i < 2; i++) {
        const y = (i + 0.5) * width / 2;
        const way = i ? -1 : 1;
        l.along(Array.from({ length: 33 }, (_, j): P => [at(0.098 + 0.013 * cos(j / 16 * TURN)), y + (j / 32 - 0.5) * width / 2]), 0.004, (_, d) => abs(d) > 0.0022 ? c.line : c.g2);
        const s = spiral(0, 0, 0.056, -PI / 2 * way, way * 1.15, 0.22).map(([px, py]): P => [at(0.088 + px), y + py]);
        acanthus(l, s, 0.0185, 11, gold, 0.7);
        for (const [dx, dy, a, b, long, half] of [[0.038, 0.085, 0.75, -1.5, 0.125, 0.017], [0.038, -0.085, -0.75, 1.5, 0.125, 0.017], [0.10, 0.030, 0.75, -1.3, 0.120, 0.017], [0.10, -0.030, -0.75, 1.3, 0.120, 0.017], [0.10, 0, 0, 0, 0.105, 0.019], [0.045, 0.045, 1.9, 0.9, 0.060, 0.011], [0.045, -0.045, -1.9, -0.9, 0.060, 0.011]]) {
          acanthus(l, arc([at(dx), y + dy], turned(a), long, b * f), half, 6, gold);
        }
        rose(l, at(0.088), y, 0.019, 0, [c.line, c.rose, c.g2, c.g3]);
        daisy(l, at(0.060), y + width / 4, 0.024, 0, 8, gold, [c.rose, c.g3]);
      }
    }
    // A half-drop of small flowers in the field.
    for (let row = 0; row < 14; row++) {
      for (let col = 0; col < 7; col++) {
        const x = width / 2 + (col - 3 + (row % 2) / 2) * 0.066;
        if (side(x) < 0.215) continue;
        const y = (row + 0.5) * 0.05;
        blossom(l, x, y, 0.0105, 0, 4, [c.dark, c.g2, c.g1, c.rose, c.g3]);
        for (let q = 0; q < 4; q++) pointed(l, arc([x + cos(q * PI / 2 + PI / 4) * 0.012, y + sin(q * PI / 2 + PI / 4) * 0.012], q * PI / 2 + PI / 4, 0.013, 0), 0.0028, [c.soft, c.soft, c.soft, c.soft]);
      }
    }
  } else {
    l.all((x, y) => {
      const e = side(x);
      if (e < 0.012) return c.dark;
      if (e < 0.078) return e < 0.016 || e > 0.074 ? c.line : c.band;
      if (e < 0.092) return c.dark;
      if (e < 0.098) return c.band;
      // A plain field still shows the lines of its loom.
      return luck(floor(x / k), floor(y / k), 5) < 0.10 ? c.soft : c.field;
    });
  }
  return { l, dyes, name: rich ? "runner_scroll" : "runner_plain" };
}

async function finishRunner(rich: boolean): Promise<number> {
  const { l, dyes, name } = runner(rich);
  if (rich) await flat(name, l, dyes, false);
  return weave(folder, {
    name, dyes, relief: 0.7,
    about: "wool stair runner across its whole width, 0.70 m wide, repeats every 0.70 m",
    texel: (x, y) => {
      const [i, j] = splayed(x, y, 45, 1.3).map((k) => mod(k, 512));
      const dye = l.cells[j * l.columns + i];
      const t = wool(dye, i, j, x, y, rich ? 41 : 43, 0, 0);
      // Lines of dye that come back after one repeat, and the paler middle where feet fall.
      const lines = (luck(j >> 2, dye, 52) - 0.5) * 0.05 + (cloud(i / 32, j / 32, 53, 16, 16) - 0.5) * 0.09;
      const feet = 0.07 * exp(-(((i / 512 - 0.5) / 0.22) ** 2));
      return { dye, ...t, shade: t.shade + lines + feet };
    },
  });
}

// 4. Damask, for walls and curtains: one warp-faced and one weft-faced satin in the same colour. The repeat is 0.60 m
// with a second column dropped by half. It is pale, so that a tint gives it any colour.

function damask() {
  const { id: c, dyes } = dyeBook({ ground: 0xa39a88, figure: 0xcbc3b0, edge: 0x978d7b });
  const size = 0.60, n = 512, k = size / n;
  const l = new Loom(n, n, k, k, 0, 0, true);
  l.all(() => c.ground);
  // Two curves that sway against each other make pointed arches, each closing where the next column's is widest.
  for (const s of [-1, 1]) {
    const rib = Array.from({ length: 121 }, (_, i): P => [size / 4 + s * size / 4 * (1 + cos((i / 120 + 0.0) * TURN)) * 0.94 + s * 0.009, size / 4 + i / 120 * size]);
    l.along(rib, 0.013, (_, d) => abs(d) > 0.0115 ? c.ground : abs(d) > 0.0085 ? c.figure : abs(d) > 0.0062 ? c.ground : c.figure);
    for (let i = 0; i < 16; i++) {
      const t = (i + 0.5) / 16;
      const p = walk(rib, t);
      // Leaves point up on both sides and are longest where the arches are wide.
      for (const q of [-1, 1]) {
        const long = 0.050 + 0.016 * cos(t * TURN * 2) ** 2;
        const start: P = [p.x - q * sin(p.angle) * 0.010, p.y + q * cos(p.angle) * 0.010];
        solidLeaf(arc(start, p.angle + q * 0.75, long, q * -1.3), 0.0150, 4);
      }
    }
  }
  for (const [cx, cy] of [[size / 4, size / 4], [size * 3 / 4, size * 3 / 4]]) {
    for (const s of [-1, 1]) {
      for (const [y, a, long, half] of [[-0.130, 0.62, 0.215, 0.034], [-0.155, 0.10, 0.130, 0.026], [-0.160, -0.55, 0.080, 0.018], [0.125, 1.05, 0.100, 0.021], [-0.02, 0.05, 0.215, 0.024]]) {
        solidLeaf(arc([cx + s * 0.010, cy + y], s > 0 ? a : PI - a, long, s * (a < 0 ? -1.3 : 1.2)), half, 6);
      }
      // A spray fills the wide part of the arch.
      daisy(l, cx + s * 0.225, cy + 0.052, 0.022, PI / 2, 6, [c.ground, c.figure, c.figure, c.figure], [c.ground, c.figure]);
      scrollLine(cx + s * 0.150, cy - 0.125, 0.026, s > 0 ? 1.9 : PI - 1.9, s * -1.3);
    }
    fan(cx, cy + 0.010, 0.122);
    fan(cx, cy - 0.165, 0.040);
    daisy(l, cx, cy + 0.190, 0.026, PI / 2, 8, [c.ground, c.figure, c.figure, c.figure], [c.ground, c.figure]);
    l.along([[cx, cy + 0.215], [cx, cy + 0.25]], 0.002, () => c.figure);
  }

  /** A lobed leaf in one tone, with its vein left open. */
  function solidLeaf(curve: P[], half: number, lobes: number) {
    acanthus(l, curve, half, lobes, [c.figure, c.figure, c.figure, c.figure]);
    l.along(curve, l.kx * 0.8, (s, _d, old) => s < 0.75 && old === c.figure ? c.ground : -1);
  }
  function scrollLine(x: number, y: number, r: number, from: number, turns: number) {
    const s = spiral(x, y, r, from, turns, 0.2);
    l.along(s, 0.0062, (t, d) => abs(d) > 0.0062 * (1 - 0.5 * t) ? -1 : c.figure);
    l.disc(x, y, 0.0085, 0, () => c.figure);
  }
  function fan(x: number, y: number, r: number) {
    l.disc(x, y - r * 0.35, r * 1.25, PI / 2, (d, a) => {
      const open = abs(a) / 2.1;
      if (open > 1) return -1;
      const lobe = abs(cos(a * 5.5));
      const edge = (1 - 0.5 * open ** 1.8) * (0.82 + 0.18 * lobe ** 0.5);
      if (d > edge) return -1;
      const e = d / edge;
      if (e > 0.94) return c.ground;
      if (e > 0.62) return lobe < 0.30 ? c.ground : c.figure;
      if (e > 0.56) return c.ground;
      if (e > 0.34) return abs(cos(a * 3.5)) < 0.3 ? c.ground : c.figure;
      return e > 0.28 ? c.ground : e > 0.14 ? c.figure : c.ground;
    });
  }
  return { l, dyes, figure: c.figure };
}

async function finishDamask(): Promise<number> {
  const { l, dyes, figure } = damask();
  await flat("damask", l, dyes, false);
  return weave(folder, {
    name: "damask", dyes, relief: 0.55,
    about: "silk and wool damask, repeats every 0.60 m, second motif dropped by half",
    texel: (x, y) => {
      const dye = l.cells[(y >> 1) * l.columns + (x >> 1)];
      const up = dye === figure;
      // Satin floats: long threads down the figure, across the ground, tied under at every fifth crossing.
      const [t, s] = up ? [x, y] : [y, x];
      const tie = mod(s + t * 3, 8) === 0;
      const slub = (luck(t, up ? 1 : 2, 61) - 0.5) * 0.09;
      const thread = t & 1 ? 0.10 : 0;
      return {
        dye,
        shade: 0.99 + slub + (luck(x, y, 62) - 0.5) * 0.07 - (tie ? 0.10 : 0) - thread * 0.4 + (cloud(x / 64, y / 64, 63, 16, 16) - 0.5) * 0.05,
        height: (up ? 0.80 : 0.62) - thread - (tie ? 0.12 : 0) + slub,
        rough: up ? 0.25 : 0.75,
      };
    },
  });
}

// 5. Coir mat, one quarter with its green border: stiff bristles cut level, most of them seen from the end.

function coir(): Promise<number> {
  const { id: c, dyes } = dyeBook({ straw: 0xa07c4a, tan: 0x8a6538, husk: 0x6a4a28, pale: 0xb8996a, green: 0x2f4f33, moss: 0x45643c, deep: 0x1f3725 });
  // Bristle ends, scattered with one in each cell; a texel belongs to the nearest. Everything stays off the wrap line.
  const cell = 5;
  const nearest = (x: number, y: number) => {
    const [i, j] = [floor(x / cell), floor(y / cell)];
    let best = { d: 1e9, i, j };
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const lean = luck(a, b, 73) * TURN;
      const [dx, dy] = [x - (a + luck(a, b, 71)) * cell, y - (b + luck(a, b, 72)) * cell];
      // Ends are cut across lying fibres, so they look like short dashes.
      const [u, v] = [dx * cos(lean) + dy * sin(lean), dy * cos(lean) - dx * sin(lean)];
      const d = hypot(u * 0.55, v * 1.35);
      if (d < best.d) best = { d, i: a, j: b };
    }
    return best;
  };
  return weave(folder, {
    name: "coir_mat", dyes, relief: 1.0, faded: 0xb29a72,
    about: "coir doormat with a dyed border, one quarter, 1.30 x 0.85 m in all",
    texel: (px, py) => {
      const [x, y] = [px < MARGIN ? 2 * MARGIN - 1 - px : px, py < MARGIN ? 2 * MARGIN - 1 - py : py];
      const n = nearest(x, y);
      // The border is 100 mm wide on both sides, measured in the quarter's own metres; bristles stray over the line.
      const [ex, ey] = [(1008 - n.i * cell) * 0.65 / INNER, (1008 - n.j * cell) * 0.425 / INNER];
      const dyed = min(ex, ey) < 0.100 + (luck(n.i, n.j, 74) - 0.5) * 0.007;
      const pick = luck(n.i, n.j, 75);
      const dye = dyed ? (pick < 0.55 ? c.green : pick < 0.85 ? c.deep : c.moss) : pick < 0.45 ? c.tan : pick < 0.75 ? c.straw : pick < 0.9 ? c.husk : c.pale;
      const tall = 0.45 + 0.5 * luck(n.i, n.j, 76);
      const height = clamp(tall - n.d * 0.17);
      const rows = 0.05 * sin(y / 11);
      const dust = smooth(0.45, 0.8, cloud(x / 210, y / 260, 77)) * 0.04;
      return { dye, height, shade: 0.62 + height * 0.62 + rows + dust + (luck(px, py, 78) - 0.5) * 0.10, rough: 0.8 + (luck(px, py, 79) - 0.5) * 0.3 };
    },
  });
}

async function drawn(r: Rug): Promise<number> {
  await flat(r.name, r.loom, r.dyes, true);
  return finishRug(r);
}

const designs: Record<string, () => Promise<number>> = {
  french: () => drawn(french()),
  persian: () => drawn(persian()),
  runner_plain: () => finishRunner(false),
  runner_scroll: () => finishRunner(true),
  damask: finishDamask,
  coir,
};

if (import.meta.main) {
  const wanted = Deno.args.length ? Deno.args : Object.keys(designs);
  let total = 0;
  for (const name of wanted) {
    const bytes = await designs[name]();
    total += bytes;
    console.log(`${name}: ${(bytes / 1e6).toFixed(1)} MB`);
  }
  console.log(`${(total / 1e6).toFixed(1)} MB in all`);
}
