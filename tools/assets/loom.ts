// A loom: designs are painted knot by knot in metres, then woven into the maps that `materials.ts` packs.
// Everything is worked out from numbers, so the same design always gives the same files.
import { join } from "node:path/posix";

export type P = [number, number];
/** Says which dye goes on a spot, or -1 to leave what is there. */
type Dye = number;

export const { PI, sin, cos, abs, min, max, floor, hypot, atan2, sqrt, exp, round } = Math;
export const TURN = PI * 2;
export const clamp = (x: number, a = 0, b = 1) => min(max(x, a), b);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mod = (a: number, n: number) => ((a % n) + n) % n;

/** 0..1, always the same for the same three numbers. */
export function luck(x: number, y = 0, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Smooth noise in 0..1. With `wrap`, it repeats after that many cells. */
export function cloud(x: number, y: number, seed: number, wrapX = 0, wrapY = 0): number {
  const [i, j] = [floor(x), floor(y)];
  const at = (a: number, b: number) => luck(wrapX ? mod(a, wrapX) : a, wrapY ? mod(b, wrapY) : b, seed);
  const [u, v] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
}

// Curves, as lists of points.

export function bezier(a: P, b: P, c: P, d: P, n = 40): P[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, s = 1 - t;
    const [p, q, r, w] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    return [a[0] * p + b[0] * q + c[0] * r + d[0] * w, a[1] * p + b[1] * q + c[1] * r + d[1] * w];
  });
}

/** Winds inwards from `radius` to `radius * end`. `turns` below 0 winds the other way. */
export function spiral(x: number, y: number, radius: number, from: number, turns: number, end = 0.12): P[] {
  const n = Math.ceil(abs(turns) * 48);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const [r, a] = [radius * mix(1, end, t ** 0.85), from + turns * TURN * t];
    return [x + r * cos(a), y + r * sin(a)];
  });
}

/** A piece of a circle that leaves `from` at `angle` and turns by `bend` over its length. */
export function arc(from: P, angle: number, length: number, bend: number, n = 16): P[] {
  const out: P[] = [from];
  let [x, y] = from;
  for (let i = 0; i < n; i++) {
    const a = angle + bend * (i + 0.5) / n;
    x += cos(a) * length / n;
    y += sin(a) * length / n;
    out.push([x, y]);
  }
  return out;
}

/** The point and direction at a share `t` of the length. */
export function walk(curve: P[], t: number): { x: number; y: number; angle: number } {
  const steps = curve.slice(1).map((p, i) => hypot(p[0] - curve[i][0], p[1] - curve[i][1]));
  let left = clamp(t) * steps.reduce((a, b) => a + b, 0);
  let i = 0;
  while (i < steps.length - 1 && left > steps[i]) left -= steps[i++];
  const [a, b] = [curve[i], curve[i + 1]];
  const s = steps[i] ? min(left / steps[i], 1) : 0;
  return { x: mix(a[0], b[0], s), y: mix(a[1], b[1], s), angle: atan2(b[1] - a[1], b[0] - a[0]) };
}

export const lengthOf = (c: P[]) => c.slice(1).reduce((sum, p, i) => sum + hypot(p[0] - c[i][0], p[1] - c[i][1]), 0);

export class Loom {
  readonly cells: Uint8Array;
  /** While set, nothing is painted outside it. */
  clip?: (x: number, y: number) => boolean;
  private readonly best: Float32Array;
  private readonly where: Float32Array;
  private readonly side: Float32Array;

  /** `columns` by `rows` knots, each `kx` by `ky` metres. The corner of the first knot lies at (left, low). */
  constructor(readonly columns: number, readonly rows: number, readonly kx: number, readonly ky: number,
    readonly left = 0, readonly low = 0, readonly wrap = false) {
    const n = columns * rows;
    this.cells = new Uint8Array(n);
    this.best = new Float32Array(n).fill(1e9);
    this.where = new Float32Array(n);
    this.side = new Float32Array(n);
  }

  x(i: number) { return this.left + (i + 0.5) * this.kx; }
  y(j: number) { return this.low + (j + 0.5) * this.ky; }

  private slot(i: number, j: number): number {
    if (this.wrap) return mod(j, this.rows) * this.columns + mod(i, this.columns);
    return i < 0 || j < 0 || i >= this.columns || j >= this.rows ? -1 : j * this.columns + i;
  }

