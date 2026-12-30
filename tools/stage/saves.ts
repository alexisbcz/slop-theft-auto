// Finds saves and shows what is in them. Reading the format itself is left to tools/save, which is Blood.
import { existsSync } from "node:fs";
import { join } from "node:path/posix";
import * as paths from "./paths.ts";
import { show } from "./progress.ts";
import { modified, Problem, run } from "./shell.ts";

/** Slots 1 to 5 are the player's, 6 and 7 the autosaves, as in engine/stage/saves.blood. */
export function saveFile(name: string, which: string): string {
  const file = /^\d+$/.test(which) ? join(paths.saveFolder(name), `${which}.slop`) : which;
  if (!existsSync(file)) throw new Problem(`there is no save ${file}`);
  return file;
}

export async function buildSaveTool() {
  const folders = ["tools/save", "engine/save"].map((f) => join(paths.root, f));
  const files = folders.flatMap((folder) => [...Deno.readDirSync(folder)].map((f) => join(folder, f.name)));
  if (await modified(paths.saveTool) > Math.max(...await Promise.all(files.map(modified)))) return;
  await Deno.mkdir(paths.out, { recursive: true });
  const draft = `${paths.saveTool}.${Deno.pid}`;
  await show("Building the save tool", () => run("blood", ["build", "save_tool.main", "-o", draft], paths.root));
  await Deno.rename(draft, paths.saveTool);
}

export async function showSave(file: string) {
  console.log(await run(paths.saveTool, ["show", file]));
}

export async function listSaves(name: string) {
  const folder = paths.saveFolder(name);
  const files = existsSync(folder) ? [...Deno.readDirSync(folder)].map((f) => f.name).filter((f) => f.endsWith(".slop")).sort() : [];
  console.log(folder);
  if (!files.length) return console.log("  nothing saved yet");
  const list = await run(paths.saveTool, ["list", ...files.map((f) => join(folder, f))]);
  console.log(list.replace(/^/gm, "  "));
}
