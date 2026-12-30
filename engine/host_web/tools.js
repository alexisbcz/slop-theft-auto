// Measures what each picture costs in the browser. Mirrors engine/host_mac/tools.m. A page opened with `&plain` never
// loads this file.
import { TELL } from "./demo.js";

const MOST = 48;
const SHOWN = 120;
const KEPT = 600;
const round = (x) => Number.isFinite(x) ? Math.round(x * 1000) / 1000 : 0;
const sum = (list, get) => list.reduce((n, x) => n + get(x), 0);

/** Clocks around every pass. Without the "timestamp-query" feature it still counts triangles and draws. */
export class Meter {
  /** The picture being recorded. */
  frame;
  #spare = [];

  constructor(device) {
    this.device = device;
    this.clocks = device.features.has("timestamp-query");
  }

  begin(counts) {
    this.frame = { ...counts, interval: 0, move: 0, build: 0, record: 0, wait: 0, gpu: 0, passes: [], done: false };
    this.now = this.clocks ? this.#spare.pop() ?? this.#make() : undefined;
  }

  #make() {
    const size = MOST * 16;
    const U = GPUBufferUsage;
    return {
      set: this.device.createQuerySet({ type: "timestamp", count: MOST * 2 }),
      inner: this.device.createBuffer({ size, usage: U.QUERY_RESOLVE | U.COPY_SRC }),
      outer: this.device.createBuffer({ size, usage: U.COPY_DST | U.MAP_READ }),
    };
  }

  /** Counts for a pass, and what its descriptor needs. */
  pass(name) {
    const i = this.frame.passes.length;
    const cost = { name, corners: 0, pixels: 0, triangles: 0, draws: 0, copies: 0 };
    this.frame.passes.push(cost);
    const clocks = this.now && i < MOST
      ? { querySet: this.now.set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }
      : undefined;
    return { cost, clocks };
  }

  /** After the last pass. */
  end(encoder) {
    if (!this.now) return;
    const count = Math.min(this.frame.passes.length, MOST);
    encoder.resolveQuerySet(this.now.set, 0, count * 2, this.now.inner, 0);
    encoder.copyBufferToBuffer(this.now.inner, 0, this.now.outer, 0, count * 16);
  }

  /** After the picture was handed to the graphics card. WebGPU does not tell corners from pixels, and a pass starts its
   * corners while the one before still fills pixels. So each is charged only for the time after the others had ended. */
  async finish() {
    const { frame, now } = this;
    if (now) {
      await now.outer.mapAsync(GPUMapMode.READ);
      const t = new BigUint64Array(now.outer.getMappedRange());
      const count = Math.min(frame.passes.length, MOST);
      let [first, last] = [t[0], t[0]];
      for (let i = 0; i < count; i++) {
        const [a, b] = [t[i * 2], t[i * 2 + 1]];
        const from = i && a < last ? last : a;
        frame.passes[i].pixels = b > from ? Number(b - from) / 1e6 : 0;
        if (a < first) first = a;
        if (b > last) last = b;
      }
      frame.gpu = Number(last - first) / 1e6;
      now.outer.unmap();
      this.#spare.push(now);
    } else {
      await this.device.queue.onSubmittedWorkDone();
    }
    frame.done = true;
    return frame;
  }
}

/** The same shape as the Mac host writes. */
export function toJson(f) {
  return {
    tick: f.tick,
    frame_ms: round(f.interval),
    gpu_ms: round(f.gpu),
    cpu_ms: { tick: round(f.move), build: round(f.build), record: round(f.record), wait: round(f.wait) },
    counts: {
      triangles: sum(f.passes, (p) => p.triangles),
      draws: sum(f.passes, (p) => p.draws),
      copies: f.copies,
      lamps: f.lamps,
      people: f.people,
      shapes: f.shapes,
      signs: f.signs,
      characters: f.glyphs,
    },
    size: [f.width, f.height],
    passes: f.passes.map((p) => ({
      name: p.name,
      corners_ms: round(p.corners),
      pixels_ms: round(p.pixels),
      triangles: p.triangles,
      draws: p.draws,
      copies: p.copies,
    })),
  };
}

/** Whether a session offers the tools, what it shows, its view, and what it leaves out. */
export const toolState = (ready, show, view, without) => new Uint8Array(new Uint32Array([ready ? 1 : 0, show, view, without]).buffer);

/** The tools of a page: keeps the latest pictures and tells the demo and `./stage live` about them. */
export class Watch {
  #frames = [];
  #then = 0;
  #averaged = 0;
  #sent = 0;
  #checked = 0;
  #hitches = 0;
  /** A demo moves 60 times a second, so that is what a picture has time for. */
  #budget = 1000 / 60;
  #summary;