  private box(x0: number, y0: number, x1: number, y1: number, each: (k: number, x: number, y: number) => void) {
    let [i0, i1] = [floor((x0 - this.left) / this.kx), floor((x1 - this.left) / this.kx)];
    let [j0, j1] = [floor((y0 - this.low) / this.ky), floor((y1 - this.low) / this.ky)];
    if (!this.wrap) [i0, j0, i1, j1] = [max(i0, 0), max(j0, 0), min(i1, this.columns - 1), min(j1, this.rows - 1)];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (!this.clip || this.clip(this.x(i), this.y(j))) each(this.slot(i, j), this.x(i), this.y(j));
      }
    }
  }

  /** Looks at every knot. */
  all(paint: (x: number, y: number, old: Dye) => Dye) {
    for (let j = 0, k = 0; j < this.rows; j++) {
      for (let i = 0; i < this.columns; i++, k++) {
        const d = paint(this.x(i), this.y(j), this.cells[k]);
        if (d >= 0) this.cells[k] = d;
      }
    }
  }

  /** Paints round a point: distance as a share of `radius`, and the angle measured from `turn`. */
  disc(x: number, y: number, radius: number, turn: number, paint: (r: number, a: number, old: Dye) => Dye) {
    this.box(x - radius, y - radius, x + radius, y + radius, (k, px, py) => {
      const [dx, dy] = [px - x, py - y];
      const r = hypot(dx, dy) / radius;
      if (r > 1) return;
      const d = paint(r, mod(atan2(dy, dx) - turn + PI, TURN) - PI, this.cells[k]);
      if (d >= 0) this.cells[k] = d;
    });
  }

  /** Paints beside a curve: how far along (0..1) and how far to its left, in metres, up to `reach`. */
  along(curve: P[], reach: number, paint: (s: number, d: number, old: Dye) => Dye) {
    const total = lengthOf(curve);
    const touched: number[] = [];
    let gone = 0;
    for (let n = 1; n < curve.length; n++) {
      const [a, b] = [curve[n - 1], curve[n]];
      const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
      const size = hypot(ux, uy);
      if (!size) continue;
      this.box(min(a[0], b[0]) - reach, min(a[1], b[1]) - reach, max(a[0], b[0]) + reach, max(a[1], b[1]) + reach, (k, x, y) => {
        const t = clamp(((x - a[0]) * ux + (y - a[1]) * uy) / (size * size));
        const far = hypot(x - a[0] - ux * t, y - a[1] - uy * t);
        if (far >= min(reach, this.best[k])) return;
        if (this.best[k] > 1e8) touched.push(k);
        this.best[k] = far;
        this.where[k] = (gone + t * size) / total;
        this.side[k] = ux * (y - a[1]) - uy * (x - a[0]) < 0 ? -1 : 1;
      });
      gone += size;
    }
    for (const k of touched) {
      const d = paint(this.where[k], this.best[k] * this.side[k], this.cells[k]);
      if (d >= 0) this.cells[k] = d;
      this.best[k] = 1e9;
    }
  }

  /** Puts something in every gap wider than `gap`, the widest first, so that the ornament covers the ground evenly. */
  fillGaps(ground: number[], inside: (x: number, y: number) => boolean, gap: number, place: (x: number, y: number, room: number, n: number) => void, passes = 5) {
    const { columns: w, rows: h, kx, ky } = this;
    const far = new Float32Array(w * h);
    const slant = hypot(kx, ky);
    let count = 0;
    for (let pass = 0; pass < passes; pass++) {
      for (let k = 0; k < far.length; k++) {
        far[k] = ground.includes(this.cells[k]) && inside(this.x(k % w), this.y(floor(k / w))) ? 1e9 : 0;
      }
      const relax = (i: number, j: number, di: number, dj: number, step: number) => {
        const other = this.slot(i + di, j + dj);
        if (other >= 0) far[j * w + i] = min(far[j * w + i], far[other] + step);
      };
      for (let turn = 0; turn < (this.wrap ? 2 : 1); turn++) {
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
          relax(i, j, -1, 0, kx); relax(i, j, 0, -1, ky); relax(i, j, -1, -1, slant); relax(i, j, 1, -1, slant);
        }
        for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
          relax(i, j, 1, 0, kx); relax(i, j, 0, 1, ky); relax(i, j, 1, 1, slant); relax(i, j, -1, 1, slant);
        }
      }
      const tops = [...far.keys()].filter((k) => far[k] > gap && far[k] < 1e8).sort((a, b) => far[b] - far[a] || a - b);
      const done: [number, number, number][] = [];
      for (const k of tops) {
        const [x, y, r] = [this.x(k % w), this.y(floor(k / w)), far[k]];
        if (done.some((d) => hypot(d[0] - x, d[1] - y) < d[2] + r)) continue;
        done.push([x, y, r]);
        place(x, y, r, count++);
      }
      if (!done.length) return;
    }
  }
}

