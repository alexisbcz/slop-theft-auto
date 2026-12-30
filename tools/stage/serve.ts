// A local web server for playing demos in the browser. Only this computer can reach it.
import { join } from "node:path/posix";
import { webShaders } from "./build.ts";
import * as paths from "./paths.ts";

const types: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  json: "application/json",
  wasm: "application/wasm",
  r8: "application/octet-stream",
  body: "application/octet-stream",
  pack: "application/octet-stream",
  light: "application/octet-stream",
  motion: "application/octet-stream",
};

// looks.pack may be artwork that must not be passed on. This server answers only this computer, so here it may.
const files: Record<string, string> = {
  "/looks.pack": paths.looksFile,
  "/graph.json": paths.graphFile,
  "/keys.json": paths.keysFile,
  "/font.r8": paths.fontFile,
  "/people.body": paths.bodyFile,
  "/materials.pack": paths.materialFile,
  "/people.motion": paths.motionFile,
};

export interface Server {
  url: string;
  /** Makes every open page load again. */
  reload: () => void;
  /** The next picture a page sends back with `?capture`. */
  capture: () => Promise<Uint8Array>;
  close: () => Promise<void>;
}

export function serve(port: number): Server {
  const pages = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let captured = Promise.withResolvers<Uint8Array>();

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/capture") {
      captured.resolve(new Uint8Array(await request.arrayBuffer()));
      return new Response("ok");
    }
    // What a page with the developer tools open measured, for `./stage live`.
    if (request.method === "POST" && url.pathname.startsWith("/measured/")) {
      const text = await request.text();
      const { demo } = JSON.parse(text);
      const folder = paths.measured(typeof demo === "string" && /^\w+$/.test(demo) ? demo : "web");
      await Deno.mkdir(folder, { recursive: true });
      if (url.pathname === "/measured/live") await Deno.writeTextFile(join(folder, "live.json"), text);
      else await Deno.writeTextFile(join(folder, "hitches.jsonl"), `${text}\n`, { append: true });
      return new Response("ok");
    }
    if (url.pathname === "/reload") {
      let page: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => void pages.add(page = c),
        cancel: () => void pages.delete(page),
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    if (url.pathname === "/shaders.json") return Response.json(await webShaders());
    const demo = url.pathname.match(/^\/demos\/(\w+)\.wasm$/);
    const light = url.pathname.match(/^\/light\/(\w+)\.light$/);
    const page = url.pathname.match(/^\/(\w+\.(?:html|js))?$/);
    const file = files[url.pathname] ?? (demo
      ? paths.wasmFile(demo[1])
      : light
      ? paths.lightFile(light[1])
      : page
      ? join(paths.root, "engine/host_web", page[1] ?? "index.html")
      : undefined);
    try {
      if (!file) throw new Deno.errors.NotFound();
      const type = types[file.split(".").pop()!];
      return new Response(await Deno.readFile(file), { headers: { "content-type": type, "cache-control": "no-store" } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };

  const server = Deno.serve({ hostname: "127.0.0.1", port, onListen: () => {} }, handle);
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    reload: () => {
      for (const page of pages) {
        try {
          page.enqueue(new TextEncoder().encode("data: now\n\n"));
        } catch {
          pages.delete(page);
        }
      }
    },
    capture: async () => {
      const pixels = await captured.promise;
      captured = Promise.withResolvers();
      return pixels;
    },
    close: () => server.shutdown(),
  };
}
