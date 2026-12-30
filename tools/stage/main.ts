import { join } from "node:path/posix";
import * as agents from "./agents.ts";
import { build, buildMac, buildShaders, buildWeb, type Target, webShaders } from "./build.ts";
import { lateDerivatives } from "./derivatives.ts";
import { ALLOWED, describe, difference, differencePicture } from "./compare.ts";
import { frames, hostArguments } from "./frames.ts";
import { readPng, writePng, writeSheet, writeVideo } from "./images.ts";
import { INPUT_BYTES } from "../../engine/host_web/demo.js";
import * as paths from "./paths.ts";
import { serve } from "./serve.ts";
import { modified, Problem, run, watch } from "./shell.ts";

const HELP = `./stage COMMAND

Play
  run DEMO              live window; edits to Blood or shaders show up without a restart
      --scale 0.5         draw fewer pixels and let MetalFX rebuild them
      --save FILE         keep what you pressed, to replay in a video
  web DEMO              the same in the browser

Look
  shot DEMO             one picture           --tick 60
  sheet DEMO            many moments at once  --from 0 --to 300 --step 20
  record DEMO           a video               --seconds 10 --input FILE --fps 60 --smooth --master
      common options:     --size 1920x1080 --web --scale 0.5 --out FILE

Check
  check                 everything that must hold before work goes on main
  compare DEMO          Mac against web       --ticks 0,60,240 --browser
  golden DEMO           against the saved pictures; --update saves new ones

Make
  new NAME              a new demo folder
  build [DEMO...]       for Mac and web

Work side by side
  agent new NAME        a private folder on the newest main
  agent ship "MESSAGE"  commit, check, and move main forward (run inside that folder)
  agent sync | list | done NAME`;

const GOLDEN = { width: 640, height: 360, ticks: [0, 90, 240] };
const FLAGS = new Set(["web", "browser", "update", "master", "smooth"]);

const words: string[] = [];
const options: Record<string, string> = {};
for (let i = 0; i < Deno.args.length; i++) {
  const arg = Deno.args[i];
  if (!arg.startsWith("--")) {
    words.push(arg);
  } else if (FLAGS.has(arg.slice(2))) {
    options[arg.slice(2)] = "yes";
  } else {
    if (Deno.args[i + 1] === undefined) throw new Problem(`${arg} needs a value`);
    options[arg.slice(2)] = Deno.args[++i];
  }
}
const [command, ...rest] = words;
const target: Target = options.web ? "web" : "mac";

function number(name: string, otherwise: number): number {
  const value = options[name] === undefined ? otherwise : Number(options[name]);
  if (!Number.isFinite(value) || value < 0) throw new Problem(`--${name} must be a number`);
  return value;
}

function demo(): string {
  const known = paths.demos();
  if (!known.includes(rest[0])) throw new Problem(`name a demo: ${known.join(", ")}`);
  return rest[0];
}

function size(otherwise: string): [number, number] {
  const match = (options.size ?? otherwise).match(/^(\d+)x(\d+)$/);
  if (!match) throw new Problem("--size looks like 1920x1080");
  return [Number(match[1]), Number(match[2])];
}

const output = (folder: string, file: string) => options.out ?? join(paths.out, folder, file);
const shared = () => ({ scale: options.scale ? number("scale", 1) : undefined, input: options.input });

async function runWindow(name: string) {
  await build([name], ["mac"]);
  const [width, height] = size("1280x720");
  const args = hostArguments({ demo: name, width, height, from: 0, to: 0, step: 1, ...shared() });
  await Deno.mkdir(join(paths.out, "settings"), { recursive: true });
  args.push("--settings", join(paths.out, "settings", name));
  if (options.save) args.push("--save-input", options.save);
  console.log(`Opening ${name}. Close its window to stop.`);
  const host = new Deno.Command(paths.hostFile, { args: [...args, "--window", "--title", name] }).spawn();
  void rebuildOnSave(name, () => buildMac(name));
  const { success } = await host.status;
  Deno.exit(success ? 0 : 1);
}

