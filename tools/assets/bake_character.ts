// Makes engine/assets/private/looks.pack from the free character that engine/assets/README.md names:
//   deno run -A --no-config --no-lock tools/assets/bake_character.ts fbx_all_assets.zip pbr_textures.zip WORK_FOLDER [--size 2048]
// The licence forbids passing the character on, so neither the downloads nor the pack may ever be committed. WORK_FOLDER
// must be outside the repo; what is already unpacked there is used again. BLENDER may name another Blender.
import { join, relative, resolve } from "node:path/posix";
import { fileURLToPath } from "node:url";
import { readPng } from "../stage/images.ts";
import { run } from "../stage/shell.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const wanted = Deno.args.indexOf("--size");
const SIZE = wanted < 0 ? 1024 : Number(Deno.args[wanted + 1]);
const [models, pictures, workArg] = Deno.args.filter((_, i) => wanted < 0 || (i !== wanted && i !== wanted + 1));
if (!workArg || (SIZE !== 1024 && SIZE !== 2048)) throw new Error("give fbx_all_assets.zip, pbr_textures.zip and a work folder; --size is 1024 or 2048");
const work = resolve(workArg);
if (!relative(resolve(root), work).startsWith("..")) throw new Error("the work folder must be outside the repo");

/** Part of a picture that goes into a cell of a material. Sizes are shares of the whole. */
interface Cell {
  /** The material's name in the model. */
  of: string;
  files: [base: string, normal: string, orm: string];
  /** Corner and size in our picture. */
  to: [x: number, y: number, side: number];
  /** Corner and size of the part of theirs that is used. */
  from?: [x: number, y: number, width: number, height: number];
  /** Normals whose green points down, as Unreal wants them. */
  down?: boolean;
  /** One roughness for all of it. */
  rough?: number;
  kind?: number;
}
const files = (folder: string, base: string, rest: string): Cell["files"] =>
  [`${folder}/${base}_BaseColor.png`, `${folder}/${rest}_Unity_Normal.png`, `${folder}/${rest}_OcclusionRoughnessMetallic.png`];
const full: Cell["to"] = [0, 0, 1];
const arms = "Arms/T_Quantum_Basemesh_Arms_";
/** Small things share a picture, or the file would be twice as large. */
const MATERIALS: Cell[][] = [
  [{ of: "M_Head", files: files("Body", "T_Head", "T_Head"), to: full }],
  [{ of: "M_Quantum_Arms", files: [`${arms}BaseColor.1003.png`, `${arms}Normal.1003.png`, `${arms}OcclusionRoughnessMetallic.1003.png`], to: full, down: true }],
  [{ of: "M_Jeans", files: files("Jeans", "T_Jeans_Bege", "T_Jeans"), to: full }],
  [{ of: "M_Shirt_RolledUp", files: files("Shirt_RolledUp", "T_Shirt_RolledUp_Blue", "T_Shirt_RolledUp"), to: full }],
  [{ of: "M_Bulletproof_Light", files: files("Bulletproof", "T_Bulletproof_Bege", "T_Bulletproof_Light"), to: full }],
  [
    { of: "M_Cap", files: files("Cap", "T_Cap_Bege", "T_Cap"), to: [0, 0, 0.5] },
    { of: "M_Drops_Tactical", files: files("Drops", "T_Drops_Tactical_Bege", "T_Drops_Tactical"), to: [0.5, 0, 0.5], from: [0, 0.25, 0.5, 0.75] },
    { of: "M_Holster_Hard", files: files("Holdster_Hard", "M_Holster_Hard_Bege", "M_Holster_Hard"), to: [0, 0.5, 0.5] },
    { of: "M_Pistol", files: files("Weapon", "Pistol", "Pistol"), to: [0.5, 0.5, 0.5] },
  ],
  [
    { of: "M_Eyeball", files: files("Body", "T_Eyeball", "T_Eyeball"), to: [0, 0, 0.5], rough: 0.08, kind: 2 },
    { of: "M_Eyelashesh", files: files("Body", "T_Eyelashesh", "T_Eyelashesh"), to: [0.5, 0, 0.5], kind: 1 },
    { of: "M_Patches", files: ["Patch/T_Patches_BaseColor.jpg", "Patch/T_Patches_Unity_Normal.png", "Patch/T_Patches_OcclusionRoughnessMetallic.png"], to: [0, 0.5, 0.5] },
  ],
];

const CAP = ["Cap", "SKM_Patch_Flag_Cap"];
const VEST = ["Bulletproof", "Drops_1", "SKM_Patch_Back"];
const HOLSTER = ["Holster_Hard", "Pistol_Leg"];
const PERSON = ["Head", "Eye", "Eyelashes", "Quantum_Arms", "Jeans_Tactic", "Shirt_RolledUp"];
/** Look 1 is the character as delivered. */
const LOOKS = [
  [...PERSON, ...CAP, ...VEST, ...HOLSTER],
  PERSON,
  [...PERSON, ...CAP],
  [...PERSON, ...VEST],
  [...PERSON, ...CAP, ...HOLSTER],
];

