// Keyboard, mouse and gamepad, as the 64-byte records of engine/stage/input.blood.
import { INPUT_BYTES } from "./demo.js";

const NAME_BYTES = 8;
const PAD_BUTTONS = [[0, 1], [10, 2], [1, 4], [2, 8], [7, 16], [6, 32], [9, 1 << 16], [12, 1 << 17], [13, 1 << 18], [14, 1 << 19], [15, 1 << 20]];

export class Controls {
  /** Called with the name of every key, in the order of keys.json. */
  onnames = () => {};
  #held = new Set();
  /** Keys pressed since the last record, so that a quick tap between two ticks still counts. */
  #tapped = new Set();
  #mouse = { x: 0, y: 0, buttons: 0, tapped: 0, wheel: 0 };
  #pointer = [0, -1];
  #captured = false;
  #wanted = true;

  constructor(canvas, keys) {
    this.canvas = canvas;
    this.keys = keys;
    this.numbers = new Map(keys.map((k, i) => [k.web, i]));
    this.names = keys.map((k) => k.name);
    addEventListener("keydown", (e) => {
      // Leave the browser its own shortcuts.
      if (e.metaKey) return;
      if (!this.numbers.has(e.code)) return;
      e.preventDefault();
      if (e.repeat) return;
      this.#learn(e.code, e.key);
      this.#held.add(e.code);
      this.#tapped.add(e.code);
      if (e.code !== "Escape") this.#lock();
    });
    addEventListener("keyup", (e) => this.#held.delete(e.code));
    addEventListener("blur", () => {
      this.#held.clear();
      this.#mouse.buttons = 0;
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("pointerdown", () => this.#lock());
    for (const kind of ["pointerdown", "pointerup", "pointermove"]) canvas.addEventListener(kind, (e) => this.#move(e));
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      // One notch counts 1, whatever unit the browser gives. Away from the player is positive.
      this.#mouse.wheel -= e.deltaY / [100, 3, 1][e.deltaMode];
    }, { passive: false });
    canvas.addEventListener("pointerleave", () => this.#pointer = [0, -1]);
    document.addEventListener("pointerlockchange", () => {
      const captured = document.pointerLockElement === canvas;
      // The browser keeps the Escape that frees the pointer to itself, so pass it on.
      if (this.#captured && !captured && this.#wanted) this.#tapped.add("Escape");
      this.#captured = captured;
    });
    this.#ask();
  }

  /** Whether the demo wants the pointer hidden and held. Browsers allow it only after a click or a key. */
  capture(wanted) {
    this.#wanted = wanted;
    if (!wanted && this.#captured) document.exitPointerLock();
  }

  async #lock() {
    if (!this.#wanted || this.#captured) return;
    // Chrome refuses for a second after Escape; the next click or key tries again.
    try {
      await this.canvas.requestPointerLock();
    } catch { /* not yet */ }
  }

  #move(e) {
    const buttons = (e.buttons & 1) | (e.buttons & 2);
    this.#mouse.tapped |= buttons & ~this.#mouse.buttons;
    this.#mouse.buttons = buttons;
    if (this.#captured || (e.buttons && this.#wanted)) {
      this.#mouse.x -= e.movementX;
      this.#mouse.y += e.movementY;
    }
    const { clientWidth, clientHeight } = this.canvas;
    const unit = 1080 / clientHeight;
    this.#pointer = this.#captured ? [0, -1] : [(e.offsetX - clientWidth / 2) * unit, e.offsetY * unit];
  }

  /** Asks the browser what is printed on the keys. Safari and Firefox cannot say, so there we learn as keys go down. */
  async #ask() {
    try {
      const map = await navigator.keyboard.getLayoutMap();
      this.keys.forEach((k, i) => {
        const shown = map.get(k.web);
        if (shown) this.names[i] = this.#plain(shown, k);
      });
    } catch { /* learn instead */ }
    this.#send();
  }

  #learn(code, key) {
    const i = this.numbers.get(code);
    if (key.length !== 1 || key === " " || !code.startsWith("Key")) return;
    const name = this.#plain(key, this.keys[i]);
    if (name === this.names[i]) return;
    this.names[i] = name;
    this.#send();
  }

  /** The font has plain letters only. Number keys keep their number, which French keyboards print as the second sign. */
  #plain(shown, key) {
    if (key.web.startsWith("Digit")) return key.name;
    const letter = shown.normalize("NFD")[0].toUpperCase();
    return /^[!-~]$/.test(letter) ? letter : key.name;
  }

  #send() {
    const bytes = new Uint8Array(this.names.length * NAME_BYTES);
    this.names.forEach((name, i) => bytes.set(new TextEncoder().encode(name).subarray(0, NAME_BYTES), i * NAME_BYTES));
    this.onnames(bytes);
    this.sent = bytes;
  }

  record() {
    const record = new DataView(new ArrayBuffer(INPUT_BYTES));
    const pad = [...navigator.getGamepads?.() ?? []].find((p) => p?.mapping === "standard");
    const stick = (i) => {
      const [x, y] = pad ? [pad.axes[i], -pad.axes[i + 1]] : [0, 0];
      return Math.hypot(x, y) > 0.12 ? [x, y] : [0, 0];
    };
    [...stick(0), ...stick(2), this.#mouse.x, this.#mouse.y, ...this.#pointer]
      .forEach((value, i) => record.setFloat32(i * 4, value, true));
    const buttons = PAD_BUTTONS.reduce((bits, [i, bit]) => pad?.buttons[i]?.pressed ? bits | bit : bits, 0);
    record.setUint32(32, buttons, true);
    record.setUint32(36, this.#mouse.buttons | this.#mouse.tapped, true);
    record.setFloat32(40, this.#mouse.wheel, true);
    for (const code of [...this.#held, ...this.#tapped]) {
      const key = this.numbers.get(code);
      const at = 48 + (key >> 5) * 4;
      record.setUint32(at, (record.getUint32(at, true) | (1 << (key & 31))) >>> 0, true);
    }
    this.#tapped.clear();
    this.#mouse.x = this.#mouse.y = this.#mouse.tapped = this.#mouse.wheel = 0;
    return new Uint8Array(record.buffer);
  }
}