/** Rebuilds only what was edited. A mistake is printed and the last good version keeps running. */
async function rebuildOnSave(name: string, library: () => Promise<void>, done = () => {}) {
  const code = [paths.demoFolder(name), join(paths.root, "engine/stage")];
  const looks = join(paths.root, "engine/render");
  const newest = async (folders: string[]) => {
    let latest = 0;
    for (const folder of folders) {
      for await (const f of Deno.readDir(folder)) if (f.isFile) latest = Math.max(latest, await modified(join(folder, f.name)));
    }
    return latest;
  };
  let [codeAt, looksAt] = [await newest(code), await newest([looks, paths.shaderSource])];
  await watch([...code, looks], async () => {
    const [codeNow, looksNow] = [await newest(code), await newest([looks, paths.shaderSource])];
    if (codeNow === codeAt && looksNow === looksAt) return;
    const work = [codeNow > codeAt ? library() : undefined, looksNow > looksAt ? buildShaders() : undefined];
    [codeAt, looksAt] = [codeNow, looksNow];
    await Promise.all(work);
    done();
  });
}

async function runWeb(name: string) {
  await build([name], ["web"]);
  const server = serve(number("port", 8420));
  console.log(`${server.url}/?demo=${name}`);
  await rebuildOnSave(name, () => buildWeb(name), server.reload);
}

async function shot(name: string) {
  await build([name], [target]);
  const [width, height] = size("1920x1080");
  const tick = number("tick", 60);
  const [frame] = await frames(target, { demo: name, width, height, from: tick, to: tick, step: 1, ...shared() });
  const file = output("shots", `${name}-${tick}${options.web ? "-web" : ""}.png`);
  await writePng(file, frame.pixels, width, height);
  console.log(file);
}

async function sheet(name: string) {
  await build([name], [target]);
  const [width, height] = size("480x270");
  const [from, step] = [number("from", 0), Math.max(1, number("step", 20))];
  const file = output("sheets", `${name}.png`);
  await writeSheet(file, target, { demo: name, width, height, from, to: number("to", from + step * 15), step, ...shared() }, number("columns", 4));
  console.log(file);
}

async function record(name: string) {
  await build([name], [target]);
  const [width, height] = size("1920x1080");
  const fps = number("fps", 60);
  if (60 % fps) throw new Problem("--fps must divide 60: 60, 30, 20...");
  const step = 60 / fps;
  // Twice the size, then scaled down: finer edges than the renderer's own smoothing.
  const grow = options.smooth ? 2 : 1;
  const replay = options.input ? Math.floor((await Deno.stat(options.input)).size / INPUT_BYTES) / 60 : undefined;
  const from = number("from", 0);
  const to = from + Math.round(number("seconds", replay ?? 10) * 60) - 1;
  const master = Boolean(options.master);
  const file = output("videos", `${name}.${master ? "mov" : "mp4"}`);
  const request = { demo: name, width: width * grow, height: height * grow, from, to, step, ...shared() };
  await writeVideo(file, target, request, { width, height, master });
  console.log(file);
}

/** Draws the same ticks on Mac and web and measures the gap. */
async function compare(name: string, ticks: number[], [width, height]: [number, number]): Promise<string[]> {
  const problems: string[] = [];
  for (const tick of ticks) {
    const request = { demo: name, width, height, from: tick, to: tick, step: 1, input: options.input };
    const [[mac], [web]] = await Promise.all([frames("mac", request), frames("web", request)]);
    if (options.browser) web.pixels = await browserPixels(name, tick, width, height);
    const d = difference(mac.pixels, web.pixels);
    console.log(`${name} tick ${tick}: ${describe(d)}`);
    if (mac.hash !== web.hash) problems.push(`${name} tick ${tick}: the demo itself behaves differently on Mac and web`);
    if (d.visible > ALLOWED) {
      const file = join(paths.out, "differences", `${name}-${tick}-mac-web.png`);
      await writePng(file, differencePicture(mac.pixels, web.pixels), width, height);
      problems.push(`${name} tick ${tick}: Mac and web pictures differ, see ${file}`);
    }
  }
  return problems;
}

async function browserPixels(name: string, tick: number, width: number, height: number): Promise<Uint8Array> {
  const server = serve(number("port", 8421));
  console.log(`open ${server.url}/?demo=${name}&capture&tick=${tick}&width=${width}&height=${height}`);
  const pixels = await server.capture();
  await server.close();
  return pixels;
}