// ---- Unpacking and fitting

const own = join(work, "source");
await Deno.mkdir(own, { recursive: true });
await run("unzip", ["-n", "-q", resolve(models), "FBX/SKM_Character.fbx", "-d", own]);
await run("unzip", ["-n", "-q", resolve(pictures), ...MATERIALS.flat().flatMap((c) => c.files.map((f) => `PBR_Textures/${f}`)), "-d", own]);
const said = await run(Deno.env.get("BLENDER") ?? "/Applications/Blender.app/Contents/MacOS/Blender", [
  ..."--background --factory-startup --python-exit-code 1 --python".split(" "), join(root, "tools/assets/fit_character.py"),
  "--", join(own, "FBX/SKM_Character.fbx"), join(root, "engine/assets/people.motion"), work,
]);
console.log(said.split("\n").filter((l) => /^(fit|piece|geometry)|triangles are/.test(l)).join("\n"));

interface Piece {
  object: string; material: string; first: number; count: number;
  all: [number, number]; vest: [number, number] | null;
}
const shape: { vertices: number; indices: number; pieces: Piece[] } = JSON.parse(await Deno.readTextFile(join(work, "geometry.json")));
const geometry = await Deno.readFile(join(work, "geometry.bin"));
const vertices = geometry.subarray(0, shape.vertices * 48);
const indices = geometry.subarray(shape.vertices * 48);
if (indices.length !== shape.indices * 4) throw new Error("geometry.bin has the wrong size");

// ---- Pictures

const linear = Float32Array.from({ length: 256 }, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const encode = (x: number) => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055));
enum Sort { Color, Normal, Plain }

/** The average of every block of `across` by `down` texels: colour as light, normals made one unit long again. */
function shrink(from: Uint8Array, width: number, box: number[], across: number, down: number, sort: Sort): Uint8Array {
  const [left, top, w, h] = [box[0], box[1], box[2] / across, box[3] / down];
  if (![left, top, w, h].every(Number.isInteger)) throw new Error("a cell does not fall on whole texels");
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let [r, g, b, a, all] = [0, 0, 0, 0, 0];
      for (let j = 0; j < down; j++) {
        let i = ((top + y * down + j) * width + left + x * across) * 4;
        for (let k = 0; k < across; k++, i += 4) {
          // Colour behind a hole must not leak into the edge.
          const share = sort === Sort.Color ? from[i + 3] + 0.01 : 1;
          const read = (c: number) => sort === Sort.Color ? linear[from[i + c]] : from[i + c];
          r += read(0) * share;
          g += read(1) * share;
          b += read(2) * share;
          a += from[i + 3];
          all += share;
        }
      }
      const to = (y * w + x) * 4;
      if (sort === Sort.Color) out.set([encode(r / all), encode(g / all), encode(b / all)], to);
      else if (sort === Sort.Plain) out.set([Math.round(r / all), Math.round(g / all), Math.round(b / all)], to);
      else {
        const n = [r, g, b].map((v) => v / all / 127.5 - 1);
        const long = Math.hypot(...n) || 1;
        out.set(n.map((v) => Math.round((v / long + 1) * 127.5)), to);
      }
      out[to + 3] = Math.round(a / (across * down));
    }
  }
  return out;
}

