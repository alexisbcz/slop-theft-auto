// `./stage profile`: what a demo costs, what each thing in it costs, and where to look first. For people it prints
// tables, for scripts and agents the same as JSON.
import { join } from "node:path/posix";
import { Demo, IDLE, INPUT_BYTES, TELL } from "../../engine/host_web/demo.js";
import { Renderer } from "../../engine/host_web/renderer.js";
import { Meter, toJson, toolState } from "../../engine/host_web/tools.js";
import { buildNamed, type Target, webShaders } from "./build.ts";
import { hostArguments, type Request, webAssets } from "./frames.ts";
import { heavyParts, type Part } from "./parts.ts";
import * as paths from "./paths.ts";
import { show } from "./progress.ts";
import { attempt, Problem } from "./shell.ts";

interface Pass { name: string; corners_ms: number; pixels_ms: number; triangles: number; draws: number; copies: number }
export interface Sample {
  tick: number;
  gpu_ms: number;
  cpu_ms: { tick: number; build: number; record: number; wait: number };
  counts: Record<string, number>;
  size: [number, number];
  passes: Pass[];
}
interface Raw { card: string; heat: number; memory_mb: Record<string, number>; ticks: { tick: number; variants: Sample[][] }[] }

interface Middle { middle: number; spread: number }
/** `quick` leaves out the slow samples, because other programs only ever make a picture slower. */
interface Moment { tick: number; gpu_ms: Middle & { quick: number }; cpu_ms: Middle & { tick: number; build: number; record: number }; counts: Record<string, number>; passes: Pass[] }
interface Cost { name: string; saves_ms: number; sure: boolean }
export interface Report {
  demo: string; host: Target; card: string; at: string; size: [number, number]; budget_ms: number;
  computer: { load_per_core: number; other_gpu_percent?: number; heat: number; quiet: boolean };
  memory_mb: Record<string, number>;
  moments: Moment[];
  worst: { tick: number; gpu_ms: number; cpu_ms: number };
  /** The whole picture, measured by turns with the ones below. */
  full_ms: number;
  /** Time saved on the GPU at the worst moment by leaving something out. */
  costs: Cost[];
  parts: Part[];
  advice: string[];
}

export interface Options {
  demo: string; target: Target; size: [number, number]; from: number; to: number; step: number; repeat: number; budget: number;
  scale?: number; input?: string;
}