async function golden(name: string, update: boolean): Promise<string[]> {
  const { width, height, ticks } = GOLDEN;
  const problems: string[] = [];
  for (const tick of ticks) {
    const [frame] = await frames("mac", { demo: name, width, height, from: tick, to: tick, step: 1 });
    const file = paths.goldenFile(name, tick);
    if (update) {
      await writePng(file, frame.pixels, width, height);
      console.log(file);
    } else if (!await modified(file)) {
      problems.push(`${name}: no saved picture for tick ${tick}. Look at it, then run ./stage golden ${name} --update`);
    } else {
      const saved = await readPng(file);
      const d = difference(saved, frame.pixels);
      if (d.visible > ALLOWED) {
        const seen = join(paths.out, "differences", `${name}-${tick}-now.png`);
        await writePng(seen, frame.pixels, width, height);
        await writePng(seen.replace("-now", "-changes"), differencePicture(saved, frame.pixels), width, height);
        problems.push(`${name} tick ${tick} looks different from its saved picture (${describe(d)}): ${seen}`);
      }
    }
  }
  return problems;
}

function report(problems: string[]) {
  if (problems.length) throw new Problem(problems.join("\n"));
}

async function check() {
  const names = paths.demos();
  const step = async (label: string, work: () => Promise<unknown>) => {
    const start = performance.now();
    await work();
    console.log(`ok  ${label} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  };
  await step("Blood checks, tests and lint", async () => {
    await run("blood", ["check"], paths.root);
    await Promise.all([
      run("blood", ["test"], paths.root),
      run("blood", ["lint"], paths.root),
      run("deno", ["check", "--no-config", "--no-lock", join(paths.root, "tools/stage/main.ts")], paths.root),
    ]);
  });
  await step("shaders keep to browser rules", async () => {
    report(Object.entries(await webShaders()).flatMap(([name, source]) => lateDerivatives(name, source)));
  });
  await step("builds for Mac and web", () => build(names, ["mac", "web"]));
  await step("saved pictures", async () => report((await Promise.all(names.map((n) => golden(n, false)))).flat()));
  await step("Mac and web match", async () => {
    const all = await Promise.all(names.map((n) => compare(n, [90, 240], [1280, 720])));
    report(all.flat());
  });
}

/** A folder holding a floor, one block that moves, and a test. */
async function create(name: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(name ?? "")) throw new Problem("use lower-case letters, digits and _ for the name");
  const folder = paths.demoFolder(name);
  if (paths.demos().includes(name)) throw new Problem(`${folder} already exists`);
  await Deno.mkdir(folder);
  const template = join(paths.root, "tools/stage/template");
  for await (const file of Deno.readDir(template)) {
    const text = await Deno.readTextFile(join(template, file.name));
    await Deno.writeTextFile(join(folder, file.name.replace(/\.txt$/, "")), text.replaceAll("DEMO_NAME", name));
  }
  // The same in every demo, so it comes from a real one instead of a second copy that could fall behind.
  const door = await Deno.readTextFile(join(paths.demoFolder("empty_room"), "exports.blood"));
  await Deno.writeTextFile(join(folder, "exports.blood"), door.replaceAll("empty_room", name));
  await run("blood", ["pkg", "lock"], paths.root);
  console.log(`${folder}\nNext: ./stage run ${name}`);
}

async function agent([action, value]: string[]) {
  if (action === "new" && value) return await agents.start(value);
  if (action === "done" && value) return await agents.finish(value);
  if (action === "ship") return await agents.ship(value, check);
  if (action === "sync") return await agents.sync();
  if (action === "list") return await agents.list();
  throw new Problem("./stage agent new NAME | ship MESSAGE | sync | list | done NAME");
}

const commands: Record<string, () => Promise<unknown>> = {
  run: () => runWindow(demo()),
  web: () => runWeb(demo()),
  shot: () => shot(demo()),
  sheet: () => sheet(demo()),
  record: () => record(demo()),
  check,
  new: () => create(rest[0]),
  build: () => build(rest.length ? rest : paths.demos(), ["mac", "web"]),
  agent: () => agent(rest),
  compare: async () => {
    const name = demo();
    await build([name], ["mac", "web"]);
    const ticks = (options.ticks ?? "0,60,240").split(",").map(Number);
    report(await compare(name, ticks, size("1280x720")));
  },
  golden: async () => {
    const name = demo();
    await build([name], ["mac"]);
    report(await golden(name, Boolean(options.update)));
  },
};

try {
  if (!command || !Object.hasOwn(commands, command)) {
    console.log(HELP);
    Deno.exit(command && command !== "help" ? 1 : 0);
  }
  await commands[command]();
} catch (error) {
  if (!(error instanceof Problem)) throw error;
  console.error(error.message);
  Deno.exit(1);
}
