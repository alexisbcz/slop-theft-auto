// Packs the material textures into one file that both hosts load as they are, mips included, so that both draw the
// same texels. Colour keeps roughness in its alpha; detail holds the normal, then hollows, then metal.
import { dirname, join } from "node:path/posix";
import { readPng } from "../stage/images.ts";
import * as paths from "../stage/paths.ts";
import { modified, Problem } from "../stage/shell.ts";

const list = join(paths.root, "tools/assets/materials.json");
const linear = Float32Array.from({ length: 256 }, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const encode = (x: number) => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055));

/** Halves an image. Colour is averaged as light, normals are made one unit long again. */
function halve(from: Uint8Array, side: number, color: boolean): Uint8Array {
  const half = side >> 1;
  const out = new Uint8Array(half * half * 4);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      const at = [0, 4, side * 4, side * 4 + 4].map((o) => (y * 2 * side + x * 2) * 4 + o);
      const to = (y * half + x) * 4;
      if (color) {
        for (let c = 0; c < 3; c++) out[to + c] = encode(at.reduce((sum, i) => sum + linear[from[i + c]], 0) / 4);
      } else {
        const n = [0, 1].map((c) => at.reduce((sum, i) => sum + from[i + c] / 127.5 - 1, 0) / 4);
        for (let c = 0; c < 2; c++) out[to + c] = Math.round((n[c] + 1) * 127.5);
        out[to + 2] = Math.round(at.reduce((sum, i) => sum + from[i + 2], 0) / 4);
      }
      out[to + 3] = Math.round(at.reduce((sum, i) => sum + from[i + 3], 0) / 4);
    }
  }
  return out;
}

async function layer(name: string | null, size: number): Promise<[Uint8Array, Uint8Array]> {
  const color = new Uint8Array(size * size * 4).fill(255);
  const detail = new Uint8Array(size * size * 4).fill(255);
  if (!name) {
    for (let i = 0; i < detail.length; i += 4) detail.set([128, 128, 255, 0], i);
    return [color, detail];
  }
  const read = (kind: string) => readPng(join(paths.materialSource, name, `${name}_${kind}.png`));
  const [base, normal, orm] = await Promise.all(["basecolor", "normal", "orm"].map(read));
  if (base.length !== color.length) throw new Problem(`${name}: the textures must be ${size} x ${size}`);
  for (let i = 0; i < color.length; i += 4) {
    color.set([base[i], base[i + 1], base[i + 2], orm[i + 1]], i);
    // The files count y upwards; ours grows with the texture.
    detail.set([normal[i], 255 - normal[i + 1], orm[i], orm[i + 2]], i);
  }
  return [color, detail];
}

export async function buildMaterials() {
  const { size, layers }: { size: number; layers: (string | null)[] } = JSON.parse(await Deno.readTextFile(list));
  const pictures = layers.flatMap((name) => name ? ["basecolor", "normal", "orm"].map((kind) => join(paths.materialSource, name, `${name}_${kind}.png`)) : []);
  const newest = Math.max(...await Promise.all([list, new URL(import.meta.url).pathname, ...pictures].map(modified)));
  if (await modified(paths.materialFile) > newest) return;
  const pairs = await Promise.all(layers.map((name) => layer(name, size)));
  const mips = Math.log2(size) + 1;
  await Deno.mkdir(dirname(paths.materialFile), { recursive: true });
  const draft = `${paths.materialFile}.draft`;
  const file = await Deno.open(draft, { write: true, create: true, truncate: true });
  const write = async (bytes: Uint8Array) => {
    for (let at = 0; at < bytes.length;) at += await file.write(bytes.subarray(at));
  };
  await write(new Uint8Array(new Uint32Array([size, layers.length, mips, 0]).buffer));
  for (const kind of [0, 1]) {
    let images = pairs.map((p) => p[kind]);
    for (let side = size; side >= 1; side >>= 1) {
      for (const image of images) await write(image);
      if (side > 1) images = images.map((image) => halve(image, side, kind === 0));
    }
  }
  file.close();
  await Deno.rename(draft, paths.materialFile);
}
