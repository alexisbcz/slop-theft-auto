// Turns the open source Saab 9000 model into the car the engine draws: named parts, hinges, no maker's badge, no
// textures. What the textures showed is cut into small triangles of plain colour instead. Run it again only to change it:
//   deno run -A --no-config --no-lock tools/assets/bake_car.ts MODEL_FOLDER
// MODEL_FOLDER holds the .obj and the s9000*.png files. engine/assets/car/README.md says where they come from.
import { join } from "node:path/posix";
import { readPng } from "../stage/images.ts";
import { root } from "../stage/paths.ts";

type V3 = [number, number, number];
interface Corner { p: V3; n: V3; u: number; v: number }
interface Tri { thing: string; paint: string; c: [Corner, Corner, Corner] }

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(...a) || 1));
const middle = (t: Tri): V3 => scale(add(add(t.c[0].p, t.c[1].p), t.c[2].p), 1 / 3);

// ---- Car space. The file is 9.6 % too big; the real wheelbase is 2.672 m.

const REAR = [-0.82, -1.447, -0.434], FRONT = [-0.828, 1.481, -0.412], TYRE = 0.36;
const SIZE = 2.672 / (FRONT[1] - REAR[1]);
const LIFT = TYRE - (REAR[2] + FRONT[2]) / 2;
const AHEAD = (REAR[1] + FRONT[1]) / 2;
/** From the author's axes (right, ahead, up) to ours (left, up, ahead). */
const ours = (x: number, ahead: number, up: number): V3 => [-x * SIZE, (up + LIFT) * SIZE, (ahead - AHEAD) * SIZE];

// ---- Reading.

function readObj(text: string): Tri[] {
  const at: V3[] = [], facing: V3[] = [], uv: [number, number][] = [], out: Tri[] = [];
  let thing = "", paint = "";
  for (const line of text.split("\n")) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "v") at.push(ours(+w[1], -+w[3], +w[2]));
    else if (w[0] === "vn") facing.push([-+w[1], +w[2], -+w[3]]);
    else if (w[0] === "vt") uv.push([+w[1], 1 - +w[2]]);
    else if (w[0] === "g") thing = line.slice(2).trim();
    else if (w[0] === "usemtl") paint = w[1];
    else if (w[0] === "f") {
      const c = w.slice(1).map((s): Corner => {
        const [p, t, n] = s.split("/").map((i) => +i - 1);
        return { p: at[p], n: unit(facing[n]), u: uv[t]?.[0] ?? 0, v: uv[t]?.[1] ?? 0 };
      });
      for (let i = 2; i < c.length; i++) out.push({ thing, paint, c: [c[0], c[i - 1], c[i]] });
    }
  }
  return out;
}

/** A picture in 0..1 sRGB, made smaller so that one texel is about one finished triangle. */
interface Picture { size: [number, number]; data: Float32Array }

/** `bright` makes up for how the photograph was lit. */
async function picture(file: string, w: number, h: number, shrink: number, bright: number, hide: number[][]): Promise<Picture> {
  const bytes = await readPng(file);
  if (bytes.length !== w * h * 4) throw new Error(`${file} is not ${w} x ${h}`);
  // Badges and maker's names: filled with the colour just outside their left edge.
  for (const [x0, y0, x1, y1] of hide) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) bytes[(y * w + x) * 4 + c] = bytes[(y * w + x0 - 1) * 4 + c];
  }
  const size: [number, number] = [w / shrink, h / shrink];
  const data = new Float32Array(size[0] * size[1] * 3);
  for (let y = 0; y < size[1] * shrink; y++) {
    for (let x = 0; x < size[0] * shrink; x++) {
      const to = (Math.floor(y / shrink) * size[0] + Math.floor(x / shrink)) * 3;
      for (let c = 0; c < 3; c++) data[to + c] += Math.min(1, bytes[(y * w + x) * 4 + c] / 255 * bright) / shrink / shrink;
    }
  }
  return { size, data };
}

