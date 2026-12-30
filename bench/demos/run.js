// Everything that went into the open demo since tick 0, and moving through it. A demo depends only on its seed and its input, so
// the same input gives the same moment again. Copies of the demo's memory, taken now and then, save most of the work.
import { Demo, INPUT_BYTES } from "/engine/host_web/demo.js";

const PACE = 300;
/** Bytes for all copies together. A demo that would fit less than twice gets none, and always runs from the start. */
const MEMORY = 400e6;

export class Run {
  length = 0;
  /** What the page told a lab, in order: { tick, kind, data }. */
  events = [];
  /** Stops when the recorded input ends, instead of going on live. */
  stopAtEnd = false;
  /** Bytes for the next live tick, instead of the keyboard's. */
  tap;
  /** Called before a live tick, so that the page can still tell something that belongs to it. */
  /** Tells a fresh demo what it needs before its first tick. */
  greet = () => {};
  prepare; onseek; onend; onchange;
  #records = new Uint8Array(INPUT_BYTES * 3600);
  /** Per tick: 1 when there was input. */
  marks = new Uint8Array(3600);
  #next = 0;
  #copies = [];
  #pace = PACE;
  #seeking;

  constructor(view) {
    this.view = view;
    view.onbefore = (tick) => {
      if (tick >= this.length) this.prepare?.();
      this.#flush(tick);
    };
    view.feed = (tick) => {
      if (tick < this.length) return this.record(tick);
      const tap = this.tap;
      this.tap = undefined;
      return tap;
    };
    view.ontick = (ticks, record) => {
      if (ticks > this.length) {
        this.stopAtEnd = false;
        this.#push(record);
      } else if (ticks === this.length && !this.#seeking) {
        if (this.stopAtEnd) {
          view.playing = false;
          view.owed = 0;
        }
        this.onend?.();
      }
      if (ticks % this.#pace === 0) this.#copy(ticks);
    };
  }

  get tick() { return this.view.demo?.ticks ?? 0; }
  get seeking() { return Boolean(this.#seeking); }
  get copies() { return this.#copies.map((c) => c.tick); }

  record(tick) { return this.#records.slice(tick * INPUT_BYTES, (tick + 1) * INPUT_BYTES); }

  /** All input as one file, in the form that `./stage record --input` reads. */
  file() { return this.#records.slice(0, this.length * INPUT_BYTES); }

  #push(record) {
    if (this.length === this.marks.length) {
      const grow = (old) => {
        const more = new Uint8Array(old.length * 2);
        more.set(old);
        return more;
      };
      [this.#records, this.marks] = [grow(this.#records), grow(this.marks)];
    }
    this.#records.set(record, this.length * INPUT_BYTES);
    // The place of the pointer alone is not input.
    this.marks[this.length] = record.some((b, i) => b && (i < 24 || i >= 32)) ? 1 : 0;
    this.length++;
  }

  #flush(tick) {
    while (this.#next < this.events.length && this.events[this.#next].tick <= tick) {
      const { kind, data } = this.events[this.#next++];
      this.view.tell(kind, data);
    }
  }

  /** Tells a lab something now, and again whenever this moment comes back. What was recorded after it is dropped. */
  tell(kind, data) {
    this.cut();
    this.events.push({ tick: this.tick, kind, data });
    this.#flush(this.tick);
  }

  /** Forgets everything after this moment. Returns how many ticks that were. */
  cut() {
    const lost = this.length - this.tick;
    this.stopAtEnd = false;
    if (this.#next < this.events.length) this.events.length = this.#next;
    if (lost <= 0) return 0;
    this.length = this.tick;
    this.#copies = this.#copies.filter((c) => c.tick <= this.tick);
    this.onchange?.();
    return lost;
  }

  /** After the view opened a demo: tick 0, with an old run to go through again or an empty one. */
  begin({ records = new Uint8Array(), events = [] } = {}) {
    this.cancel();
    this.#copies = [];
    this.#pace = PACE;
    this.#load(records, events);
    this.greet();
    this.#copy(0);
    this.#flush(0);
  }

  #load(records, events) {
    this.length = 0;
    for (let at = 0; at + INPUT_BYTES <= records.length; at += INPUT_BYTES) this.#push(records.subarray(at, at + INPUT_BYTES));
    this.events = events;
    this.#next = 0;
    this.stopAtEnd = false;
    this.onchange?.();
  }

  /** The same demo and seed from tick 0 with other input. */
  async again(run = {}) {
    this.cancel();
    this.#copies = this.#copies.filter((c) => c.tick === 0);
    this.#load(run.records ?? new Uint8Array(), run.events ?? []);
    await this.#restore(this.#copies[0]);
    this.#flush(0);
  }

  #copy(tick) {
    if (this.#copies.some((c) => c.tick === tick)) return;
    const { demo } = this.view;
    if (demo.x.memory.buffer.byteLength * 2 > MEMORY) {
      if (tick === 0) this.#copies.push({ tick });
      return;
    }
    const bytes = new Uint8Array(demo.x.memory.buffer).slice();
    this.#copies.push({ tick, bytes, buffer: demo.buffer, size: demo.size, input: demo.input, handle: demo.handle });
    this.#copies.sort((a, b) => a.tick - b.tick);
    if (this.#copies.length > MEMORY / bytes.length) {
      this.#pace *= 2;
      this.#copies = this.#copies.filter((c) => c.tick % this.#pace === 0);
    }
  }

  async #restore(copy) {
    const { view } = this;
    if (!copy.bytes) {
      await view.restart();
      this.greet();
      this.#next = 0;
      return;
    }
    let demo = view.demo;
    if (demo.x.memory.buffer.byteLength !== copy.bytes.length) {
      // Memory cannot shrink, so an older moment needs a new home of the right size.
      demo = await Demo.load(view.wasm, view.motion, view.seed);
      demo.x.memory.grow((copy.bytes.length - demo.x.memory.buffer.byteLength) / 65536);
    }
    new Uint8Array(demo.x.memory.buffer).set(copy.bytes);
    Object.assign(demo, { buffer: copy.buffer, size: copy.size, input: copy.input, handle: copy.handle, ticks: copy.tick });
    view.demo = demo;
    view.owed = 0;
    view.broken = false;
    this.#next = this.events.findIndex((e) => e.tick >= copy.tick);
    if (this.#next < 0) this.#next = this.events.length;
  }

  /** Stops moving through time, wherever that is. */
  cancel() {
    if (!this.#seeking) return;
    this.view.playing = this.#seeking.playing;
    this.#seeking = undefined;
    this.onseek?.();
  }

  /** Goes to a recorded tick in small portions, so that the page stays usable. A new call replaces the one under way. */
  async seek(goal) {
    const { view } = this;
    goal = Math.min(Math.max(Math.round(goal), 0), this.length);
    const mine = { playing: this.#seeking ? this.#seeking.playing : view.playing };
    this.#seeking = mine;
    view.playing = false;
    try {
      const copy = this.#copies.findLast((c) => c.tick <= goal);
      if (goal < this.tick || copy.tick > this.tick) await this.#restore(copy);
      const from = this.tick;
      while (this.#seeking === mine && this.tick < goal) {
        const start = performance.now();
        while (this.tick < goal && performance.now() - start < 24) view.step();
        this.onseek?.((this.tick - from) / Math.max(goal - from, 1), goal);
        await new Promise((done) => setTimeout(done));
      }
      if (this.#seeking === mine) this.#flush(goal);
    } finally {
      if (this.#seeking === mine) this.cancel();
    }
  }
}