const median = (list: number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const round = (x: number) => Math.round(x * 100) / 100;
/** The middle value, and how far apart the middle half of the values is. */
function middle(list: number[]): Middle {
  const s = list.toSorted((a, b) => a - b);
  const at = (share: number) => s[Math.min(Math.floor(s.length * share), s.length - 1)] ?? 0;
  return { middle: round(median(list)), spread: round(at(0.75) - at(0.25)) };
}

/** The names of the switches, in the order of their bits. engine/stage/tools.blood holds the only list. */
export async function switches(): Promise<string[]> {
  const text = await Deno.readTextFile(join(paths.root, "engine/stage/tools.blood"));
  const list = text.match(/const SWITCHES: \[str; \d+\] = \[(.*?)\]/s);
  if (!list) throw new Problem("engine/stage/tools.blood lists no SWITCHES");
  return [...list[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].toLowerCase());
}

/** What else the computer is doing. Times from a busy one say little. */
async function computer() {
  const load = Deno.loadavg()[0] / navigator.hardwareConcurrency;
  const said = await attempt("ioreg", ["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"]).catch(() => undefined);
  const gpu = said?.text.match(/"Device Utilization %"=(\d+)/)?.[1];
  return { load_per_core: round(load), other_gpu_percent: gpu === undefined ? undefined : Number(gpu) };
}

async function measureMac(o: Options, request: Request, variants: string[], repeat: number, folder: string, tell: (done: number) => void): Promise<Raw> {
  const file = join(folder, "raw.json");
  const args = [...hostArguments(request), "--profile", file, "--variants", variants.join(), "--repeat", String(repeat), "--dump", folder];
  const host = new Deno.Command(paths.hostFile, { args, stdout: "null", stderr: "piped" }).spawn();
  let said = "";
  for await (const text of host.stderr.pipeThrough(new TextDecoderStream())) {
    said += text;
    const all = [...text.matchAll(/^progress (\d+)$/gm)];
    if (all.length) tell(Number(all.at(-1)![1]) / 100);
  }
  if (!(await host.status).success) throw new Problem(`measuring ${o.demo} failed:\n${said.replace(/^progress \d+\n/gm, "").trim()}`);
  return JSON.parse(await Deno.readTextFile(file));
}

async function measureWeb(o: Options, request: Request, variants: string[], repeat: number, folder: string, tell: (done: number) => void): Promise<Raw> {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter?.features.has("timestamp-query")) throw new Problem("WebGPU cannot measure time here");
  const device = await adapter.requestDevice({ requiredFeatures: ["timestamp-query"] });
  let problem: string | undefined;
  device.addEventListener("uncapturederror", (e) => problem ??= (e as GPUUncapturedErrorEvent).error.message);
  const demo = await Demo.load(await Deno.readFile(paths.wasmFile(o.demo)), await Deno.readFile(paths.motionFile));
  const renderer = await Renderer.create(device, await webAssets(o.demo, demo, await webShaders()));
  const meter = renderer.meter = new Meter(device);
  const inputs = request.input ? await Deno.readFile(request.input) : new Uint8Array();
  const model = demo.model();
  if (model) await Deno.writeFile(join(folder, "model"), model);
  const ticks: Raw["ticks"] = [];
  let cold = true;
  for (let tick = request.from; tick <= request.to; tick += request.step) {
    const steps = tick - demo.ticks;
    const before = performance.now();
    while (demo.ticks < tick) {
      const at = demo.ticks * INPUT_BYTES;
      demo.tick(at + INPUT_BYTES <= inputs.length ? inputs.subarray(at, at + INPUT_BYTES) : IDLE);
    }
    const move = steps ? (performance.now() - before) / steps : 0;
    const samples: Sample[][] = variants.map(() => []);
    for (let lap = cold ? -2 : 0; lap < repeat; lap++) {
      for (const [i, variant] of variants.entries()) {
        const [without, size = 1] = variant.split("@").map(Number);
        renderer.resize(Math.round(request.width * size), Math.round(request.height * size), 1);
        demo.tell(TELL.tools, toolState(false, 0, 0, without));
        const start = performance.now();
        const packet = demo.frame(renderer.renderWidth, renderer.renderHeight);
        const built = performance.now();
        if (lap === 0 && i === 0) await Deno.writeFile(join(folder, `${tick}.packet`), packet);
        const again = performance.now();
        const encoder = device.createCommandEncoder();
        renderer.draw(packet, encoder);
        device.queue.submit([encoder.finish()]);
        const frame = Object.assign(meter.frame!, { tick, move, build: built - start, record: performance.now() - again });
        await meter.finish();
        if (problem) throw new Problem(`WebGPU: ${problem}`);
        if (lap >= 0) samples[i].push(toJson(frame) as unknown as Sample);
      }
    }
    cold = false;
    ticks.push({ tick, variants: samples });
    tell((tick - request.from + request.step) / (request.to - request.from + request.step));
  }
  device.destroy();
  return { card: adapter.info?.description || adapter.info?.vendor || "unknown", heat: 0, memory_mb: {}, ticks };
}

function moment(tick: number, samples: Sample[]): Moment {
  const cpu = samples.map((s) => s.cpu_ms.tick + s.cpu_ms.build + s.cpu_ms.record);
  const low = (get: (s: Sample) => number) => round(samples.map(get).toSorted((a, b) => a - b)[Math.floor(samples.length / 8)]);
  const one = (get: (s: Sample) => number) => round(median(samples.map(get)));
  return {
    tick,
    gpu_ms: { ...middle(samples.map((s) => s.gpu_ms)), quick: round(quick(samples).ms) },
    cpu_ms: { ...middle(cpu), tick: one((s) => s.cpu_ms.tick), build: one((s) => s.cpu_ms.build), record: one((s) => s.cpu_ms.record) },
    counts: samples[0].counts,
    passes: samples[0].passes.map((p, i) => ({ ...p, corners_ms: low((s) => s.passes[i].corners_ms), pixels_ms: low((s) => s.passes[i].pixels_ms) })),
  };
}

