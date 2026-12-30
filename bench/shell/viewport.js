// Runs a demo or a lab in the middle of the page: time, camera, drawing on top, and talking to the Blood side.
import { Demo } from "/engine/host_web/demo.js";
import { Renderer } from "/engine/host_web/renderer.js";
import { h } from "./dom.js";
import { Input } from "./input.js";
import { add, cross, scale, sub, unit } from "./math.js";
import { Packet } from "./packet.js";

const TICK = 1 / 60;
const get = async (path) => {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response;
};
const json = async (path) => (await get(path)).json();
const bytes = async (path) => new Uint8Array(await (await get(path)).arrayBuffer());

/** For the textures, which are hundreds of megabytes: this browser keeps them until the file changes. */
async function kept(path) {
  const saved = (await get(`${path}?saved`)).headers.get("x-saved");
  const store = await caches.open("bench");
  const old = await store.match(path);
  if (old?.headers.get("x-saved") === saved) return new Uint8Array(await old.arrayBuffer());
  const fresh = await get(path);
  const data = new Uint8Array(await fresh.arrayBuffer());
  // Nobody waits for this. Without room to keep it, the page still works, only slower.
  store.put(path, new Response(data, { headers: { "x-saved": saved } })).catch(() => store.delete(path));
  return data;
}

/** Turns around `target` with the mouse: drag to turn, shift or right button to move sideways, wheel to come closer. */
export class Orbit {
  target = [0, 1, 0];
  yaw = 0.6;
  pitch = 0.25;
  distance = 6;
  fov = 40;
  nearest = 0.05;
  farthest = 300;

  constructor(canvas, active = () => true) {
    let last;
    canvas.addEventListener("pointerdown", (e) => {
      if (!active() || e.defaultPrevented) return;
      canvas.setPointerCapture(e.pointerId);
      last = [e.clientX, e.clientY];
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!last || !active() || !e.buttons) return void (last = undefined);
      const [x, y] = [e.clientX - last[0], e.clientY - last[1]];
      last = [e.clientX, e.clientY];
      if (e.shiftKey || e.buttons & 6) {
        const step = this.distance * Math.tan(this.fov * Math.PI / 360) * 2 / canvas.clientHeight;
        const ahead = unit(sub(this.target, this.eye));
        const right = unit(cross(ahead, [0, 1, 0]));
        this.target = add(this.target, add(scale(right, -x * step), scale(cross(right, ahead), y * step)));
      } else {
        this.yaw -= x * 0.006;
        this.pitch = Math.min(Math.max(this.pitch + y * 0.006, -1.5), 1.5);
      }
      this.onchange?.();
    });
    canvas.addEventListener("wheel", (e) => {
      if (!active()) return;
      e.preventDefault();
      const pixels = e.deltaY * (e.deltaMode ? 16 : 1);
      this.distance = Math.min(Math.max(this.distance * Math.exp(pixels * 0.0015), this.nearest), this.farthest);
      this.onchange?.();
    }, { passive: false });
  }

  get eye() {
    const flat = Math.cos(this.pitch) * this.distance;
    return add(this.target, [Math.sin(this.yaw) * flat, Math.sin(this.pitch) * this.distance, Math.cos(this.yaw) * flat]);
  }

  /** Starts from a camera, for example the demo's own. */
  from(eye, target) {
    const d = sub(eye, target);
    this.target = [...target];
    this.distance = Math.max(Math.hypot(...d), this.nearest);
    this.yaw = Math.atan2(d[0], d[2]);
    this.pitch = Math.asin(d[1] / this.distance);
  }
}

export class Viewport {
  playing = true;
  /** 1 is real time. */
  speed = 1;
  /** Share of the full image size that the scene is drawn at. */
  quality = 1;
  /** "demo" leaves the camera alone; "free" looks through `orbit`. Labs that take a camera themselves stay on "demo". */
  camera = "demo";
  /** Replaces the input of a tick: (tick) => 64 bytes, or undefined for the live input. */
  feed;
  /** Called before each tick, after each tick, with every packet, and with (context, packet) to draw on top. */
  onbefore; ontick; onpacket; onoverlay;
  onerror = (error) => console.error(error);
  stats = { fps: 0, tick: 0, draw: 0 };

