// The browser page: input, timing and showing the image. `./stage web DEMO` serves it.
import { Demo, INPUT_BYTES, TELL } from "./demo.js";
import { Controls } from "./controls.js";
import { Renderer } from "./renderer.js";
import { fillSaves, storeSaves } from "./saves.js";

const query = new URLSearchParams(location.search);
const name = query.get("demo");
const problem = document.querySelector("#problem");
const canvas = document.querySelector("canvas");
const bytes = async (path) => {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};
/** Only the server on this computer has the characters. Without them people are mannequins. */
const looksIfAny = async () => {
  const response = await fetch("/looks.pack", { cache: "no-store" });
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
};
const show = (error) => {
  problem.hidden = false;
  problem.textContent = String(error?.message ?? error);
};

async function start() {
  if (!navigator.gpu) throw new Error("This browser has no WebGPU.");
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("WebGPU found no graphics card.");
  // The developer tools. `&plain` leaves them out, `&tools=2` opens them.
  const tools = query.has("plain") ? undefined : await import("./tools.js");
  const clocks = tools && adapter.features.has("timestamp-query") ? ["timestamp-query"] : [];
  const device = await adapter.requestDevice({ requiredFeatures: clocks });
  device.onuncapturederror = (e) => show(e.error);
  const json = (path) => fetch(path, { cache: "no-store" }).then((r) => r.json());
  const [graph, shaders, keys, font, body, motion, materials, looks, wasm] = await Promise.all([
    json("/graph.json"),
    json("/shaders.json"),
    json("/keys.json"),
    bytes("/font.r8"),
    bytes("/people.body"),
    bytes("/people.motion"),
    bytes("/materials.pack"),
    looksIfAny(),
    bytes(`/demos/${name}.wasm`),
  ]);
  document.title = name;
  const demo = await Demo.load(wasm, motion);
  const light = demo.light() && await bytes(`/light/${name}.light`);
  const renderer = await Renderer.create(device, { graph, shaders, font, body, materials, light, looks, mesh: demo.mesh(), model: demo.model() });
  if (query.has("capture")) return capture(demo, renderer);
  play(demo, renderer, device, new Controls(canvas, keys.keys), tools);
}

/** Draws one tick at an exact size and sends the pixels to the tools, for `./stage compare --browser`. */
async function capture(demo, renderer) {
  const [tick, width, height] = ["tick", "width", "height"].map((k) => Number(query.get(k)));
  if (query.has("look")) demo.tellLooks(renderer.looks.length, Number(query.get("look")));
  while (demo.ticks < tick) demo.tick();
  renderer.resize(width, height);
  const pixels = await renderer.read(demo.frame(width, height));
  await fetch(`/capture?tick=${tick}`, { method: "POST", body: pixels });
  document.title = "captured";
}

function play(demo, renderer, device, controls, tools) {
  const context = canvas.getContext("webgpu");
  const format = "rgba8unorm";
  context.configure({ device, format, usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  controls.onnames = (names) => demo.tell(TELL.names, names);
  if (controls.sent) controls.onnames(controls.sent);
  // Each demo keeps its own settings. They stay in this browser.
  const place = `stage/${name}/settings`;
  const saved = localStorage.getItem(place);
  if (saved) demo.tell(TELL.settings, Uint8Array.from(saved.split(","), Number));
  let revision = 0;
  if (tools) demo.tell(TELL.tools, tools.toolState(true, Number(query.get("tools") ?? 0), Number(query.get("view") ?? 0), 0));
  let watch;
  fillSaves(demo, name);
  addEventListener("pagehide", () => {
    demo.tell(TELL.leaving, new Uint8Array());
    storeSaves(demo, name);
  });
  let offered = false;

  let last = 0;
  let owed = 0;
  const step = (now) => {
    try {
      const wish = demo.wish();
      if (wish.quit) return quit(device);
      if (wish.revision !== revision) {
        revision = wish.revision;
        localStorage.setItem(place, wish.settings.join());
      }
      controls.capture(wish.capture);
      const width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
      const height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
      if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
      renderer.resize(width, height, wish.scale);
      if (tools && wish.measure !== Boolean(renderer.meter)) {
        renderer.meter = wish.measure ? new tools.Meter(device) : undefined;
        watch = wish.measure ? new tools.Watch(demo, name) : undefined;
      }
      watch?.next(now);
      const begun = performance.now();
      owed = Math.min(owed + (last ? (now - last) / 1000 : 0), 0.1);
      last = now;
      while (owed >= 1 / 60 - 1e-4) {
        demo.tick(controls.record());
        owed -= 1 / 60;
      }
      storeSaves(demo, name);
      const moved = performance.now();
      const packet = demo.frame(renderer.renderWidth, renderer.renderHeight);
      const built = performance.now();
      const encoder = device.createCommandEncoder();
      const image = renderer.draw(packet, encoder);
      encoder.copyTextureToTexture({ texture: image }, { texture: context.getCurrentTexture() }, [width, height]);
      device.queue.submit([encoder.finish()]);
      if (watch) {
        const [move, build, record] = [moved - begun, built - moved, performance.now() - built];
        watch.recorded(Object.assign(renderer.meter.frame, { tick: demo.ticks, move, build, record }));
        renderer.meter.finish().catch(() => {});
      }
      // The menu offers the characters once somebody is there to wear them.
      if (!offered && renderer.looks.length && renderer.people) {
        offered = true;
        demo.tellLooks(renderer.looks.length);
      }
      requestAnimationFrame(step);
    } catch (error) {
      show(error);
    }
  };
  requestAnimationFrame(step);
  new EventSource("/reload").onmessage = () => location.reload();
}

/** Browsers only let a page close a tab that a page opened, so there is a goodbye for the other case. */
function quit(device) {
  document.exitPointerLock();
  device.destroy();
  canvas.remove();
  document.querySelector("#over").hidden = false;
  close();
}

start().catch(show);
