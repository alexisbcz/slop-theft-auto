// Works out the light of a demo with tools/light, and only when something that matters has changed.
import { createHash } from "node:crypto";
import { dirname, join } from "node:path/posix";
import { Demo } from "../../engine/host_web/demo.js";
import * as paths from "./paths.ts";
import { show } from "./progress.ts";
import { modified, Problem, run } from "./shell.ts";

const ROWS = 64;

/** Average colour of every material, from its row in the shaders and the smallest mip of its texture. */
async function paints(): Promise<Uint8Array> {
  const read = (name: string) => Deno.readTextFile(join(paths.shaderSource, name));
  const text = await read("materials.wgsl") + await read("street_materials.wgsl");
  const pack = await Deno.open(paths.materialFile);
  const head = new Uint8Array(16);
  await pack.read(head);
  const [size, layers] = new Uint32Array(head.buffer);
  let at = 16;
  for (let side = size; side > 1; side >>= 1) at += side * side * 4 * layers;
  await pack.seek(at, Deno.SeekMode.Start);
  const last = new Uint8Array(layers * 4);
  await pack.read(last);
  pack.close();
  const out = new Float32Array(ROWS * 4).fill(0.5);
  for (const row of text.matchAll(/case (\d+)u: \{ return \w+\(vec3f\(([^)]*)\), ([\d.]+)/g)) {
    const i = Number(row[1]);
    const color = row[2].split(",").map(Number);
    for (let c = 0; c < 3; c++) {
      const s = last[i * 4 + c] / 255;
      const texture = Number(row[3]) > 0 && i < layers ? (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) : 1;
      out[i * 4 + c] = Math.min(color[c % color.length] * texture, 1);
    }
  }
  // Bulbs shine; they must not stand in their own light.
  const glow = Number(text.match(/const GLOW: u32 = (\d+)u/)?.[1]);
  for (let i = 0; i < ROWS; i++) out[i * 4 + 3] = i === glow ? 0 : 1;
  return new Uint8Array(out.buffer);
}

/** The model and the request, one after the other. Empty when the demo asks for no light. */
async function describe(name: string, from: "mac" | "web"): Promise<Uint8Array> {
  if (from === "web") {
    const demo = await Demo.load(await Deno.readFile(paths.wasmFile(name)), await Deno.readFile(paths.motionFile));
    const request = demo.light();
    if (!request) return new Uint8Array();
    const model = demo.model()!;
    const both = new Uint8Array(model.length + request.length);
    both.set(model);
    both.set(request, model.length);
    return both;
  }
  const file = await Deno.makeTempFile();
  await run(paths.hostFile, ["--library", paths.libraryFile(name), "--motion", paths.motionFile, "--describe", file]);
  const bytes = await Deno.readFile(file);
  await Deno.remove(file);
  return bytes;
}

async function buildTool() {
  const folder = join(paths.root, "tools/light");
  const newest = Math.max(...await Promise.all([...Deno.readDirSync(folder)].map((f) => modified(join(folder, f.name)))));
  if (await modified(paths.lightTool) > newest) return;
  const draft = `${paths.lightTool}.${Deno.pid}`;
  await run("blood", ["build", "light.main", "-o", draft], paths.root);
  await Deno.rename(draft, paths.lightTool);
}

/** Runs the light tool, which prints "progress 40" as it goes. */
async function work(name: string, args: string[], tell: (done: number) => void) {
  const tool = new Deno.Command(paths.lightTool, { args, stdin: "null", stdout: "null", stderr: "piped" }).spawn();
  let said = "";
  let rest = "";
  for await (const text of tool.stderr.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const progress = line.match(/^progress (\d+)$/);
      if (progress) tell(Number(progress[1]) / 100);
      else said += `${line}\n`;
    }
  }
  said += rest;
  if (!(await tool.status).success) throw new Problem(`the light of ${name} failed:\n${said.trim()}`);
}

export async function buildLight(name: string, from: "mac" | "web") {
  const place = await describe(name, from);
  const file = paths.lightFile(name);
  if (!place.length) return;
  await show("Building the light tool", buildTool);
  const colors = await paints();
  const tool = createHash("sha256");
  for (const f of [...Deno.readDirSync(join(paths.root, "tools/light"))].map((f) => f.name).sort()) {
    if (!f.endsWith("_tests.blood")) tool.update(await Deno.readFile(join(paths.root, "tools/light", f)));
  }
  const key = tool.update(colors).update(place).digest("hex");
  const mark = `${file}.key`;
  if (await modified(file) && await Deno.readTextFile(mark).catch(() => "") === key) return;
  await Deno.mkdir(dirname(file), { recursive: true });
  const input = `${file}.${Deno.pid}.input`;
  const whole = new Uint8Array(colors.length + place.length);
  whole.set(colors);
  whole.set(place, colors.length);
  await Deno.writeFile(input, whole);
  try {
    await show(`Working out the light of ${name}`, (tell) => work(name, [input, file], tell));
  } finally {
    await Deno.remove(input);
  }
  await Deno.writeTextFile(mark, key);
}