// From knots to maps.

export interface Cloth {
  name: string;
  about: string;
  /** Colours as RGB numbers, in the order of the design's dyes. */
  dyes: number[];
  /** What one texel is: dye, brightness around 1, height and shine-breaking roughness in 0..1. */
  texel: (x: number, y: number) => { dye: number; shade: number; height: number; rough: number };
  /** Steepness of the relief. */
  relief: number;
  /** Colour that worn wool fades to. */
  faded?: number;
}

const SIZE = 1024;
const SHADES = 11;
const channel = (c: number, i: number) => (c >> (16 - 8 * i)) & 255;

/** Writes the three maps as pictures of at most 256 colours, which keeps each of them under 1 MB. */
export async function weave(folder: string, c: Cloth): Promise<number> {
  if (c.dyes.length * SHADES > 256) throw new Error(`${c.name}: too many dyes`);
  const n = SIZE * SIZE;
  const [color, normal, orm, height] = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n), new Float32Array(n)];
  for (let k = 0; k < n; k++) {
    const t = c.texel(k % SIZE, floor(k / SIZE));
    const level = clamp(round((t.shade - 0.5) * 10 + (luck(k, 1, 77) - 0.5) * 0.9), 0, SHADES - 1);
    color[k] = t.dye * SHADES + level;
    height[k] = t.height;
    // Hollows are dark; the packer turns this into contact shadow.
    orm[k] = clamp(round((0.45 + 0.55 * clamp(t.height * 1.5)) * 14), 0, 14) * 16 + clamp(round(t.rough * 15), 0, 15);
  }
  for (let y = 0, k = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, k++) {
      const h = (dx: number, dy: number) => height[((y + dy) & (SIZE - 1)) * SIZE + ((x + dx) & (SIZE - 1))];
      const nx = clamp((h(-1, 0) - h(1, 0)) * c.relief, -0.8, 0.8);
      const ny = clamp((h(0, -1) - h(0, 1)) * c.relief, -0.8, 0.8);
      const long = hypot(nx, ny, 1);
      normal[k] = (round(ny / long * 7) + 7) * 15 + round(nx / long * 7) + 7;
    }
  }
  const faded = c.faded ?? 0xb7a88c;
  const shades = c.dyes.flatMap((dye) => Array.from({ length: SHADES }, (_, s) => {
    const by = 0.5 + s / 10;
    const pale = clamp((by - 1.05) * 0.7);
    return [0, 1, 2].map((i) => clamp(round(mix(channel(dye, i) * by, channel(faded, i), pale)), 0, 255));
  }));
  const tilts = Array.from({ length: 225 }, (_, i) => {
    const [x, y] = [(i % 15 - 7) / 7, (floor(i / 15) - 7) / 7];
    // These files count y upwards, and rows of a picture run downwards.
    return [127.5 + 127 * x, 127.5 - 127 * y, 127.5 + 127 * sqrt(max(0, 1 - x * x - y * y))].map(round);
  });
  const hollows = Array.from({ length: 240 }, (_, i) => [round(floor(i / 16) / 14 * 255), (i % 16) * 17, 0]);
  const to = join(folder, c.name);
  await Deno.mkdir(to, { recursive: true });
  let bytes = 0;
  for (const [kind, data, palette] of [["basecolor", color, shades], ["normal", normal, tilts], ["orm", orm, hollows]] as const) {
    const file = await png(data, palette, SIZE, SIZE);
    bytes += file.length;
    await Deno.writeFile(join(to, `${c.name}_${kind}.png`), file);
  }
  await Deno.writeTextFile(join(to, "asset.json"), JSON.stringify({ id: c.name, about: c.about, madeBy: "tools/assets/textiles.ts", license: "our own work" }, null, 2) + "\n");
  return bytes;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export async function png(pixels: Uint8Array, palette: number[][], width: number, height: number): Promise<Uint8Array> {
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const packed = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, width);
  new DataView(head.buffer).setUint32(4, height);
  head.set([8, 3, 0, 0, 0], 8);
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)];
  const add = (name: string, body: Uint8Array) => {
    const out = new Uint8Array(body.length + 12);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    out.set(new TextEncoder().encode(name), 4);
    out.set(body, 8);
    let crc = 0xffffffff;
    for (const b of out.subarray(4, body.length + 8)) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    view.setUint32(body.length + 8, ~crc >>> 0);
    parts.push(out);
  };
  add("IHDR", head);
  add("PLTE", Uint8Array.from(palette.flat()));
  add("IDAT", new Uint8Array(await new Response(packed).arrayBuffer()));
  add("IEND", new Uint8Array());
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}