function look(p: Picture, u: number, v: number): V3 {
  const [w, h] = p.size;
  const x = Math.min(Math.floor((u - Math.floor(u)) * w), w - 1), y = Math.min(Math.floor((v - Math.floor(v)) * h), h - 1);
  const i = (y * w + x) * 3;
  return [p.data[i], p.data[i + 1], p.data[i + 2]];
}

// ---- What each paint of the file becomes. Rows are those of engine/render/shaders/materials.wgsl.

const MATT = 2, FABRIC = 11, GLOSS = 41, SHINY = 38, GLASS = 21;
/** `fine` is the smallest triangle, in metres, cut to follow the picture. Without a picture the colour is `flat`. */
interface Look {
  row: number; flat?: V3; image?: string; fine?: number; body?: boolean; glass?: boolean;
  /** Differences in colour smaller than this are noise of the photograph, not something drawn on it. */
  alike?: number;
}
const LOOKS: Record<string, Look> = {
  "default-gradient_(prim)": { row: GLOSS, flat: [1, 1, 1], body: true },
  metal: { row: MATT, flat: [0.42, 0.42, 0.42] },
  dark_material: { row: MATT, flat: [0.16, 0.16, 0.165] },
  Black_nothing: { row: MATT, flat: [0.07, 0.07, 0.07] },
  Chrome_r3: { row: SHINY, flat: [0.72, 0.73, 0.74] },
  Mirror_r7: { row: SHINY, flat: [0.55, 0.6, 0.65] },
  wheel_screws: { row: SHINY, flat: [0.6, 0.6, 0.6] },
  wheel_valve: { row: MATT, flat: [0.12, 0.12, 0.12] },
  "seat_driver.0": { row: MATT, flat: [0.12, 0.12, 0.12] },
  "seat_pasenger.0": { row: MATT, flat: [0.12, 0.12, 0.12] },
  Leather_S9000int_1: { row: MATT, flat: [0.66, 0.61, 0.53] },
  Leather_2_S9000int_2: { row: MATT, flat: [0.66, 0.61, 0.53] },
  ceiling_S9000int_7: { row: FABRIC, flat: [0.74, 0.71, 0.65] },
  door_ins_S9000int_5: { row: MATT, flat: [0.62, 0.57, 0.5] },
  wood_s9000int_3: { row: MATT, image: "int3", fine: 0.0034 },
  front_panel_S9000int_4: { row: MATT, image: "int4", fine: 0.006, alike: 0.26 },
  interior_S9000int_6: { row: MATT, image: "int6", fine: 0.005, alike: 0.2 },
  interior2_S9000int_9: { row: MATT, image: "int9", fine: 0.007, alike: 0.2 },
  gauges_S9000int_8: { row: SHINY, image: "int8", fine: 0.0015 },
  headlight_glass_S9000_1: { row: SHINY, image: "lamps", fine: 0.006, alike: 0.3 },
  reflector_S9000_1_r9: { row: SHINY, image: "lamps", fine: 0.008, alike: 0.3 },
  brakes_S9000_2: { row: MATT, image: "wheel", fine: 0.01 },
  wheel_disk_s9000_2: { row: MATT, image: "wheel", fine: 0.01 },
  tire_S9000_3: { row: MATT, image: "tyre", fine: 0.008, alike: 0.08 },
  bottom_s9000_6: { row: MATT, image: "under", fine: 0.05 },
  engine_s9000_7: { row: MATT, image: "engine", fine: 0.009, alike: 0.15 },
  windows_r3: { row: GLASS, flat: [1, 1, 1], glass: true },
  windows_front_r3: { row: GLASS, flat: [1, 1, 1], glass: true },
  rear_window_s9000rwnd_r3: { row: GLASS, flat: [1, 1, 1], glass: true },
};

// ---- Which part of the car a triangle belongs to.

