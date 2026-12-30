// Serves the workbench pages and what the engine needs, and builds demos and labs when a page asks for one.
import { join, normalize } from "node:path/posix";
import { buildMaterials } from "../tools/assets/materials.ts";
import { buildWeb, webShaders } from "../tools/stage/build.ts";
import { buildLight } from "../tools/stage/light.ts";
import * as paths from "../tools/stage/paths.ts";
import { modified, Problem } from "../tools/stage/shell.ts";

export const APPS = ["demos", "models", "people"];

const types: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml",
  png: "image/png", wasm: "application/wasm",
};
const files: Record<string, string> = {
  "/graph.json": paths.graphFile,
  "/keys.json": paths.keysFile,
  "/font.r8": paths.fontFile,
  "/people.body": paths.bodyFile,
  "/people.motion": paths.motionFile,
  "/materials.pack": paths.materialFile,
};

/** Folder of a demo, or of a lab: a Blood package made for one of the apps, in bench/APP/lab. */
function sourceOf(name: string): string | undefined {
  if (paths.demos().includes(name)) return paths.demoFolder(name);
  const app = name.match(/^(\w+)_lab$/)?.[1];
  return app && APPS.includes(app) ? join(paths.root, "bench", app, "lab") : undefined;
}

async function newestSource(folder: string): Promise<number> {
  let newest = 0;
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) newest = Math.max(newest, await newestSource(path));
    else if (entry.name.endsWith(".blood")) newest = Math.max(newest, await modified(path));
  }
  return newest;
}

let queue: Promise<unknown> = Promise.resolve();

/** One build at a time, and only when something changed since the last. */
function build(name: string): Promise<void> {
  const mine = queue.then(async () => {
    const newest = Math.max(await newestSource(sourceOf(name)!), await newestSource(join(paths.root, "engine")));
    if (await modified(paths.wasmFile(name)) <= newest) await buildWeb(name);
    await buildLight(name, "web");
  });
  queue = mine.catch(() => {});
  return mine;
}

/** Every demo with the line that its package file starts with. */
async function listDemos() {
  return await Promise.all(paths.demos().map(async (name) => {
    const text = await Deno.readTextFile(join(paths.demoFolder(name), "package.blood")).catch(() => "");
    const about = text.match(/^\/\/\/ (?:`\w+`: )?(.*)/)?.[1] ?? "";
    const picture = await modified(paths.goldenFile(name, 90)) ? `/golden/${name}/90.png` : null;
    return { name, about, picture, built: await modified(paths.wasmFile(name)) > 0 };
  }));
}

export async function serve(port: number): Promise<string> {
  await buildMaterials();
  const pages = new Set<ReadableStreamDefaultController<Uint8Array>>();

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    // Other web sites must not be able to reach this server through the browser.
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) return new Response("no", { status: 403 });
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) return new Response("no", { status: 403 });
    const path = decodeURIComponent(url.pathname);

    const wanted = path.match(/^\/build\/(\w+)$/)?.[1];
    if (wanted && request.method === "POST") {
      if (!sourceOf(wanted)) return new Response(`there is no demo or lab called ${wanted}`, { status: 404 });
      try {
        await build(wanted);
        return new Response("ok");
      } catch (error) {
        return new Response(error instanceof Problem ? error.message : String(error), { status: 500 });
      }
    }
    if (request.method !== "GET") return new Response("no", { status: 405 });
    if (path === "/changes") {
      let page: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => void pages.add(page = c),
        cancel: () => void pages.delete(page),
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    if (path === "/shaders.json") return Response.json(await webShaders());
    if (path === "/demos.json") return Response.json(await listDemos());

    const golden = path.match(/^\/golden\/(\w+)\/(\d+)\.png$/);
    const built = path.match(/^\/(wasm|light)\/(\w+)\.\w+$/);
    let file = files[path];
    if (golden) file = paths.goldenFile(golden[1], Number(golden[2]));
    else if (built) file = built[1] === "wasm" ? paths.wasmFile(built[2]) : paths.lightFile(built[2]);
    else if (path === "/") file = join(paths.root, "bench/index.html");
    else if (/^\/(bench|engine\/host_web)\//.test(path) && normalize(path) === path) {
      if (APPS.some((app) => path === `/bench/${app}`)) return Response.redirect(`${url}/`);
      file = join(paths.root, path, path.endsWith("/") ? "index.html" : "");
    }
    try {
      if (!file) throw new Deno.errors.NotFound();
      const type = types[file.split(".").pop()!] ?? "application/octet-stream";
      const stamp = String(await modified(file));
      const headers = { "content-type": type, "cache-control": "no-store", "x-saved": stamp };
      // Large files go out as they are read.
      if (url.searchParams.has("saved")) return new Response(null, { headers });
      return new Response((await Deno.open(file)).readable, { headers });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };

  const server = Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, handle);
  void tellChanges(pages);
  return `http://127.0.0.1:${server.addr.port}`;
}

/** Tells open pages what was saved: "code", "look" or "page", and where: a demo, an app, "shell" or "engine". */
async function tellChanges(pages: Set<ReadableStreamDefaultController<Uint8Array>>) {
  const kinds = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const folders = ["engine", "demos", "bench"].map((f) => join(paths.root, f));
  for await (const event of Deno.watchFs(folders)) {
    if (event.kind === "access") continue;
    for (const path of event.paths) {
      const where = path.slice(paths.root.length).match(/^\/(?:demos|bench)\/(\w+)\//)?.[1] ?? "engine";
      if (path.endsWith(".blood")) kinds.add(`code ${where}`);
      else if (/\.wgsl$|graph\.json$/.test(path)) kinds.add("look engine");
      else if (/\/bench\/.*\.(js|css|html)$/.test(path)) kinds.add(`page ${where}`);
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const kind of kinds) {
        for (const page of pages) {
          try {
            page.enqueue(new TextEncoder().encode(`data: ${kind}\n\n`));
          } catch {
            pages.delete(page);
          }
        }
      }
      kinds.clear();
    }, 120);
  }
}
