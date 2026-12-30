// A demo compiled to WebAssembly. Mirrors engine/host_mac/demo.m.

const ABI_VERSION = 2;
export const INPUT_BYTES = 64;
/** Numbers of engine/stage/session.blood. */
export const TELL = { names: 1, settings: 2, tools: 3, measured: 4, looks: 5, saves: 6, begin: 7, stored: 8, leaving: 9 };
export const IDLE = new Uint8Array(INPUT_BYTES);

export class Demo {
  /** `motion` is engine/assets/people.motion. */
  static async load(wasm, motion, seed = 1) {
    const { instance } = await WebAssembly.instantiate(wasm, {});
    return new Demo(instance.exports, motion, seed);
  }

  constructor(exports, motion, seed) {
    this.x = exports;
    exports.__wasm_call_ctors?.();
    const abi = exports.stage_abi();
    if (abi !== ABI_VERSION) throw new Error(`demo ABI ${abi}, host ABI ${ABI_VERSION}`);
    this.input = exports.blood_alloc(INPUT_BYTES, 16) >>> 0;
    this.#grow(1 << 20);
    this.handle = this.#send(motion, (p, n) => exports.stage_open(seed, p, n));
    if (!this.handle) throw new Error("the demo did not start");
    this.ticks = 0;
  }

  #grow(size) {
    if (this.buffer) this.x.blood_free(this.buffer, this.size);
    this.size = size;
    this.buffer = this.x.blood_alloc(size, 16) >>> 0;
    if (!this.buffer) throw new Error("the demo ran out of memory");
  }

  /** Lends the demo some bytes for one call. */
  #send(bytes, call) {
    const at = this.x.blood_alloc(bytes.length || 1, 16) >>> 0;
    new Uint8Array(this.x.memory.buffer).set(bytes, at);
    const result = call(at, bytes.length);
    this.x.blood_free(at, bytes.length || 1);
    return result;
  }

  /** Calls a function that fills the buffer, growing it once if it was too small. */
  #receive(call) {
    let n = call(this.buffer, this.size);
    if (n < 0) {
      this.#grow(-n * 2);
      n = call(this.buffer, this.size);
    }
    // A copy, because the demo's memory may move on its next call.
    return new Uint8Array(this.x.memory.buffer, this.buffer, n).slice();
  }

  /** The detailed parts it can place, or undefined. */
  model() {
    return this.x.stage_model && this.#receive((p, n) => this.x.stage_model(p, n));
  }

  /** What the light tool needs to know, or undefined when the demo shows no light worked out beforehand. */
  light() {
    return this.x.stage_light && this.#receive((p, n) => this.x.stage_light(p, n));
  }

  mesh() {
    return this.#receive((p, n) => this.x.stage_mesh(p, n));
  }

  /** Gives false when a save was refused. */
  tell(kind, bytes) {
    return this.#send(bytes, (p, n) => this.x.stage_tell(this.handle, kind, p, n)) !== 0;
  }

  /** Hands over every save on this computer, as pairs of slot number and file. */
  tellSaves(files) {
    const all = new Uint8Array(files.reduce((sum, [, file]) => sum + 8 + file.length, 0));
    const view = new DataView(all.buffer);
    let at = 0;
    for (const [slot, file] of files) {
      view.setUint32(at, slot, true);
      view.setUint32(at + 4, file.length, true);
      all.set(file, at + 8);
      at += 8 + file.length;
    }
    this.tell(TELL.saves, all);
  }

  /** Goes to a saved moment, before the first tick. */
  begin(file) {
    if (!this.x.stage_fresh) throw new Error("this demo cannot be saved or loaded, see docs/saves.md");
    if (!this.tell(TELL.begin, file)) throw new Error("the demo refused the save: damaged, from a newer version, or of another demo");
  }

  /** The next save to store, or undefined. Stays the same until `answer`. */
  fresh() {
    const bytes = this.x.stage_fresh && this.#receive((p, n) => this.x.stage_fresh(this.handle, p, n));
    if (!bytes?.length) return undefined;
    return { slot: new DataView(bytes.buffer).getUint32(0, true), file: bytes.subarray(4) };
  }

  answer(slot, stored) {
    this.tell(TELL.stored, new Uint8Array(new Uint32Array([slot, stored ? 1 : 0]).buffer));
  }

  /** How many characters there are besides the mannequin, and maybe who the player is now. */
  tellLooks(count, chosen) {
    this.tell(TELL.looks, new Uint8Array(new Uint32Array(chosen === undefined ? [count] : [count, chosen]).buffer));
  }

  /** What the demo wants from its host; the bytes are listed in engine/stage/session.blood. */
  wish() {
    const bytes = this.#receive((p, n) => this.x.stage_wish(this.handle, p, n));
    const [flags, scale, revision] = new Uint32Array(bytes.buffer, 0, 3);
    return { capture: (flags & 1) !== 0, quit: (flags & 2) !== 0, measure: (flags & 4) !== 0, scale: scale / 100, revision, settings: bytes.subarray(12) };
  }

  tick(input = IDLE) {
    new Uint8Array(this.x.memory.buffer).set(input, this.input);
    this.x.stage_tick(this.handle, this.input, INPUT_BYTES);
    this.ticks++;
  }

  frame(width, height) {
    return this.#receive((p, n) => this.x.stage_frame(this.handle, width, height, p, n));
  }
}

/** The same checksum the Mac host writes for each packet. */
export function checksum(bytes) {
  let hash = 0xcbf29ce484222325n;
  for (const b of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(b)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}