/** Places on the sheets that only show plain rubber, plastic or cloth: sheet, corners, and the colour they get. */
const PLAIN: [string, number, number, number, number, V3][] = [
  ["tyre", 0.86, 0, 1, 0.75, [0.1, 0.1, 0.105]], ["tyre", 0, 0.68, 0.11, 1, [0.1, 0.1, 0.105]],
  ["wheel", 0.45, 0.7, 1, 1, [0.1, 0.1, 0.105]],
  ["int6", 0, 0.48, 0.08, 1, [0.1, 0.1, 0.105]], ["int6", 0.8, 0.5, 0.88, 1, [0.1, 0.1, 0.105]], ["int6", 0.57, 0.22, 1, 0.3, [0.1, 0.1, 0.105]],
  ["int4", 0, 0, 0.78, 0.32, [0.58, 0.54, 0.48]], ["int4", 0, 0.34, 0.27, 0.62, [0.56, 0.5, 0.42]],
  ["int4", 0.27, 0.75, 0.67, 1, [0.5, 0.45, 0.38]], ["int4", 0.78, 0.55, 1, 0.94, [0.36, 0.37, 0.4]],
];
const plain = (t: Tri) => PLAIN.find(([image, x0, y0, x1, y1]) => LOOKS[t.paint].image === image && inside(t, x0, y0, x1, y1))?.[5];

const inside = (t: Tri, x0: number, y0: number, x1: number, y1: number) => {
  const u = (t.c[0].u + t.c[1].u + t.c[2].u) / 3, v = (t.c[0].v + t.c[1].v + t.c[2].v) / 3;
  return u >= x0 && u <= x1 && v >= y0 && v <= y1;
};
const side = (t: Tri) => middle(t)[0] > 0 ? "l" : "r";

/** Lamps are told apart by where their picture lies on the sheet of lamps. */
function lamp(t: Tri): string | undefined {
  const [, , z] = middle(t);
  if (!t.paint.includes("S9000_1")) return;
  if (z > 0) return inside(t, 0.58, 0, 1, 0.52) ? `indicator_f${side(t)}` : `headlight_${side(t)}`;
  // The outer end of the big lamp is the indicator.
  if (inside(t, 0, 0.72, 0.2, 1)) return `indicator_r${side(t)}`;
  return `tail_${side(t)}`;
}

function partOf(t: Tri): string | undefined {
  const has = (s: string) => t.thing.startsWith(s);
  if (/_GTA|chassis_vlo|^off/.test(t.thing) || t.paint === "panel_transparent_r3") return;
  const [x, y, z] = middle(t);
  // Raised letters with the maker's name and the engine's, and their dark edges.
  if (t.paint === "Chrome_r3" && (has("acc") || has("boot"))) return;
  if (has("acc") && ((z > 2.2 && Math.abs(x) < 0.04) || (z < -2.2 && x < -0.5 && y > 0.74 && y < 0.78))) return;
  if (has("boot") && t.paint === "Black_nothing" && z < -2.2 && y > 0.99 && y < 1.03) return;
  if (has("wheel_lf")) return t.paint === "brakes_S9000_2" && inside(t, 0, 0, 0.1, 0.27) ? "caliper" : "wheel";
  if (has("wheel_")) return;
  const plate = t.paint === "tire_S9000_3" && inside(t, 0.24, 0.81, 1, 1);
  if (plate) return z > 0 ? "plate_front" : "plate_rear";
  for (const [name, ours] of [["lf", "fl"], ["rf", "fr"], ["lr", "rl"], ["rr", "rr"]]) {
    // The small pane behind the rear window is fixed to its door.
    if (has(`door_${name}`) || has(`doormirror_${name}`)) return LOOKS[t.paint].glass && z > -0.87 ? `window_${ours}` : `door_${ours}`;
  }
  if (has("bonnet")) return "bonnet";
  // The red band across the hatch goes up with it; the lamps proper are at its sides, on the body.
  if (has("boot")) return LOOKS[t.paint].glass ? "window_back" : "boot";
  if (has("windscreen")) return "windscreen";
  if (has("seat_driver")) return "seat_fl";
  if (has("seat_pasenger")) return "seat_fr";
  if (has("baranka")) return "steering_wheel";
  if (has("interior")) {
    if (t.paint.startsWith("Leather") && z < -0.2) return "seat_rear";
    return z > 0.4 && y > 0.55 ? "dashboard" : "interior";
  }
  if (t.paint === "gauges_S9000int_8") return "dashboard";
  if (has("acc") && z < 0.9 && z > -1.2) return y > 0.5 && z > 0.4 ? "dashboard" : "interior";
  return lamp(t) ?? "body";
}

