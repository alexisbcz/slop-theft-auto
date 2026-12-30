// Where things live. Everything built goes under out/, which Git ignores.
import { dirname, join } from "node:path/posix";

export const root = dirname(dirname(dirname(new URL(import.meta.url).pathname)));
export const out = join(root, "out");
export const graphFile = join(root, "engine/render/graph.json");
export const fontFile = join(root, "engine/assets/font.r8");
export const bodyFile = join(root, "engine/assets/people.body");
/** Artwork that may be used but not passed on. Git ignores the folder, and nothing meant for others may copy from it. */
export const privateAssets = join(root, "engine/assets/private");
export const looksFile = join(privateAssets, "looks.pack");
export const motionFile = join(root, "engine/assets/people.motion");
export const materialSource = join(root, "engine/assets/materials");
export const materialFile = join(root, "out/materials.pack");
export const keysFile = join(root, "engine/stage/keys.json");
export const shaderSource = join(root, "engine/render/shaders");
export const shaderOut = join(out, "shaders");
export const hostFile = join(out, "host_mac");

/** The same without the developer tools. */
export const plainHostFile = join(out, "host_mac_plain");

export const lightTool = join(out, "light_tool");
export const saveTool = join(out, "save_tool");

export const demoFolder = (name: string) => join(root, "demos", name);
export const libraryFile = (name: string) => join(out, "demos", `${name}.dylib`);
/** The same with the names of all functions, for `./stage profile --cpu`. */
export const namedFile = (name: string) => join(out, "demos", `${name}.named.dylib`);
export const wasmFile = (name: string) => join(out, "demos", `${name}.wasm`);
export const goldenFile = (name: string, tick: number) => join(demoFolder(name), "golden", `${tick}.png`);

/**
 * What the player saved. It cannot be made again, so it is not under out/. An agent's folder is the exception: trying
 * things out there must not touch the real saves.
 */
export function saveFolder(name: string): string {
  const isAgent = Deno.statSync(join(root, ".git")).isFile;
  const home = isAgent ? join(out, "saves") : join(Deno.env.get("HOME") ?? "", "Library/Application Support/Slop Theft Auto/saves");
  return join(home, name);
}

/** Saves of older versions, which every newer version must still be able to load. */
export const oldSaves = (name: string) => join(demoFolder(name), "saves");

/** The light of a demo, when it asks for any. */
export const lightFile = (name: string) => join(out, "light", `${name}.light`);

/** What a running demo measured: live.json, hitches.jsonl and last.input. */
export const measured = (name: string) => join(out, "measured", name);
/** Reports of `./stage profile`. */
export const report = (name: string, title: string) => join(out, "measured", name, `${title}.json`);

/** Every demo folder, in alphabetical order. */
export function demos(): string[] {
  return [...Deno.readDirSync(join(root, "demos"))].filter((e) => e.isDirectory).map((e) => e.name).sort();
}