/** All mips of one picture. They take long and rarely change, so the work folder keeps them under a name made from their recipe. */
async function picture(cells: Cell[], which: number): Promise<Uint8Array> {
  const recipe = new TextEncoder().encode(JSON.stringify([SIZE, which, cells]));
  const name = new Uint8Array(await crypto.subtle.digest("SHA-256", recipe)).toHex().slice(0, 16);
  const kept = join(work, `picture-${name}.bin`);
  try {
    return await Deno.readFile(kept);
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  const sort = [Sort.Color, Sort.Normal, Sort.Plain][which];
  const image = new Uint8Array(SIZE * SIZE * 4);
  const empty = [[90, 90, 90, 255], [128, 128, 255, 255], [255, 200, 0, 255]][which];
  for (let i = 0; i < image.length; i += 4) image.set(empty, i);
  for (const c of cells) {
    const source = await readPng(join(own, "PBR_Textures", c.files[which]));
    const width = Math.sqrt(source.length / 4);
    const [x, y, side] = c.to.map((v) => v * SIZE);
    const box = (c.from ?? [0, 0, 1, 1]).map((v) => v * width);
    const small = shrink(source, width, box, box[2] / side, box[3] / side, sort);
    for (let i = 0; i < small.length; i += 4) {
      if (which === 1 && c.down) small[i + 1] = 255 - small[i + 1];
      if (which === 2 && c.rough !== undefined) small[i + 1] = Math.round(c.rough * 255);
      if (which > 0 || c.kind !== 1) small[i + 3] = 255;
    }
    for (let row = 0; row < side; row++) image.set(small.subarray(row * side * 4, (row + 1) * side * 4), ((y + row) * SIZE + x) * 4);
  }
  const levels: Uint8Array[] = [image];
  for (let side = SIZE; side > 1; side >>= 1) levels.push(shrink(levels.at(-1)!, side, [0, 0, side, side], 2, 2, sort));
  const bytes = new Uint8Array(await new Blob(levels as BlobPart[]).arrayBuffer());
  await Deno.writeFile(`${kept}.draft`, bytes);
  await Deno.rename(`${kept}.draft`, kept);
  return bytes;
}

// ---- The pack

const cellOf = (piece: Piece) => {
  const material = MATERIALS.findIndex((cells) => cells.some((c) => c.of === piece.material));
  if (material < 0) throw new Error(`no pictures for ${piece.material}`);
  return { material, cell: MATERIALS[material].find((c) => c.of === piece.material)! };
};
const view = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength);
for (const piece of shape.pieces) {
  const { cell } = cellOf(piece);
  if (cell.to === full) continue;
  const [x, y, side] = cell.to;
  const [left, top, width, height] = cell.from ?? [0, 0, 1, 1];
  // Half a texel inside the cell, so that the neighbour never shows.
  const inset = 0.5 / SIZE / side;
  for (let i = piece.first; i < piece.first + piece.count; i++) {
    const at = i * 48 + 36;
    const u = (view.getFloat32(at, true) - left) / width;
    const v = (view.getFloat32(at + 4, true) - top) / height;
    if (Math.min(u, v) < -0.05 || Math.max(u, v) > 1.05) throw new Error(`${piece.object} reaches outside its cell: ${u} ${v}`);
    const inside = (t: number) => Math.min(1 - inset, Math.max(inset, t)) * side;
    view.setFloat32(at, x + inside(u), true);
    view.setFloat32(at + 4, y + inside(v), true);
  }
}

const looks: number[] = [];
const parts: number[] = [];
for (const [n, worn] of LOOKS.entries()) {
  const first = parts.length / 4;
  for (const name of worn) {
    const pieces = shape.pieces.filter((p) => p.object === name);
    if (!pieces.length) throw new Error(`the model has no ${name}`);
    for (const p of pieces) {
      const { material, cell } = cellOf(p);
      parts.push(...(worn.includes("Bulletproof") && p.vest ? p.vest : p.all), material, cell.kind ?? 0);
    }
  }
  looks.push(first, parts.length / 4 - first, 0, 0);
  let corners = 0;
  for (let i = first * 4; i < parts.length; i += 4) corners += parts[i + 1];
  console.log(`look ${n + 1}: ${parts.length / 4 - first} parts, ${corners / 3} triangles: ${worn.join(" ")}`);
}

const words = (list: number[]) => new Uint8Array(new Uint32Array(list).buffer);
const round = (n: number) => Math.ceil(n / 16) * 16;
const blocks = [words(looks), words(parts), vertices, indices];
const starts: number[] = [];
let at = 64;
for (const b of blocks) {
  starts.push(at);
  at = round(at + b.length);
}
const mips = Math.log2(SIZE) + 1;
const header = [0x4b4f4f4c, 1, LOOKS.length, parts.length / 4, MATERIALS.length, shape.vertices, shape.indices, MATERIALS.length * 3, SIZE, mips, ...starts, at, 0];
const folder = join(root, "engine/assets/private");
await Deno.mkdir(folder, { recursive: true });
const draft = join(folder, "looks.draft");
const file = await Deno.open(draft, { write: true, create: true, truncate: true });
let written = 0;
const write = async (bytes: Uint8Array) => {
  for (let i = 0; i < bytes.length;) i += await file.write(bytes.subarray(i));
  written += bytes.length;
};
await write(words(header));
for (const [i, b] of blocks.entries()) {
  await write(b);
  await write(new Uint8Array((starts[i + 1] ?? at) - written));
}
for (const cells of MATERIALS) {
  for (const which of [0, 1, 2]) await write(await picture(cells, which));
}
file.close();
await Deno.rename(draft, join(folder, "looks.pack"));
console.log(`looks.pack: ${LOOKS.length} looks, ${shape.vertices} vertices, ${shape.indices / 3} triangles, ${MATERIALS.length} materials of ${SIZE}, ${(written / 1e6).toFixed(1)} MB`);