// ---- Colours: a few dozen for the whole car, so that parts stay few.

const COLOURS = 40;
const apart = (a: V3, b: V3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function nearest(palette: V3[], c: V3): number {
  let best = 0, close = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const d = apart(palette[i], c);
    if (d < close) [best, close] = [i, d];
  }
  return best;
}

/** k-means, started from colours that are far from each other. */
function choose(samples: V3[]): V3[] {
  const palette: V3[] = [samples[0]];
  const far = samples.map((s) => apart(s, samples[0]));
  while (palette.length < COLOURS) {
    const next = samples[far.indexOf(Math.max(...far))];
    palette.push(next);
    samples.forEach((s, i) => far[i] = Math.min(far[i], apart(s, next)));
  }
  for (let round = 0; round < 12; round++) {
    const sum = palette.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      const to = sum[nearest(palette, s)];
      for (let c = 0; c < 3; c++) to[c] += s[c];
      to[3]++;
    }
    sum.forEach((s, i) => { if (s[3]) palette[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return palette;
}

const half = (a: Corner, b: Corner): Corner => ({ p: scale(add(a.p, b.p), 0.5), n: unit(add(a.n, b.n)), u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 });
type Cut = { colour: V3; c: [Corner, Corner, Corner] };
const DOTS = [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [2, 2, 1], [1, 2, 2], [2, 1, 2]].map((w) => scale(w as V3, 1 / (w[0] + w[1] + w[2])));

/** Halves a triangle along its longest side down to `fine`, then joins halves that look alike. Gives back the average
 * colour and how far any piece is from it. */
function cut(c: [Corner, Corner, Corner], image: Picture, fine: number, alike: number, out: Cut[]): [V3, number] {
  const sides = [0, 1, 2].map((i) => Math.hypot(...sub(c[i].p, c[(i + 1) % 3].p)));
  const long = sides.indexOf(Math.max(...sides));
  const at = (w: V3) => look(image, w[0] * c[0].u + w[1] * c[1].u + w[2] * c[2].u, w[0] * c[0].v + w[1] * c[1].v + w[2] * c[2].v);
  const texels = Math.max(...[0, 1, 2].map((i) => Math.hypot((c[i].u - c[(i + 1) % 3].u) * image.size[0], (c[i].v - c[(i + 1) % 3].v) * image.size[1])));
  if (sides[long] <= fine || texels < 1) {
    const colour = scale(DOTS.map(at).reduce(add), 1 / DOTS.length);
    out.push({ colour, c });
    return [colour, 0];
  }
  const [a, b, d] = [c[long], c[(long + 1) % 3], c[(long + 2) % 3]];
  const m = half(a, b), from = out.length;
  const [one, far1] = cut([a, m, d], image, fine, alike, out), [two, far2] = cut([m, b, d], image, fine, alike, out);
  const colour = scale(add(one, two), 0.5), far = Math.sqrt(apart(one, two)) / 2 + Math.max(far1, far2);
  if (far < alike) {
    out.length = from;
    out.push({ colour, c });
  }
  return [colour, far];
}

// ---- Writing.

/** Bytes as text that needs no escapes in Blood: 4 bytes in 5 characters from % to z, without the backslash. */
function asText(bytes: Uint8Array): string {
  const whole = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  whole.set(bytes);
  const view = new DataView(whole.buffer), out: string[] = [];
  for (let at = 0; at < whole.length; at += 4) {
    let n = view.getUint32(at, true), five = "";
    for (let i = 0; i < 5; i++) {
      const c = n % 85 + 37;
      five += c === 92 ? "z" : String.fromCharCode(c);
      n = Math.floor(n / 85);
    }
    out.push(five);
  }
  return out.join("");
}

/** A direction folded onto a square, 8 bits a side: `pack_direction` in engine/stage/model.blood, coarser. */
function folded(n: V3): [number, number] {
  const sum = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) || 1;
  let x = n[0] / sum, y = n[1] / sum;
  if (n[2] < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
  return [Math.round(x * 127) & 255, Math.round(y * 127) & 255];
}

interface Group { part: string; row: number; colour: V3; layer: number; body: boolean; tris: [Corner, Corner, Corner][] }

function meshes(g: Group, pivot: V3): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let from = 0; from < g.tris.length;) {
    const names = new Map<string, number>(), corners: { p: V3; n: V3; axis: number }[] = [], index: number[] = [];
    while (from < g.tris.length && corners.length < 65000) {
      const tri = g.tris[from++];
      const flat = cross(sub(tri[1].p, tri[0].p), sub(tri[2].p, tri[0].p)).map(Math.abs);
      const axis = flat.indexOf(Math.max(...flat));
      for (const c of tri) {
        const key = [...c.p.map((x) => Math.round(x * 2e4)), ...folded(c.n), axis].join();
        if (!names.has(key)) names.set(key, corners.push({ p: sub(c.p, pivot), n: c.n, axis }) - 1);
        index.push(names.get(key)!);
      }
    }
    const low = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c.p[i])));
    const size = [0, 1, 2].map((i) => Math.max(1e-6, Math.max(...corners.map((c) => c.p[i])) - low[i]));
    const bytes = new Uint8Array(40 + corners.length * 9 + index.length * 2), view = new DataView(bytes.buffer);
    bytes.set([PARTS.indexOf(g.part), g.row, g.layer, g.body ? 1 : 0, ...g.colour.map((x) => Math.round(x * 255)), Math.round(shelter(g.part) * 255)]);
    view.setUint32(8, corners.length, true);
    view.setUint32(12, index.length, true);
    low.forEach((x, i) => view.setFloat32(16 + i * 4, x, true));
    size.forEach((x, i) => view.setFloat32(28 + i * 4, x, true));
    corners.forEach((c, i) => {
      const at = 40 + i * 9;
      for (let k = 0; k < 3; k++) view.setUint16(at + k * 2, Math.round((c.p[k] - low[k]) / size[k] * 65535), true);
      bytes.set([...folded(c.n), c.axis], at + 6);
    });
    index.forEach((n, i) => view.setUint16(40 + corners.length * 9 + i * 2, n, true));
    out.push(bytes);
  }
  return out;
}

