// Turns sources into what the hosts load: Metal and WGSL shaders, the Mac host, and demo libraries.
import { dirname, join } from "node:path/posix";
import { buildMaterials } from "../assets/materials.ts";
import { buildLight } from "./light.ts";
import * as paths from "./paths.ts";
import { show } from "./progress.ts";
import { modified, Problem, run } from "./shell.ts";

export interface Graph {
  bindings: Record<string, number>;
  passes: { draws: { shader: string }[] }[];
}

export const readGraph = async (): Promise<Graph> => JSON.parse(await Deno.readTextFile(paths.graphFile));

/** Files a shader needs in front of it, besides common.wgsl. */
const PARTS: Record<string, string[]> = {
  scene: ["light", "noise", "air", "sky", "lamps"],
  light_mix: ["light", "noise", "air", "sky"],
  light_meter: ["light", "noise", "air", "sky", "baked"],
  atmosphere: ["noise", "air"],
  clouds: ["noise", "air"],
  model: ["light", "noise", "air", "sky", "baked", "lamps", "shine", "materials", "street_materials"],
  mirror: ["light", "noise", "air", "sky", "baked", "shine"],
  people: ["light", "noise", "air", "sky", "baked", "lamps", "shine"],
  bloom: ["lens"],
  tone: ["lens"],
  signs: ["font"],
  overlay: ["font"],
};

/** Each shader with its shared parts in front: what WebGPU compiles. */
export async function webShaders(): Promise<Record<string, string>> {
  const graph = await readGraph();
  const names = new Set(graph.passes.flatMap((p) => p.draws.map((d) => d.shader)));
  const read = (name: string) => Deno.readTextFile(join(paths.shaderSource, `${name}.wgsl`));
  const whole = async (name: string) => (await Promise.all(["common", ...PARTS[name] ?? [], name].map(read))).join("\n");
  return Object.fromEntries(await Promise.all([...names].map(async (n) => [n, await whole(n)])));
}

/** naga leaves resource slots blank. Fill each one with its binding number from graph.json. */
export function fillSlots(name: string, metal: string, bindings: Record<string, number>): string {
  return metal.replace(/^(.*?)(\w+) \[\[user\(fake0\)\]\]/gm, (_, type: string, resource: string) => {
    if (resource === "_buffer_sizes") return `${type}${resource} [[buffer(30)]]`;
    const slot = bindings[resource];
    if (slot === undefined) throw new Problem(`${name}.wgsl uses ${resource}, which graph.json does not list`);
    const kind = /texture|depth/.test(type) ? "texture" : /sampler/.test(type) ? "sampler" : "buffer";
    return `${type}${resource} [[${kind}(${slot})]]`;
  });
}

export async function buildShaders() {
  const graph = await readGraph();
  await Deno.mkdir(paths.shaderOut, { recursive: true });
  await Promise.all(
    Object.entries(await webShaders()).map(async ([name, source]) => {
      const wgsl = join(paths.shaderOut, `${name}.wgsl`);
      const metal = join(paths.shaderOut, `${name}.metal`);
      const draft = join(paths.shaderOut, `${name}.${Deno.pid}.metal`);
      const text = draft.replace(/metal$/, "wgsl");
      // Several of these may run at once, so nobody may see half a file or use the draft of another.
      await Deno.writeTextFile(text, source);
      await run("naga", ["--metal-version", "3.1", text, draft]);
      await Deno.writeTextFile(draft, fillSlots(name, await Deno.readTextFile(draft), graph.bindings));
      await Deno.rename(text, wgsl);
      await Deno.rename(draft, metal);
    }),
  );
  // An open window reloads when this file changes, so it must come last.
  await Deno.writeTextFile(join(paths.shaderOut, "stamp"), String(Date.now()));
}

/** Without `tools`, the host holds no trace of the developer tools. */
export async function buildHost(tools = true) {
  const file = tools ? paths.hostFile : paths.plainHostFile;
  const folder = join(paths.root, "engine/host_mac");
  const files = [...Deno.readDirSync(folder)].map((f) => join(folder, f.name));
  const newest = Math.max(...await Promise.all(files.map(modified)));
  if (await modified(file) > newest) return;
  await Deno.mkdir(paths.out, { recursive: true });
  const frameworks = ["AppKit", "Metal", "MetalFX", "QuartzCore", "GameController", "Carbon"].flatMap((f) => ["-framework", f]);
  const draft = `${file}.${Deno.pid}`;
  await run("clang", [
    "-std=c17", "-fobjc-arc", "-O2", "-Wall", "-Wextra", "-Werror", "-Wno-unused-parameter", `-DSTAGE_TOOLS=${tools ? 1 : 0}`,
    "-mmacosx-version-min=15.0", ...files.filter((f) => f.endsWith(".m")), ...frameworks, "-o", draft,
  ]);
  await Deno.rename(draft, file);
}

async function buildDemoFor(name: string, output: string, target: string[]) {
  await Deno.mkdir(dirname(output), { recursive: true });
  // Built beside the final file and then renamed, so a watching host never loads half a library.
  const draft = output.replace(/(\.\w+)$/, `.${Deno.pid}$1`);
  await run("blood", ["build", `${name}.root`, "--emit", "cdylib", ...target, "-o", draft], paths.root);
  await Deno.rename(draft, output);
}

export function buildMac(name: string) {
  return show(`Building ${name} for Mac`, () => buildDemoFor(name, paths.libraryFile(name), []));
}

/** Normal builds drop the names of functions. */
export function buildNamed(name: string) {
  return show(`Building ${name} with names`, async () => {
    await buildDemoFor(name, paths.namedFile(name), ["--symbols"]);
    // The library itself holds the names, so the folder beside the draft is not needed.
    await Deno.remove(paths.namedFile(name).replace(/(\.\w+)$/, `.${Deno.pid}$1.dSYM`), { recursive: true }).catch(() => {});
  });
}

export function buildWeb(name: string) {
  return show(`Building ${name} for the web`, () => buildDemoFor(name, paths.wasmFile(name), ["--target", "wasm32-unknown-unknown"]));
}

export type Target = "mac" | "web";

export async function build(names: string[], targets: Target[], tools = true) {
  await Promise.all([
    show("Preparing textures", buildMaterials),
    show("Preparing shaders", buildShaders),
    targets.includes("mac") ? show("Building the Mac window", () => buildHost(tools)) : undefined,
  ]);
  for (const name of names) {
    if (targets.includes("mac")) await buildMac(name);
    if (targets.includes("web")) await buildWeb(name);
    await buildLight(name, targets[0]);
  }
}
