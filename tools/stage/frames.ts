// Asks either host for images. Both give raw RGBA, one frame after another, plus packet checksums.
import { existsSync } from "node:fs";
import { checksum, Demo, IDLE, INPUT_BYTES } from "../../engine/host_web/demo.js";
import { Renderer } from "../../engine/host_web/renderer.js";
import type { Target } from "./build.ts";
import { readGraph, webShaders } from "./build.ts";
import * as paths from "./paths.ts";
import { Problem } from "./shell.ts";

export interface Request {
  demo: string;
  width: number;
  height: number;
  from: number;
  to: number;
  step: number;
  /** Below 1, draws fewer pixels and rebuilds the full size: with MetalFX on the Mac, a cubic filter on the web. */
  scale?: number;
  /** A saved input file to replay. */
  input?: string;
}

export interface Frame {
  tick: number;
  pixels: Uint8Array;
  /** Checksum of the packet, equal on both hosts when the demo behaves the same. */
  hash: string;
}

export function hostArguments(r: Request): string[] {
  const list = [
    "--library", paths.libraryFile(r.demo), "--graph", paths.graphFile, "--shaders", paths.shaderOut,
    "--font", paths.fontFile, "--body", paths.bodyFile, "--motion", paths.motionFile, "--keys", paths.keysFile, "--materials", paths.materialFile,
     "--width", r.width, "--height", r.height, "--from", r.from, "--to", r.to, "--step", r.step,
  ].map(String);
  if (existsSync(paths.lightFile(r.demo))) list.push("--light", paths.lightFile(r.demo));
  if (r.scale) list.push("--scale", String(r.scale));
  if (r.input) list.push("--input", r.input);
  return list;
}

/** Starts the Mac host and hands over its raw output. */
export function macStream(r: Request) {
  return new Deno.Command(paths.hostFile, { args: hostArguments(r), stdout: "piped", stderr: "inherit" }).spawn();
}

async function macFrames(r: Request): Promise<Frame[]> {
  const hashFile = await Deno.makeTempFile();
  const result = await new Deno.Command(paths.hostFile, {
    args: [...hostArguments(r), "--hashes", hashFile],
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) throw new Problem(new TextDecoder().decode(result.stderr));
  const lines = (await Deno.readTextFile(hashFile)).trim().split("\n");
  await Deno.remove(hashFile);
  const size = r.width * r.height * 4;
  return lines.map((line, i) => {
    const [tick, hash] = line.split(" ");
    return { tick: Number(tick), hash, pixels: result.stdout.subarray(i * size, (i + 1) * size) };
  });
}

/** Draws with WebGPU without a browser. */
export async function* webFrames(r: Request): AsyncGenerator<Frame> {
  const device = await (await navigator.gpu.requestAdapter())?.requestDevice();
  if (!device) throw new Problem("WebGPU found no graphics card");
  let problem: string | undefined;
  device.addEventListener("uncapturederror", (e) => problem ??= (e as GPUUncapturedErrorEvent).error.message);
  const demo = await Demo.load(await Deno.readFile(paths.wasmFile(r.demo)), await Deno.readFile(paths.motionFile));
  const renderer = await Renderer.create(device, {
    graph: await readGraph(),
    shaders: await webShaders(),
    font: await Deno.readFile(paths.fontFile),
    mesh: demo.mesh(),
    body: await Deno.readFile(paths.bodyFile),
    model: demo.model(),
    materials: await Deno.readFile(paths.materialFile),
    light: demo.light() && await Deno.readFile(paths.lightFile(r.demo)),
  });
  renderer.resize(r.width, r.height, r.scale ?? 1);
  const inputs = r.input ? await Deno.readFile(r.input) : new Uint8Array();
  for (let tick = r.from; tick <= r.to; tick += r.step) {
    while (demo.ticks < tick) {
      const at = demo.ticks * INPUT_BYTES;
      demo.tick(at + INPUT_BYTES <= inputs.length ? inputs.subarray(at, at + INPUT_BYTES) : IDLE);
    }
    const packet = demo.frame(renderer.renderWidth, renderer.renderHeight);
    const pixels = await renderer.read(packet);
    if (problem) throw new Problem(`WebGPU: ${problem}`);
    yield { tick, pixels, hash: checksum(packet) };
  }
  device.destroy();
}

export function frames(target: Target, r: Request): Promise<Frame[]> {
  return target === "mac" ? macFrames(r) : Array.fromAsync(webFrames(r));
}