const PARTS = [
  "body", "interior", "dashboard", "steering_wheel", "seat_fl", "seat_fr", "seat_rear", "door_fl", "door_fr", "door_rl", "door_rr",
  "window_fl", "window_fr", "window_rl", "window_rr", "windscreen", "window_back", "bonnet", "boot", "wheel", "caliper",
  "headlight_l", "headlight_r", "tail_l", "tail_r", "indicator_fl", "indicator_fr", "indicator_rl", "indicator_rr", "reverse",
  "plate_front", "plate_rear",
];
/** How much sky a part sees. */
const shelter = (part: string) => /interior|dashboard|seat|steering/.test(part) ? 0.85 : 1;

const folder = Deno.args[0];
if (!folder) throw new Error("usage: bake_car.ts MODEL_FOLDER");
const name = [...Deno.readDirSync(folder)].map((f) => f.name).find((n) => n.endsWith(".obj"))!;
const load = (file: string, w: number, h: number, shrink: number, bright = 1, hide: number[][] = []) => picture(join(folder, `${file}.png`), w, h, shrink, bright, hide);
const images: Record<string, Picture> = {
  int3: await load("s9000int_3", 1024, 1024, 2, 1, [[276, 664, 348, 738], [696, 216, 748, 236]]),
  int4: await load("s9000int_4", 1024, 1024, 4, 1, [[478, 860, 530, 950]]),
  int6: await load("s9000int_6", 1024, 1024, 4, 1, [[764, 236, 850, 264]]),
  int8: await load("s9000int_8", 1024, 512, 2, 1.7),
  int9: await load("s9000int_9", 512, 512, 4),
  lamps: await load("s9000_1", 1024, 1024, 8),
  wheel: await load("s9000_2", 512, 512, 4),
  tyre: await load("s9000_3", 512, 512, 4),
  under: await load("s9000_6", 128, 128, 4),
  engine: await load("s9000_7", 512, 512, 4, 0.6),
};