  constructor(demo, title) {
    this.demo = demo;
    this.title = title;
  }

  /** At the start of a picture, in milliseconds. */
  next(now) {
    const last = this.#frames.at(-1);
    if (last && now - this.#then < 1000) last.interval = now - this.#then;
    this.#then = now;
    while (this.#checked < this.#frames.length - 1 && this.#frames[this.#checked].done) {
      const f = this.#frames[this.#checked++];
      const before = this.#frames.slice(Math.max(this.#checked - 16, 0), this.#checked - 1).map((x) => x.interval).sort((a, b) => a - b);
      const usual = before[before.length >> 1] ?? 0;
      // The first pictures load things. When all are slow, that is not a hitch but the frame rate.
      if (f.tick < 60 || f.interval < this.#budget * 1.5 || f.interval < usual * 1.8) continue;
      this.#hitches++;
      fetch("/measured/hitch", { method: "POST", body: JSON.stringify({ demo: this.title, ...toJson(f) }) }).catch(() => {});
    }
    if (now - this.#averaged > 250) {
      this.#averaged = now;
      this.#average();
    }
    if (this.#summary) this.#tell();
    if (this.#summary && now - this.#sent > 1000) {
      this.#sent = now;
      fetch("/measured/live", { method: "POST", body: JSON.stringify(this.#summary.json) }).catch(() => {});
    }
  }

  recorded(frame) {
    this.#frames.push(frame);
    if (this.#frames.length > KEPT) {
      this.#frames.shift();
      if (this.#checked) this.#checked--;
    }
  }

  #average() {
    const done = this.#frames.filter((f) => f.done && f.interval > 0);
    if (!done.length) return;
    const times = done.map((f) => f.interval).sort((a, b) => a - b);
    const late = done.slice(-30);
    const mean = (get) => sum(late, get) / late.length;
    const newest = late.at(-1);
    const passes = new Map();
    for (const f of late) {
      for (const p of f.passes) {
        const all = passes.get(p.name) ?? { ...p, corners: 0, pixels: 0 };
        all.pixels += p.pixels / late.length;
        passes.set(p.name, all);
      }
    }
    const shown = {
      ...newest,
      interval: mean((f) => f.interval),
      gpu: mean((f) => f.gpu),
      move: mean((f) => f.move),
      build: mean((f) => f.build),
      record: mean((f) => f.record),
      wait: 0,
      passes: [...passes.values()],
    };
    const slow = times[Math.floor((times.length - 1) * 0.99)];
    const worst = times.at(-1);
    const memory = (performance.memory?.usedJSHeapSize ?? 0) / 1048576 + this.demo.x.memory.buffer.byteLength / 1048576;
    const busy = (shown.move + shown.build + shown.record) / shown.interval * 100;
    this.#summary = {
      shown,
      numbers: [shown.interval, slow, worst, this.#budget, shown.gpu, shown.move, shown.build, shown.record, 0, 0, memory, busy, -1, -1, this.#hitches, newest.gpu ? 1 : 0],
      json: {
        ...toJson(shown),
        demo: this.title,
        host: "web",
        at: Math.floor(Date.now() / 1000),
        fps: round(1000 / shown.interval),
        slow_ms: round(slow),
        worst_ms: round(worst),
        budget_ms: round(this.#budget),
        hitches: this.#hitches,
        memory_mb: { program: round(memory) },
        processor_percent: round(busy),
      },
    };
  }

  /** In the order that `Measured.decode` in engine/stage/tools.blood reads. */
  #tell() {
    const { shown, numbers } = this.#summary;
    const recent = this.#frames.slice(-SHOWN - 1, -1);
    const out = new DataView(new ArrayBuffer(8 + 24 * 4 + shown.passes.length * 28 + recent.length * 4));
    out.setUint32(0, shown.passes.length, true);
    out.setUint32(4, recent.length, true);
    numbers.forEach((x, i) => out.setFloat32(8 + i * 4, x, true));
    [sum(shown.passes, (p) => p.triangles), sum(shown.passes, (p) => p.draws), shown.copies, shown.lamps, shown.people, shown.shapes, shown.width, shown.height]
      .forEach((x, i) => out.setUint32(72 + i * 4, x, true));
    let at = 104;
    for (const p of shown.passes) {
      new Uint8Array(out.buffer).set(new TextEncoder().encode(p.name).subarray(0, 16), at);
      out.setFloat32(at + 16, p.corners, true);
      out.setFloat32(at + 20, p.pixels, true);
      out.setUint32(at + 24, p.triangles, true);
      at += 28;
    }
    recent.forEach((f, i) => out.setFloat32(at + i * 4, f.interval, true));
    this.demo.tell(TELL.measured, new Uint8Array(out.buffer));
  }
}