  static async create(host) {
    if (!navigator.gpu) throw new Error("This browser has no WebGPU. Use a recent Chrome, Edge or Safari.");
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("WebGPU found no graphics card.");
    const v = new Viewport();
    v.device = await adapter.requestDevice();
    v.device.onuncapturederror = (e) => v.onerror(e.error);
    v.canvas = h("canvas", { "aria-label": "View" });
    v.top = h("canvas.overlay", { "aria-hidden": "true" });
    host.append(v.canvas, v.top);
    v.context = v.canvas.getContext("webgpu");
    v.context.configure({ device: v.device, format: "rgba8unorm", usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const [keys, font, body, motion, materials] = await Promise.all([
      json("/keys.json"), bytes("/font.r8"), bytes("/people.body"), bytes("/people.motion"), kept("/materials.pack"),
    ]);
    v.shared = { font, body, materials };
    v.motion = motion;
    v.input = new Input(v.canvas, keys.keys);
    v.orbit = new Orbit(v.canvas, () => !v.input.live);
    const loop = (now) => {
      requestAnimationFrame(loop);
      v.#frame(now);
    };
    requestAnimationFrame(loop);
    return v;
  }

  /** Builds and opens a demo ("heights") or a lab ("models_lab"). What was open stays until the new one works. */
  async open(name, { seed = 1 } = {}) {
    const opening = this.opening = {};
    const response = await fetch(`/build/${name}`, { method: "POST" });
    if (!response.ok) throw new Error(await response.text());
    const [graph, shaders, wasm] = await Promise.all([json("/graph.json"), json("/shaders.json"), bytes(`/wasm/${name}.wasm`)]);
    const demo = await Demo.load(wasm, this.motion, seed);
    const light = demo.light()?.length ? await bytes(`/light/${name}.light`) : undefined;
    // Someone asked for another one in the meantime.
    if (this.opening !== opening) return false;
    const renderer = await Renderer.create(this.device, { graph, shaders, ...this.shared, light, mesh: demo.mesh(), model: demo.model() });
    if (this.opening !== opening) return false;
    this.#drop();
    Object.assign(this, { name, seed, wasm, demo, renderer, graph, owed: 0, packet: undefined, broken: false });
    return true;
  }

  #drop() {
    if (!this.renderer) return;
    this.demo.x.stage_close(this.demo.handle);
    const { textures, buffers, meshes, modelIndices } = this.renderer;
    const indices = [...Object.values(meshes).map((m) => m.indices), modelIndices];
    for (const part of [...Object.values(textures), ...Object.values(buffers), ...indices]) part?.destroy();
    this.renderer = this.demo = undefined;
  }

  /** Back to tick 0 with the same model and pictures. */
  async restart(seed = this.seed) {
    const [old, fresh] = [this.demo, await Demo.load(this.wasm, this.motion, seed)];
    if (this.demo !== old) return;
    old.x.stage_close(old.handle);
    this.demo = fresh;
    this.seed = seed;
    this.owed = 0;
    this.broken = false;
  }

  /** Runs exact ticks now, whatever the clock says. */
  step(count = 1) {
    for (let i = 0; i < count; i++) {
      this.onbefore?.(this.demo.ticks);
      const live = this.input.record();
      const record = this.feed?.(this.demo.ticks) ?? live;
      this.demo.tick(record);
      this.ontick?.(this.demo.ticks, record);
    }
  }

  /** Sends bytes to the Blood side: stage_tell(handle, kind, bytes). Labs use kinds from 100 up. */
  tell(kind, data = new Uint8Array()) {
    this.demo.tell(kind, data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data));
  }

  /** Calls an export of the form name(handle, ...numbers, out) that fills a buffer. Undefined when there is no such export. */
  ask(name, ...numbers) {
    const { x, handle } = this.demo;
    if (!x[name]) return undefined;
    for (let size = 1 << 16;;) {
      const at = x.blood_alloc(size, 16) >>> 0;
      const n = x[name](handle, ...numbers, at, size);
      const out = n < 0 ? undefined : new Uint8Array(x.memory.buffer, at, n).slice();
      x.blood_free(at, size);
      if (out) return out;
      size = -n;
    }
  }

  /** Where a point of the world is on the overlay, in CSS pixels, or undefined behind the camera. */
  project([x, y, z]) {
    const m = this.matrix;
    if (!m) return undefined;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0.01) return undefined;
    const [px, py] = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]];
    return [(px / w + 1) / 2 * this.canvas.clientWidth, (1 - py / w) / 2 * this.canvas.clientHeight];
  }

  #frame(now) {
    const passed = Math.min((now - (this.last ?? now)) / 1000, 0.1);
    this.last = now;
    if (!this.demo || this.broken || !this.canvas.clientWidth) return;
    try {
      const start = performance.now();
      if (this.playing) {
        this.owed += passed * this.speed;
        while (this.owed >= TICK - 1e-4) {
          this.step();
          this.owed -= TICK;
          // A demo that cannot keep up runs slower instead of falling further and further behind.
          if (performance.now() - start > 60) this.owed = 0;
        }
      }
      const ticked = performance.now();
      this.draw();
      const s = this.stats;
      const blend = (old, x) => old + (x - old) * 0.08;
      if (passed) s.fps = blend(s.fps || 60, 1 / passed);
      s.tick = blend(s.tick, ticked - start);
      s.draw = blend(s.draw, performance.now() - ticked);
    } catch (error) {
      this.broken = true;
      this.onerror(error);
    }
  }

  draw() {
    const { canvas, top, renderer, device } = this;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((n) => Math.max(1, Math.round(n * devicePixelRatio)));
    for (const c of [canvas, top]) if (c.width !== width || c.height !== height) [c.width, c.height] = [width, height];
    renderer.resize(width, height, this.quality);
    const packet = new Packet(this.demo.frame(renderer.renderWidth, renderer.renderHeight), this.graph.packet);
    if (this.camera === "free") {
      const { eye, target, fov } = this.orbit;
      packet.setCamera({ eye, target, fov }, width, height);
    }
    this.packet = packet;
    this.onpacket?.(packet);
    this.matrix = packet.viewProjection;
    const encoder = device.createCommandEncoder();
    const image = renderer.draw(packet.bytes, encoder);
    encoder.copyTextureToTexture({ texture: image }, { texture: this.context.getCurrentTexture() }, [width, height]);
    device.queue.submit([encoder.finish()]);
    const c = top.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, width, height);
    c.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    this.onoverlay?.(c, packet);
  }

  /** The current picture as a PNG, without what is drawn on top. */
  async picture() {
    const pixels = await this.renderer.read(this.packet.bytes);
    const image = new ImageData(new Uint8ClampedArray(pixels.buffer), this.renderer.width, this.renderer.height);
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext("2d").putImageData(image, 0, 0);
    return canvas.convertToBlob();
  }
}

/** Calls `react(kind, where)` when someone saves a file: "code", "look" or "page", in a demo, an app, "shell" or "engine". */
export function onChanges(react) {
  new EventSource("/changes").onmessage = (e) => react(...e.data.split(" "));
}

export function download(blob, name) {
  const link = h("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