const tris = readObj(await Deno.readTextFile(join(folder, name))).map((t) => ({ ...t, part: partOf(t) })).filter((t) => t.part);
/** The round badge on the sheet of wheels: a plain disc remains where it was. */
const badge = (t: Tri) => LOOKS[t.paint].image === "wheel" && inside(t, 0, 0.62, 0.365, 1);

/** Where the sheet of lamps shows the two reversing lamps in the red band of the hatch. */
const reversing = (c: Corner[]) => { const u = (c[0].u + c[1].u + c[2].u) / 3, v = (c[0].v + c[1].v + c[2].v) / 3; return u > 0.565 && u < 0.715 && v > 0.85 && v < 0.97; };

const samples: V3[] = [];
for (const t of tris) {
  const { image, flat } = LOOKS[t.paint];
  if (flat || plain(t)) continue;
  const area = Math.hypot(...cross(sub(t.c[1].p, t.c[0].p), sub(t.c[2].p, t.c[0].p))) / 2;
  const count = Math.min(200, Math.ceil(area / (t.part === "dashboard" ? 2e-5 : 2e-4)));
  for (let i = 0; i < count; i++) {
    let a = (i * 0.7548776662) % 1, b = (i * 0.5698402910) % 1;
    if (a + b > 1) [a, b] = [1 - a, 1 - b];
    const mix = (k: "u" | "v") => t.c[0][k] + a * (t.c[1][k] - t.c[0][k]) + b * (t.c[2][k] - t.c[0][k]);
    samples.push(look(images[image!], mix("u"), mix("v")));
  }
}
const step = Math.ceil(samples.length / 40000);
const palette = choose(samples.filter((_, i) => i % step === 0));

const groups = new Map<string, Group>();
function put(part: string, look: Look, colour: V3, c: [Corner, Corner, Corner]) {
  const key = [part, look.row, look.body, ...colour].join();
  if (!groups.has(key)) groups.set(key, { part, row: look.row, colour, layer: look.glass ? 1 : 0, body: !!look.body, tris: [] });
  groups.get(key)!.tris.push(c);
}
for (const t of tris) {
  const l = LOOKS[t.paint];
  if (t.part!.startsWith("plate")) put(t.part!, { row: GLOSS }, [0.92, 0.92, 0.9], t.c);
  else if (badge(t)) put(t.part!, { row: SHINY }, [0.6, 0.61, 0.62], t.c);
  else if (l.flat ?? plain(t)) put(t.part!, l, l.flat ?? plain(t)!, t.c);
  else {
    const out: Cut[] = [];
    cut(t.c, images[l.image!], l.fine!, l.alike ?? 0.13, out);
    for (const p of out) put(t.part === "boot" && l.image === "lamps" && reversing(p.c) ? "reverse" : t.part!, l, palette[nearest(palette, p.colour)], p.c);
  }
}

// The edge of a pane catches the light, which is what shows that a window moves.
const EDGE: Look = { row: SHINY };
for (const part of PARTS.filter((p) => /^window_[fr][lr]$/.test(p))) {
  const sides = new Map<string, [Corner, Corner, Corner]>(), name = (c: Corner) => c.p.map((x) => x.toFixed(4)).join();
  for (const t of tris.filter((t) => t.part === part)) {
    for (let i = 0; i < 3; i++) {
      const [a, b, c] = [t.c[i], t.c[(i + 1) % 3], t.c[(i + 2) % 3]], key = [name(a), name(b)].sort().join(" ");
      // A side that two triangles share is not an edge.
      if (!sides.delete(key)) sides.set(key, [a, b, c]);
    }
  }
  for (const [a, b, c] of sides.values()) {
    const along = unit(sub(b.p, a.p)), to = sub(c.p, a.p), inwards = scale(unit(sub(to, scale(along, dot(to, along)))), 0.006);
    const [d, e] = [a, b].map((x) => ({ ...x, p: add(x.p, inwards) }));
    for (const f of [[a, b, e], [a, e, d], [b, a, e], [e, a, d]]) put(part, EDGE, [0.42, 0.56, 0.52], f as [Corner, Corner, Corner]);
  }
}

