// Finds the parts of a model that cost the most triangles in one picture, from the packet and the model.
import { join } from "node:path/posix";
import * as paths from "./paths.ts";

export interface Part {
  /** What it is made of, the largest share first. */
  materials: string;
  triangles: number;
  /** How often it stands in the picture itself, and in shadows and mirrors. */
  copies: number;
  elsewhere: number;
  /** Triangles drawn in all passes together. */
  drawn: number;
  /** Width in metres, and in pixels for its nearest copy in the picture. */
  metres: number;
  pixels: number;
  triangles_per_pixel: number;
  /** Where the nearest copy stands, in the picture if there is one there. */
  near: number[];
}

const VERTEX = 32;
const VIEWS = 11;
// The lists of the camera: solid, glass and mirrors.
const CAMERA = new Set([0, 3, 4]);

async function materialNames(): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  for (const file of ["materials.wgsl", "street_materials.wgsl"]) {
    const text = await Deno.readTextFile(join(paths.shaderSource, file));
    for (const m of text.matchAll(/case (\d+)u: \{.*?\}\s*\/\/ ([^:,\n]+)/g)) names.set(Number(m[1]), m[2].trim());
  }
  return names;
}

export async function heavyParts(folder: string, tick: number, height: number): Promise<Part[]> {
  let model: Uint8Array;
  try {
    model = await Deno.readFile(join(folder, "model"));
  } catch {
    return [];
  }
  const packet = await Deno.readFile(join(folder, `${tick}.packet`));
  const layout = JSON.parse(await Deno.readTextFile(paths.graphFile)).packet;
  const p = new DataView(packet.buffer);
  const m = new DataView(model.buffer);
  const word = (i: number) => p.getUint32(i * 4, true);
  const people = word(6);
  const placements = layout.header + layout.globals + word(2) * layout.shape + word(3) * layout.glyph +
    people * (layout.person + layout.bones * layout.bone) + word(7) * layout.sign;
  const draws = placements + word(8) * layout.placement;
  // Globals start with three matrices, then the eye and the lens.
  const eye = [0, 1, 2].map((i) => p.getFloat32(layout.header + 192 + i * 4, true));
  const zoom = p.getFloat32(layout.header + 192 + 36, true);
  const indices = 16 + m.getUint32(4, true) * VERTEX;

  const parts = new Map<number, { indices: number; drawn: number; places: number[]; others: number[] }>();
  let at = 0;
  for (let view = 0; view < VIEWS; view++) {
    for (let i = 0; i < word(9 + view); i++, at++) {
      const [first, count, from, copies] = [0, 4, 8, 12].map((o) => p.getUint32(draws + at * layout.draw + o, true));
      const part = parts.get(first) ?? { indices: count, drawn: 0, places: [], others: [] };
      parts.set(first, part);
      part.drawn += count / 3 * copies;
      const list = CAMERA.has(view) ? part.places : part.others;
      for (let c = 0; c < copies; c++) list.push(from + c);
    }
  }

  const names = await materialNames();
  const heaviest = [...parts].sort((a, b) => b[1].drawn - a[1].drawn).slice(0, 25);
  return heaviest.map(([first, part]) => {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    const made = new Map<number, number>();
    for (let i = 0; i < part.indices; i++) {
      const v = 16 + m.getUint32(indices + (first + i) * 4, true) * VERTEX;
      for (let a = 0; a < 3; a++) {
        const x = m.getFloat32(v + a * 4, true);
        low[a] = Math.min(low[a], x);
        high[a] = Math.max(high[a], x);
      }
      const material = m.getUint32(v + 24, true) & 255;
      made.set(material, (made.get(material) ?? 0) + 1);
    }
    const metres = Math.hypot(...high.map((x, a) => x - low[a]));
    const center = high.map((x, a) => (x + low[a]) / 2);
    let nearest = { far: Infinity, place: center };
    for (const i of part.places.length ? part.places : part.others) {
      const f = [0, 1, 2, 4, 5, 6, 7].map((k) => p.getFloat32(placements + i * layout.placement + k * 4, true));
      const place = turn(f.slice(3), center).map((x, a) => x + f[a]);
      const far = Math.hypot(...place.map((x, a) => x - eye[a]));
      if (far < nearest.far) nearest = { far, place };
    }
    const triangles = part.indices / 3;
    const pixels = part.places.length === 0 ? 0 : Math.min(metres / Math.max(nearest.far, metres / 2, 0.05) * zoom * height / 2, height * 4);
    return {
      materials: [...made].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([i]) => names.get(i) ?? `material ${i}`).join(" and "),
      triangles,
      copies: part.places.length,
      elsewhere: part.others.length,
      drawn: part.drawn,
      metres: Math.round(metres * 100) / 100,
      pixels: Math.round(pixels),
      // Half of its triangles face away, and a part fills about half of the square around it.
      triangles_per_pixel: pixels ? Math.round(triangles / (pixels * pixels * 0.5) * 1000) / 1000 : 0,
      near: nearest.place.map((x) => Math.round(x * 10) / 10),
    };
  });
}

function turn([x, y, z, w]: number[], v: number[]): number[] {
  const t = [y * v[2] - z * v[1], z * v[0] - x * v[2], x * v[1] - y * v[0]].map((n) => n * 2);
  return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
}
