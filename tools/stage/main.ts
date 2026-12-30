import { existsSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import { testLooks } from "../assets/test_looks.ts";
import * as agents from "./agents.ts";
import { build, buildMac, buildShaders, buildWeb, type Target, webShaders } from "./build.ts";
import { lateDerivatives } from "./derivatives.ts";
import { ALLOWED, describe, difference, differencePicture } from "./compare.ts";
import { buildSaveTool, listSaves, saveFile, showSave } from "./saves.ts";
import { frames, hostArguments, type Request } from "./frames.ts";
import { readPng, writePng, writeSheet, writeVideo } from "./images.ts";
import { INPUT_BYTES } from "../../engine/host_web/demo.js";
import * as paths from "./paths.ts";
import { compareReports, print, processor, profile, switches } from "./profile.ts";
import { changedHere, type Reach, reach } from "./reach.ts";
import { serve } from "./serve.ts";
import { modified, Problem, run, watch } from "./shell.ts";

const HELP = `./stage COMMAND

Play
  run DEMO              live window; edits to Blood or shaders show up without a restart
      --scale 0.5         draw fewer pixels and let MetalFX rebuild them
      --save FILE         keep what you pressed, to replay in a video
      --load SAVE         begin from a save: its slot number, or a file. Also works for everything under Look
  web DEMO              the same in the browser
      --tools             open the developer tools at once. Any window has them: the key above Tab, or the menu
      --no-tools          leave them out of the build
  saves DEMO            the saves of a demo; saves DEMO 2 writes out what is in one of them

Look
  shot DEMO             one picture           --tick 60
  sheet DEMO            many moments at once  --from 0 --to 300 --step 20
  record DEMO           a video               --seconds 10 --input FILE --fps 60 --smooth --master
      --view NAME         normal, overdraw, triangles or lamps
      --without LIST      leave out mirrors, lamps, shadows, ... (separate them with commas)
      common options:     --size 1920x1080 --web --scale 0.5 --out FILE --look 1 --looks FILE

Check
  check                 what your changes can affect: a demo alone, or everything after a change to the engine
      --all               everything, whatever changed
  compare DEMO          Mac against web       --ticks 0,60,240 --browser
  golden DEMO           against the saved pictures; --update saves new ones

Speed
  profile DEMO          what it costs, what each thing in it costs, and where to look first
      --from 60 --to 1560 --step 300 --repeat 5 --size 1920x1080 --web --input FILE
      --json              for scripts and agents
      --save NAME         keep the report; --against NAME compares with it
      --budget 16.6       fail when a moment takes longer
      --cpu               which functions keep the CPU busy
  live [DEMO]           what an open window measures right now, and its latest hitches; --json
  capture DEMO          one picture for Xcode, with every step on the GPU  --tick 60

Make
  new NAME              a new demo folder
  build [DEMO...]       for Mac and web

Work side by side
  agent new NAME        a private folder on the newest main
  agent ship "MESSAGE"  commit, check, and move main forward (run inside that folder)
  agent sync | list | done NAME`;

const GOLDEN = { width: 640, height: 360, ticks: [0, 90, 240] };
const FLAGS = new Set(["web", "browser", "update", "master", "smooth", "tools", "no-tools", "json", "cpu", "all"]);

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
let pictures: { view?: number; without?: number } = {};
/** The characters on this computer, if there are any. */
const wardrobe = (): Pick<Request, "looks" | "look"> => ({
  looks: options.looks ?? (existsSync(paths.looksFile) ? paths.looksFile : undefined),
  look: options.look === undefined ? undefined : number("look", 0),
});
const shared = () => ({
  scale: options.scale ? number("scale", 1) : undefined,
  input: options.input,
  load: options.load && saveFile(rest[0], options.load),
  ...pictures,
  ...wardrobe(),
});

/** Numbers for `--view` and `--without`. */
async function toolChoice(): Promise<{ view?: number; without?: number }> {
  const all = await switches();
  const views = ["normal", "overdraw", "triangles", "lamps"];
  const pick = (list: string[], name: string) => {
    const i = list.indexOf(name.trim().toLowerCase());
    if (i < 0) throw new Problem(`"${name}" is not one of: ${list.join(", ")}`);
    return i;
  };
  return {
    view: options.view === undefined ? undefined : pick(views, options.view),
    without: options.without?.split(",").reduce((bits, name) => bits | (1 << pick(all, name)), 0),
  };
}

async function runWindow(name: string) {
  const tools = !options["no-tools"];
  await build([name], ["mac"], tools);
  const [width, height] = size("1280x720");
  const args = hostArguments({ demo: name, width, height, from: 0, to: 0, step: 1, ...shared() });
  await Deno.mkdir(join(paths.out, "settings"), { recursive: true });
  args.push("--settings", join(paths.out, "settings", name));
  args.push("--saves", paths.saveFolder(name));
  if (options.save) args.push("--save-input", options.save);
  if (tools) args.push("--tools", options.tools ? "2" : "0", "--measured", paths.measured(name));
  console.log(`Opening ${name}. Close its window to stop.`);
  const host = new Deno.Command(tools ? paths.hostFile : paths.plainHostFile, { args: [...args, "--window", "--title", name] }).spawn();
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
  console.log(`${server.url}/?demo=${name}${options["no-tools"] ? "&plain" : options.tools ? "&tools=2" : ""}`);
  await rebuildOnSave(name, () => buildWeb(name), server.reload);
}

async function shot(name: string) {
  pictures = await toolChoice();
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
async function compare(name: string, ticks: number[], [width, height]: [number, number], who: Pick<Request, "looks" | "look" | "load"> = {}): Promise<string[]> {
  const problems: string[] = [];
  for (const tick of ticks) {
    const request = { demo: name, width, height, from: tick, to: tick, step: 1, input: options.input, ...who };
    const [[mac], [web]] = await Promise.all([frames("mac", request), frames("web", request)]);
    if (options.browser) web.pixels = await browserPixels(name, tick, width, height, who.look);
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

async function browserPixels(name: string, tick: number, width: number, height: number, look?: number): Promise<Uint8Array> {
  const server = serve(number("port", 8421));
  console.log(`open ${server.url}/?demo=${name}&capture&tick=${tick}&width=${width}&height=${height}${look === undefined ? "" : `&look=${look}`}`);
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

/** One full check runs at a time; small ones go straight ahead. */
async function check(what: Reach) {
  if (what === "all") return await agents.alone(() => checkThese(paths.demos()));
  console.log(`checking ${[...new Set([...what.demos, ...what.packages])].join(", ") || "that everything still fits together"}`);
  await checkThese(what.demos, what.packages);
}

/** Without `packages`, runs the tests of all of them. */
async function checkThese(names: string[], packages?: string[]) {
  const step = async (label: string, work: () => Promise<unknown>) => {
    const start = performance.now();
    await work();
    console.log(`ok  ${label} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  };
  await step("Blood checks, tests and lint", async () => {
    await run("blood", ["check"], paths.root);
    await Promise.all([
      packages?.length === 0 ? undefined : run("blood", ["test", ...packages ?? []], paths.root),
      run("blood", ["lint"], paths.root),
      run("deno", ["check", "--no-config", "--no-lock", join(paths.root, "tools/stage/main.ts"), join(paths.root, "bench/main.ts")], paths.root),
      run("deno", ["test", "--quiet", "--allow-read", "--no-config", "--no-lock", join(paths.root, "tools/stage")], paths.root),
    ]);
  });
  await step("private files stay private", async () => {
    const tracked = await run("git", ["ls-files", paths.privateAssets], paths.root);
    if (tracked) throw new Problem(`Git must not hold these, they may not be passed on:\n${tracked}`);
  });
  if (!names.length) return;
  await step("shaders keep to browser rules", async () => {
    report(Object.entries(await webShaders()).flatMap(([name, source]) => lateDerivatives(name, source)));
  });
  await step("builds for Mac and web", () => build(names, ["mac", "web"]));
  await step("saved pictures", async () => report((await Promise.all(names.map((n) => golden(n, false)))).flat()));
  await step("Mac and web match", async () => {
    const all = await Promise.all(names.map((n) => compare(n, [90, 240], [1280, 720])));
    report(all.flat());
  });
  await step("old saves still load", async () => report((await Promise.all(names.map(loadOldSaves))).flat()));
  await step("characters match too", async () => {
    // Made here from the mannequin, so this works without any private file.
    const file = join(paths.out, "test_looks.pack");
    await Deno.writeFile(file, testLooks(await Deno.readFile(paths.bodyFile)));
    // One demo of plain shapes, one with worked-out light and a mirror.
    const all = await Promise.all(["heights", "light_room"].filter((n) => names.includes(n)).map((n) => compare(n, [90], [1280, 720], { looks: file, look: 1 })));
    report(all.flat());
  });
}

/** Loads every save of an older version on Mac and web, and checks that both go on in the same way. */
async function loadOldSaves(name: string): Promise<string[]> {
  const folder = paths.oldSaves(name);
  const files = existsSync(folder) ? [...Deno.readDirSync(folder)].map((f) => f.name).filter((f) => f.endsWith(".slop")).sort() : [];
  const problems: string[] = [];
  for (const file of files) problems.push(...await compare(name, [0, 90], [640, 360], { load: join(folder, file) }));
  return problems;
}

async function runProfile(name: string) {
  await build([name], [target]);
  const from = number("from", options.cpu ? 600 : 60);
  const to = number("to", options.cpu ? from + 600 : options.from ? from : 1560);
  const o = {
    demo: name, target, size: size("1920x1080"), from, to, step: Math.max(1, number("step", 300)), repeat: Math.max(1, number("repeat", 5)),
    budget: number("budget", 16.6), scale: options.scale ? number("scale", 1) : undefined, input: options.input,
  };
  if (options.cpu) {
    if (target === "web") throw new Problem("--cpu works for the Mac; in Chrome, use its Performance panel");
    const busy = (await processor(o)).filter((f) => f.with_callees_percent >= 1);
    if (options.json) return console.log(JSON.stringify(busy, null, 2));
    console.log("\n  alone   with what it calls   function");
    for (const f of busy.toSorted((a, b) => b.alone_percent - a.alone_percent).slice(0, 25)) {
      console.log(`  ${f.alone_percent.toFixed(1).padStart(4)}%  ${f.with_callees_percent.toFixed(1).padStart(12)}%         ${f.name}`);
    }
    return;
  }
  const report = await profile(o);
  const text = JSON.stringify(report, null, 2);
  await Deno.mkdir(paths.measured(name), { recursive: true });
  // Read the older one first: both may have the same name.
  const old = options.against === undefined ? undefined : await Deno.readTextFile(paths.report(name, options.against)).catch(() => {
    throw new Problem(`no report named ${options.against}. Make one with ./stage profile ${name} --save ${options.against}`);
  });
  for (const title of ["last", options.save]) if (title) await Deno.writeTextFile(paths.report(name, title), text);
  if (options.json) console.log(text);
  else print(report);
  if (old && !options.json) compareReports(JSON.parse(old), report);
  const slowest = Math.max(report.worst.gpu_ms, report.worst.cpu_ms);
  if (options.budget && slowest > o.budget) throw new Problem(`${name} takes ${slowest} ms at tick ${report.worst.tick}; the budget is ${o.budget} ms`);
}

/** What an open window measures. It writes while its developer tools are shown. */
async function live() {
  const folder = join(paths.out, "measured");
  const names = rest.length ? [demo()] : paths.demos();
  const found = names.map((name) => join(folder, name, "live.json")).filter((f) => existsSync(f));
  const files = await Promise.all(found.map(async (file) => ({ file, at: await modified(file) })));
  const newest = files.sort((a, b) => b.at - a.at)[0];
  if (!newest) throw new Problem("nothing was measured yet: open a demo and press the key above Tab, or use --tools");
  const now = JSON.parse(await Deno.readTextFile(newest.file));
  const lines = await Deno.readTextFile(newest.file.replace("live.json", "hitches.jsonl")).catch(() => "");
  const hitches = lines.trim().split("\n").filter(Boolean).slice(-5).map((line) => JSON.parse(line));
  const seconds = Math.round((Date.now() - newest.at) / 1000);
  if (options.json) return console.log(JSON.stringify({ seconds_ago: seconds, now, hitches }, null, 2));
  const heavy = now.passes.toSorted((a: Cost, b: Cost) => b.corners_ms + b.pixels_ms - a.corners_ms - a.pixels_ms).slice(0, 5);
  console.log(`${now.demo} on ${now.host}, tick ${now.tick}, ${seconds} s ago${seconds > 5 ? " (closed or hidden since)" : ""}`);
  console.log(`  ${now.fps.toFixed(0)} FPS, ${now.frame_ms.toFixed(1)} ms a picture, slowest 1 in 100: ${now.slow_ms.toFixed(1)} ms, ${now.hitches} hitches`);
  console.log(`  GPU ${now.gpu_ms.toFixed(1)} ms, CPU ${(now.cpu_ms.tick + now.cpu_ms.build + now.cpu_ms.record).toFixed(1)} ms`);
  console.log(`  ${heavy.map((p: Cost & { name: string }) => `${p.name} ${(p.corners_ms + p.pixels_ms).toFixed(1)}`).join(", ")}`);
  for (const h of hitches) console.log(`  hitch at tick ${h.tick}: ${h.frame_ms.toFixed(0)} ms (GPU ${h.gpu_ms.toFixed(0)}, waiting ${h.cpu_ms.wait.toFixed(0)})`);
  const input = newest.file.replace("live.json", "last.input");
  if (now.host === "mac" && hitches.length && existsSync(input)) console.log(`  look closer: ./stage profile ${now.demo} --input ${input} --from ${hitches.at(-1).tick}`);
}

type Cost = { corners_ms: number; pixels_ms: number };

async function captureForXcode(name: string) {
  await build([name], ["mac"]);
  const [width, height] = size("1920x1080");
  const tick = number("tick", 60);
  const file = output("measured", `${name}-${tick}.gputrace`);
  await Deno.mkdir(dirname(file), { recursive: true });
  const args = [...hostArguments({ demo: name, width, height, from: tick, to: tick, step: 1, ...shared() }), "--capture", file];
  const r = await new Deno.Command(paths.hostFile, { args, env: { MTL_CAPTURE_ENABLED: "1" } }).output();
  if (!r.success) throw new Problem(new TextDecoder().decode(r.stderr));
  console.log(`${file}\nOpen it with Xcode.`);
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
  check: async () => await check(options.all ? "all" : await reach(await changedHere())),
  profile: () => runProfile(demo()),
  live,
  capture: () => captureForXcode(demo()),
  saves: async () => {
    const name = demo();
    await buildSaveTool();
    await (rest[1] ? showSave(saveFile(name, rest[1])) : listSaves(name));
  },
  new: () => create(rest[0]),
  build: () => build(rest.length ? rest : paths.demos(), ["mac", "web"]),
  agent: () => agent(rest),
  compare: async () => {
    const name = demo();
    await build([name], ["mac", "web"]);
    const ticks = (options.ticks ?? "0,60,240").split(",").map(Number);
    report(await compare(name, ticks, size("1280x720"), { ...wardrobe(), load: shared().load }));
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