// ---- Numbers: hinges, wheels, windows, plates.

const made = (part: string) => [...groups.values()].filter((g) => g.part === part).flatMap((g) => g.tris);
const pointsOf = (part: string) => made(part).flatMap((c) => c.map((x) => x.p));
function box(points: V3[]): { low: V3; high: V3 } {
  const pick = (f: (...x: number[]) => number) => [0, 1, 2].map((i) => points.reduce((m, p) => f(m, p[i]), points[0][i])) as V3;
  return { low: pick(Math.min), high: pick(Math.max) };
}
/** The way a part faces: area times direction, summed. */
const facing = (part: string) => unit(made(part).map((c) => cross(sub(c[1].p, c[0].p), sub(c[2].p, c[0].p))).reduce(add));
const center = (part: string) => { const b = box(pointsOf(part)); return scale(add(b.low, b.high), 0.5); };

const side2 = ["fl", "fr", "rl", "rr"];
const out = side2.map((_, i) => i % 2 ? -1 : 1);
// The author's own hinge points, one per part.
const doorAt = [ours(-0.895, 0.901, -0.023), ours(0.895, 0.9, -0.023), ours(-0.915, -0.24, -0.01), ours(0.915, -0.24, -0.01)];
const wheelAt = [[-FRONT[0], FRONT[1]], [FRONT[0], FRONT[1]], [-REAR[0], REAR[1]], [REAR[0], REAR[1]]]
  .map(([x, z]): V3 => [x * SIZE, TYRE * SIZE, (z - AHEAD) * SIZE]);
// Side glass is curved: it goes down on an arc that ends upright, so it stays between the two skins of the door.
const windows = side2.map((s, i) => {
  const b = box(pointsOf(`window_${s}`)), n = facing(`window_${s}`), at = center(`window_${s}`);
  const face = unit([out[i] * Math.abs(n[0]), Math.abs(n[1]), 0]), lean = Math.asin(face[1]);
  const radius = (b.high[1] - b.low[1]) * 0.97 / Math.sin(lean);
  const point = sub(at, scale(face, radius));
  return { point, axis: [0, 0, -out[i]], open: lean * 180 / Math.PI };
});
const wheelBox = box(pointsOf("wheel"));
// The rim is a flat ring, so its thinnest direction is the steering column.
const rim = pointsOf("steering_wheel"), hub = center("steering_wheel");
let column: V3 = [0, 0, -1], thin = Infinity;
for (let a = 0; a < 90; a += 0.5) {
  const way: V3 = [0, Math.sin(a * Math.PI / 180), -Math.cos(a * Math.PI / 180)];
  const along = rim.map((p) => dot(p, way)), thick = along.reduce((m, x) => Math.max(m, x)) - along.reduce((m, x) => Math.min(m, x));
  if (thick < thin) [column, thin] = [way, thick];
}
const all = box(tris.filter((t) => !/wheel|caliper/.test(t.part!)).flatMap((t) => t.c.map((c) => c.p)));
const bonnetAt = ours(0, 0.979, 0.283), bootAt = ours(0, -1.281, 0.741);
const plate = (part: string) => {
  const b = box(pointsOf(part));
  return { center: center(part), normal: facing(part), width: b.high[0] - b.low[0], height: Math.hypot(b.high[1] - b.low[1], b.high[2] - b.low[2]) };
};
const numbers = {
  about: "Car space: metres, x left, y up, z ahead, origin on the ground halfway between the axles. Angles in degrees, right-handed about the axis. Written by tools/assets/bake_car.ts.",
  size: { low: all.low, high: all.high },
  wheelbase: 2.672,
  track: { front: wheelAt[0][0] * 2, rear: wheelAt[2][0] * 2 },
  wheel: { radius: TYRE * SIZE, width: wheelBox.high[0] - wheelBox.low[0], centers: Object.fromEntries(side2.map((s, i) => [`wheel_${s}`, wheelAt[i]])) },
  doors: Object.fromEntries(side2.map((s, i) => [`door_${s}`, { point: doorAt[i], axis: [0, -out[i], 0], open: i < 2 ? 65 : 62 }])),
  bonnet: { point: bonnetAt, axis: [-1, 0, 0], open: 52 },
  boot: { point: bootAt, axis: [1, 0, 0], open: 72 },
  windows: Object.fromEntries(side2.map((s, i) => [`window_${s}`, windows[i]])),
  steering_wheel: { center: hub, axis: column, radius: (box(rim).high[0] - box(rim).low[0]) / 2 },
  plates: { plate_front: plate("plate_front"), plate_rear: plate("plate_rear") },
  lamps: Object.fromEntries(PARTS.filter((p) => /light|tail|indicator|reverse/.test(p) && pointsOf(p).length).map((p) => [p, { center: center(p), normal: facing(p) }])),
};

