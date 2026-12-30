// Pictures and videos, through ffmpeg.
import { dirname } from "node:path/posix";
import type { Target } from "./build.ts";
import { macStream, type Request, webFrames } from "./frames.ts";
import { Problem } from "./shell.ts";

const raw = (width: number, height: number, fps = 60) =>
  ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps), "-i", "-"];

async function ffmpeg(args: string[], input?: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const child = new Deno.Command("ffmpeg", {
    args: ["-v", "error", "-y", ...args],
    stdin: input ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const result = child.output();
  if (input) {
    const stream = input instanceof Uint8Array ? ReadableStream.from([input]) : input;
    // If ffmpeg stops early the pipe breaks; its own message below explains why.
    await stream.pipeTo(child.stdin).catch(() => {});
  }
  const { success, stdout, stderr } = await result;
  if (!success) throw new Problem(`ffmpeg: ${new TextDecoder().decode(stderr)}`);
  return stdout;
}

export async function writePng(path: string, pixels: Uint8Array, width: number, height: number) {
  await Deno.mkdir(dirname(path), { recursive: true });
  // Without the alpha channel, viewers cannot show the picture as see-through.
  await ffmpeg([...raw(width, height), "-frames:v", "1", "-pix_fmt", "rgb24", path], pixels);
}

export function readPng(path: string): Promise<Uint8Array> {
  return ffmpeg(["-i", path, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
}

function stream(target: Target, r: Request): { pixels: ReadableStream<Uint8Array>; done: Promise<void> } {
  if (target === "web") {
    const pixels = ReadableStream.from((async function* () {
      for await (const f of webFrames(r)) yield f.pixels;
    })());
    return { pixels, done: Promise.resolve() };
  }
  const host = macStream(r);
  const done = host.status.then((s) => {
    if (!s.success) throw new Problem("the Mac host stopped early");
  });
  return { pixels: host.stdout, done };
}

export interface VideoOptions {
  /** Size of the finished video; the request may be larger, and is then scaled down for smoother edges. */
  width: number;
  height: number;
  /** ProRes, for editing, instead of H.264, for sharing. */
  master: boolean;
}

export async function writeVideo(path: string, target: Target, r: Request, o: VideoOptions) {
  await Deno.mkdir(dirname(path), { recursive: true });
  const filter = `scale=${o.width}:${o.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,` +
    "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv";
  // Tagged as BT.709 so that players do not shift the colours.
  const color = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];
  const codec = o.master
    ? ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]
    : ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  const { pixels, done } = stream(target, r);
  await Promise.all([
    ffmpeg([...raw(r.width, r.height, 60 / r.step), "-vf", filter, ...codec, ...color, path], pixels),
    done,
  ]);
}

/** One picture holding many moments, left to right and top to bottom. */
export async function writeSheet(path: string, target: Target, r: Request, columns: number) {
  await Deno.mkdir(dirname(path), { recursive: true });
  const count = Math.floor((r.to - r.from) / r.step) + 1;
  const grid = `${columns}x${Math.ceil(count / columns)}`;
  const { pixels, done } = stream(target, r);
  await Promise.all([
    ffmpeg([...raw(r.width, r.height), "-vf", `tile=${grid}:padding=4`, "-frames:v", "1", "-pix_fmt", "rgb24", path], pixels),
    done,
  ]);
}