/** The time of the quick quarter of some pictures, and how much it could be off. */
function quick(samples: Sample[]) {
  const s = samples.map((x) => x.gpu_ms).toSorted((a, b) => a - b);
  const quarter = Math.max(1, Math.floor(s.length / 4));
  return { ms: s[Math.floor(quarter / 2)], doubt: s[quarter] - s[0] };
}

const cost = (p: Pass) => p.corners_ms + p.pixels_ms;

export async function profile(o: Options): Promise<Report> {
  const folder = await Deno.makeTempDir();
  try {
    const measure = o.target === "mac" ? measureMac : measureWeb;
    const request: Request = { demo: o.demo, width: o.size[0], height: o.size[1], from: o.from, to: o.to, step: o.step, scale: o.scale, input: o.input };
    const before = await computer();
    const wide = await show(`Measuring ${o.demo}`, (tell) => measure(o, request, ["0"], o.repeat, folder, tell));
    const moments = wide.ticks.map((t) => moment(t.tick, t.variants[0]));
    const slowest = (m: Moment) => Math.max(m.gpu_ms.quick, m.cpu_ms.middle);
    const worst = moments.reduce((a, b) => slowest(b) > slowest(a) ? b : a);

    // At the worst moment, leave one thing out at a time. Everything takes turns, because the computer may be busier now
    // than a second ago. Other programs only ever make a picture slower, so the quick ones are compared.
    const c = worst.counts;
    const ran = (name: string) => worst.passes.some((p) => p.name === name);
    const there: Record<string, boolean> = {
      mirrors: ran("mirror"), lamps: c.lamps > 0, people: c.people > 0, shapes: c.shapes > 0, "worked-out light": ran("light_mix"),
    };
    const names = (await switches()).map((name, bit) => ({ name, bit })).filter(({ name }) => there[name] ?? true);
    // MetalFX is left out here, so that every variant is drawn the same way.
    const variants = ["0", "0@0.5", ...names.map(({ bit }) => String(1 << bit))];
    const turns = Math.max(o.repeat * 3, 15);
    const close = await show(`Leaving things out at tick ${worst.tick}`, (tell) =>
      measure(o, { ...request, scale: undefined, from: worst.tick, to: worst.tick, step: 1 }, variants, turns, folder, tell));
    const [full, ...others] = close.ticks[0].variants;
    const costs = others.map((samples, i): Cost => {
      const [a, b] = [quick(full), quick(samples)];
      const saved = round(a.ms - b.ms);
      return { name: i === 0 ? "three quarters of the pixels" : names[i - 1].name, saves_ms: saved, sure: Math.abs(saved) > Math.max(a.doubt + b.doubt, 0.05) };
    }).sort((a, b) => b.saves_ms - a.saves_ms);

    const after = await computer();
    const load = Math.max(before.load_per_core, after.load_per_core);
    const report: Report = {
      demo: o.demo, host: o.target, card: wide.card, at: new Date().toISOString(), size: o.size, budget_ms: o.budget,
      computer: { load_per_core: load, other_gpu_percent: before.other_gpu_percent, heat: Math.max(wide.heat, close.heat), quiet: load < 0.7 && (before.other_gpu_percent ?? 0) < 25 && wide.heat < 2 },
      memory_mb: wide.memory_mb,
      moments,
      worst: { tick: worst.tick, gpu_ms: worst.gpu_ms.quick, cpu_ms: worst.cpu_ms.middle },
      full_ms: round(quick(full).ms),
      costs,
      parts: await heavyParts(folder, worst.tick, o.size[1]),
      advice: [],
    };
    report.advice = advice(report, worst);
    return report;
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/** The few things worth knowing, the most useful first. */
function advice(r: Report, worst: Moment): string[] {
  const out: string[] = [];
  const cpu = worst.cpu_ms;
  if (r.worst.gpu_ms <= r.budget_ms && r.worst.cpu_ms <= r.budget_ms) out.push(`Every moment fits into ${r.budget_ms} ms.`);
  if (r.worst.gpu_ms > r.budget_ms) {
    out.push(`The GPU needs ${r.worst.gpu_ms} ms at tick ${r.worst.tick}, ${round(r.worst.gpu_ms - r.budget_ms)} ms too much.`);
  }
  if (r.worst.cpu_ms > r.budget_ms * 0.5) {
    const [name, ms] = Object.entries({ "moving the demo (Demo.tick)": cpu.tick, "describing the picture (Demo.draw and Frame.encode)": cpu.build, "recording it (host)": cpu.record })
      .reduce((a, b) => b[1] > a[1] ? b : a);
    out.push(`The CPU needs ${r.worst.cpu_ms} ms, most of it for ${name}: ${ms} ms. See it with: ./stage profile ${r.demo} --cpu --from ${r.worst.tick}`);
  }
  const pixels = r.costs.find((c) => c.name.startsWith("three quarters"));
  if (pixels?.sure && r.full_ms > 1) {
    const share = pixels.saves_ms / r.full_ms;
    if (share > 0.45) out.push(`Pixels are what costs here: a quarter of them saves ${Math.round(share * 100)}%. Look for work done for each pixel (lamps, shadows, materials) or draw smaller.`);
    else if (share < 0.2) out.push(`Pixels cost little here: a quarter of them saves only ${Math.round(share * 100)}%. Look at triangles, draws and copies.`);
  }
  const big = r.costs.filter((c) => c !== pixels && c.sure && c.saves_ms > Math.max(0.5, r.full_ms * 0.1) && c.name !== "models");
  for (const c of big.slice(0, 3)) out.push(`Without ${c.name} it takes ${c.saves_ms} ms less.`);
  const scene = worst.passes.find((p) => p.name === "scene" || p.name === "studio")?.triangles ?? 0;
  for (const p of worst.passes) {
    if (p.name !== "scene" && p.name !== "studio" && p.triangles > 500_000 && p.triangles > scene * 1.5) {
      out.push(`${p.name} draws ${p.triangles.toLocaleString("en")} triangles, ${round(p.triangles / Math.max(scene, 1))} times as many as the picture itself. Simpler shapes would do there.`);
    }
  }
  const tiny = r.parts.filter((p) => p.triangles_per_pixel > 0.5 && p.drawn > worst.counts.triangles * 0.02);
  for (const p of tiny.slice(0, 3)) {
    out.push(`${p.materials}: ${p.triangles.toLocaleString("en")} triangles in something only ${Math.round(p.pixels)} pixels wide, ${p.copies} times. A simpler version for far away would do (near ${p.near.join(", ")}).`);
  }
  if (!r.computer.quiet) out.push("The computer was busy with other work. Trust the counts and the comparisons, not the milliseconds.");
  return out;
}

const pad = (s: string | number, n: number) => String(s).padStart(n);
const comma = (n: number) => n.toLocaleString("en");

export function print(r: Report) {
  const { moments } = r;
  console.log(`\n${r.demo}, ${r.host === "mac" ? "Mac" : "web"}, ${r.size.join("x")}, ${r.card}`);
  const { load_per_core: load, other_gpu_percent: other } = r.computer;
  console.log(`computer: ${Math.round(load * 100)}% load${other === undefined ? "" : `, GPU ${other}% busy before we started`}${r.computer.quiet ? "" : "  <- busy, times are too long"}`);
  if (r.memory_mb.gpu) console.log(`memory: ${comma(Math.round(r.memory_mb.gpu))} MB on the GPU, ${comma(Math.round(r.memory_mb.program))} MB in all`);
  console.log(`\n   tick   GPU ms  usual     CPU ms  (tick  picture  record)  triangles   draws  copies  lamps`);
  for (const m of moments) {
    const mark = Math.max(m.gpu_ms.quick, m.cpu_ms.middle) > r.budget_ms ? "!" : " ";
    console.log(`${mark}${pad(m.tick, 6)} ${pad(m.gpu_ms.quick.toFixed(1), 8)} ${pad(m.gpu_ms.middle.toFixed(1), 6)} ${pad(m.cpu_ms.middle.toFixed(1), 8)}  ${pad(m.cpu_ms.tick.toFixed(1), 5)} ${pad(m.cpu_ms.build.toFixed(1), 8)} ${pad(m.cpu_ms.record.toFixed(1), 7)}  ${pad(comma(m.counts.triangles), 10)} ${pad(comma(m.counts.draws), 7)} ${pad(comma(m.counts.copies), 7)} ${pad(m.counts.lamps, 6)}`);
  }
  const worst = moments.find((m) => m.tick === r.worst.tick)!;
  console.log(`\nPasses at tick ${worst.tick}, the slowest moment. They overlap, so they add up to more than the whole.`);
  console.log(`  ${"pass".padEnd(16)}      ms  ${r.host === "mac" ? "corners  pixels " : ""}  triangles   draws`);
  for (const p of worst.passes.toSorted((a, b) => cost(b) - cost(a)).slice(0, 12)) {
    const split = r.host === "mac" ? `${pad(p.corners_ms.toFixed(2), 7)} ${pad(p.pixels_ms.toFixed(2), 7)} ` : "";
    console.log(`  ${p.name.padEnd(16)} ${pad(cost(p).toFixed(2), 7)}  ${split} ${pad(comma(p.triangles), 10)} ${pad(comma(p.draws), 7)}`);
  }
  console.log(`\nWhat it saves to leave something out, of ${r.full_ms} ms`);
  for (const c of r.costs) console.log(`  ${c.name.padEnd(30)} ${pad(c.saves_ms.toFixed(2), 7)} ms${c.sure ? "" : "  (too close to call)"}`);
  if (r.parts.length) {
    console.log(`\nHeaviest parts, over all passes`);
    console.log(`       drawn  triangles  copies  +unseen  pixels wide  what`);
    for (const p of r.parts.slice(0, 10)) {
      console.log(`  ${pad(comma(p.drawn), 10)} ${pad(comma(p.triangles), 10)} ${pad(comma(p.copies), 7)} ${pad(comma(p.elsewhere), 8)} ${pad(p.copies ? Math.round(p.pixels) : "-", 12)}  ${p.materials}, ${p.metres.toFixed(1)} m, near ${p.near.join(", ")}`);
    }
  }
  console.log(`\nWhat to look at`);
  for (const line of r.advice) console.log(`- ${line}`);
}

/** How a report differs from an earlier one. */
export function compareReports(old: Report, now: Report) {
  if (old.size.join() !== now.size.join() || old.host !== now.host) throw new Problem("the two reports were made at different sizes or on different hosts");
  console.log(`\nAgainst the report of ${old.at}`);
  const line = (name: string, a: number, b: number, spread: number, unit: string) => {
    const change = b - a;
    if (Math.abs(change) < 0.05) return;
    const percent = a ? ` (${change > 0 ? "+" : ""}${Math.round(change / a * 100)}%)` : "";
    const verdict = Math.abs(change) <= spread ? "too close to call" : change < 0 ? "better" : "worse";
    console.log(`  ${name.padEnd(28)} ${pad(unit ? a.toFixed(2) : comma(a), 10)} -> ${pad(unit ? b.toFixed(2) : comma(b), 10)} ${unit}${percent}  ${verdict}`);
  };
  for (const b of now.moments) {
    const a = old.moments.find((m) => m.tick === b.tick);
    if (!a) continue;
    line(`tick ${b.tick}: GPU`, a.gpu_ms.quick, b.gpu_ms.quick, a.gpu_ms.spread + b.gpu_ms.spread, "ms");
    line(`tick ${b.tick}: CPU`, a.cpu_ms.middle, b.cpu_ms.middle, a.cpu_ms.spread + b.cpu_ms.spread, "ms");
    for (const key of ["triangles", "draws", "copies"]) line(`tick ${b.tick}: ${key}`, a.counts[key], b.counts[key], 0, "");
  }
  if (!old.computer.quiet || !now.computer.quiet) console.log("  The computer was busy during at least one of the two. Counts are exact, milliseconds are not.");
}

/** Which functions keep the processor busy, from macOS's own `sample`. */
export async function processor(o: Options) {
  await buildNamed(o.demo);
  const request: Request = { demo: o.demo, width: o.size[0], height: o.size[1], from: o.from, to: o.to, step: 1, input: o.input, library: paths.namedFile(o.demo) };
  const file = await Deno.makeTempFile();
  try {
    const text = await show(`Watching the CPU work on ${o.demo}`, async () => {
      const host = new Deno.Command(paths.hostFile, { args: [...hostArguments(request), "--spin", "120"], stdout: "null", stderr: "piped" }).spawn();
      // Loading comes first and is not what we want to see, so the host says when it is done.
      let said = "";
      let sampling: ReturnType<typeof attempt> | undefined;
      for await (const words of host.stderr.pipeThrough(new TextDecoderStream())) {
        said += words;
        if (!said.includes("working")) continue;
        sampling ??= attempt("sample", [String(host.pid), "4", "1", "-mayDie", "-file", file]);
        // It works until we have seen enough.
        sampling.finally(() => {
          try {
            host.kill();
          } catch { /* it has already stopped */ }
        });
      }
      await host.status;
      if (!sampling) throw new Problem(said);
      const r = await sampling;
      if (!r.ok) throw new Problem(`sample failed:\n${r.text}`);
      return await Deno.readTextFile(file);
    });
    return busyFunctions(text);
  } finally {
    await Deno.remove(file);
  }
}

export interface Busy { name: string; alone_percent: number; with_callees_percent: number }

/** Reads the call tree of `sample`: a deeper line is called by the one above it. */
export function busyFunctions(text: string): Busy[] {
  const tree = text.slice(text.indexOf("Call graph:"), text.indexOf("Total number in stack"));
  const path: { depth: number; name: string; count: number; inner: number }[] = [];
  const alone = new Map<string, number>();
  const whole = new Map<string, number>();
  let total = 0;
  const leave = () => {
    const f = path.pop()!;
    alone.set(f.name, (alone.get(f.name) ?? 0) + f.count - f.inner);
    // A function that calls itself counts once.
    if (!path.some((p) => p.name === f.name)) whole.set(f.name, (whole.get(f.name) ?? 0) + f.count);
  };
  let main = false;
  for (const line of tree.split("\n")) {
    const m = line.match(/^([\s+!:|]*)(\d+) (.+?)(?:  \(in (.+?)\).*)?$/);
    if (!m) continue;
    const [, lead, count, long] = m;
    // blood$stage_stage.listed$e17d... is stage.listed.
    const name = long.replace(/^blood\$(?:[a-z0-9]+_)*?(?=[a-z0-9_]+\.)/, "").replace(/\$[0-9a-f]{32}$/, "");
    if (name.startsWith("Thread_")) {
      while (path.length) leave();
      main = name.includes("main-thread");
      if (main) total = Number(count);
      continue;
    }
    if (!main) continue;
    while (path.length && path.at(-1)!.depth >= lead.length) leave();
    if (path.length) path.at(-1)!.inner += Number(count);
    path.push({ depth: lead.length, name, count: Number(count), inner: 0 });
  }
  while (path.length) leave();
  const percent = (n: number) => Math.round(n / Math.max(total, 1) * 1000) / 10;
  return [...whole].map(([name, n]) => ({ name, alone_percent: percent(alone.get(name)!), with_callees_percent: percent(n) }));
}