const round = (x: number) => +x.toFixed(4);
const target = join(root, "engine/assets/car");
await Deno.mkdir(target, { recursive: true });
await Deno.writeTextFile(join(target, "car.json"), JSON.stringify(numbers, (_, x) => typeof x === "number" ? round(x) : x, 1).replace(/\[\s+([-\d.,\s]+?)\s+\]/g, (_, x) => `[${x.replace(/\s+/g, " ")}]`) + "\n");

const f = (x: number) => { const s = String(round(x)); return s.includes(".") ? s : `${s}.0`; };
const v = (p: number[]) => `math.Vec3 { x: ${f(p[0])}, y: ${f(p[1])}, z: ${f(p[2])} }`;
const hinge = (h: { point: V3; axis: number[]; open: number }) => `Hinge { point: ${v(h.point)}, axis: ${v(h.axis)}, open: ${f(h.open * Math.PI / 180)} }`;
const list = <T>(items: T[], write: (x: T) => string) => `[\n${items.map((x) => `    ${write(x)},\n`).join("")}]`;
await Deno.writeTextFile(join(target, "numbers.blood"), `namespace car_shape

// Written by tools/assets/bake_car.ts: the same numbers as car.json. Sides are in the order front left, front right,
// rear left, rear right.

pub const LOW: math.Vec3 = ${v(all.low)}
pub const HIGH: math.Vec3 = ${v(all.high)}
pub const WHEEL_RADIUS: f32 = ${f(TYRE * SIZE)}
pub const WHEEL_WIDTH: f32 = ${f(numbers.wheel.width)}
pub const WHEELS: [math.Vec3; 4] = ${list(wheelAt, v)}
pub const DOORS: [Hinge; 4] = ${list(Object.values(numbers.doors), hinge)}
pub const BONNET: Hinge = ${hinge(numbers.bonnet as never)}
pub const BOOT: Hinge = ${hinge(numbers.boot as never)}
/// Windows go down on an arc: a turn about a line far inside the car.
pub const WINDOWS: [Hinge; 4] = ${list(windows, hinge)}
pub const STEERING_CENTER: math.Vec3 = ${v(hub)}
/// Points at the driver.
pub const STEERING_AXIS: math.Vec3 = ${v(column)}

/// Names of [[Part]], in order.
pub const PART_NAMES: [str; ${PARTS.length}] = [${PARTS.map((p) => `"${p}"`).join(", ")}]
`);

const chunks = [...groups.values()].flatMap((g) => meshes(g, g.part === "wheel" || g.part === "caliper" ? wheelAt[0] : [0, 0, 0]));
const bytes = new Uint8Array(4 + chunks.reduce((n, c) => n + c.length, 0));
new DataView(bytes.buffer).setUint32(0, chunks.length, true);
let at = 4;
for (const c of chunks) { bytes.set(c, at); at += c.length; }
const text = asText(bytes);
await Deno.writeTextFile(join(target, "mesh.blood"), `namespace car_shape

// Written by tools/assets/bake_car.ts. \`Reader\` in car.blood takes it apart.
const MESH: str = "${text}"
`);

const count = new Map<string, number>();
for (const g of groups.values()) count.set(g.part, (count.get(g.part) ?? 0) + g.tris.length);
console.log(Object.fromEntries(count));
console.log(`${[...count.values()].reduce((a, b) => a + b)} triangles, ${chunks.length} meshes, ${(text.length / 1e6).toFixed(1)} MB`);
