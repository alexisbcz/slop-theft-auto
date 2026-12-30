// Keyboard, mouse and gamepad for a demo in a page that also has text fields: keys count only while the view has the focus.
// The records are the 64 bytes of engine/stage/input.blood.
import { INPUT_BYTES } from "/engine/host_web/demo.js";

const PAD_BUTTONS = [[0, 1], [10, 2], [1, 4], [2, 8], [7, 16], [6, 32], [9, 1 << 16], [12, 1 << 17], [13, 1 << 18], [14, 1 << 19], [15, 1 << 20]];

export class Input {
  /** Whether the demo gets keys and mouse. Otherwise records are empty and the page may use both. */
  live = false;
  /** Whether a click hides and holds the pointer. */
  capture = false;
  #held = new Set();
  #tapped = new Set();
  #mouse = { x: 0, y: 0, buttons: 0, tapped: 0 };
  #pointer = [0, -1];
  /** Notches since the last record. Away from the user is positive. */
  #wheel = 0;

  constructor(canvas, keys) {
    this.canvas = canvas;
    this.numbers = new Map(keys.map((k, i) => [k.web, i]));
    canvas.tabIndex = 0;
    canvas.addEventListener("keydown", (e) => {
      if (!this.live || e.metaKey || !this.numbers.has(e.code)) return;
      e.preventDefault();
      if (e.repeat) return;
      this.#held.add(e.code);
      this.#tapped.add(e.code);
    });
    addEventListener("keyup", (e) => this.#held.delete(e.code));
    canvas.addEventListener("blur", () => this.release());
    canvas.addEventListener("pointerdown", (e) => {
      canvas.focus();
      if (!this.live) return;
      if (this.capture && document.pointerLockElement !== canvas) canvas.requestPointerLock()?.catch?.(() => {});
      this.#move(e);
    });
    for (const kind of ["pointerup", "pointermove"]) canvas.addEventListener(kind, (e) => this.live && this.#move(e));
    canvas.addEventListener("wheel", (e) => {
      if (!this.live) return;
      e.preventDefault();
      this.#wheel -= e.deltaY / [100, 3, 1][e.deltaMode];
    }, { passive: false });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  release() {
    this.#held.clear();
    this.#tapped.clear();
    this.#wheel = 0;
    this.#mouse = { x: 0, y: 0, buttons: 0, tapped: 0 };
  }

  #move(e) {
    const buttons = e.buttons & 3;
    this.#mouse.tapped |= buttons & ~this.#mouse.buttons;
    this.#mouse.buttons = buttons;
    const captured = document.pointerLockElement === this.canvas;
    if (captured || e.buttons) {
      this.#mouse.x -= e.movementX;
      this.#mouse.y += e.movementY;
    }
    const { clientWidth, clientHeight } = this.canvas;
    const size = 1080 / clientHeight;
    this.#pointer = captured ? [0, -1] : [(e.offsetX - clientWidth / 2) * size, e.offsetY * size];
  }

  record() {
    const record = new DataView(new ArrayBuffer(INPUT_BYTES));
    if (!this.live) return new Uint8Array(record.buffer);
    const pad = [...navigator.getGamepads?.() ?? []].find((p) => p?.mapping === "standard");
    const stick = (i) => {
      const [x, y] = pad ? [pad.axes[i], -pad.axes[i + 1]] : [0, 0];
      return Math.hypot(x, y) > 0.12 ? [x, y] : [0, 0];
    };
    [...stick(0), ...stick(2), this.#mouse.x, this.#mouse.y, ...this.#pointer].forEach((v, i) => record.setFloat32(i * 4, v, true));
    record.setUint32(32, PAD_BUTTONS.reduce((bits, [i, bit]) => pad?.buttons[i]?.pressed ? bits | bit : bits, 0), true);
    record.setUint32(36, this.#mouse.buttons | this.#mouse.tapped, true);
    record.setFloat32(40, this.#wheel, true);
    for (const code of new Set([...this.#held, ...this.#tapped])) {
      const key = this.numbers.get(code);
      const at = 48 + (key >> 5) * 4;
      record.setUint32(at, (record.getUint32(at, true) | (1 << (key & 31))) >>> 0, true);
    }
    this.#tapped.clear();
    this.#mouse.x = this.#mouse.y = this.#mouse.tapped = this.#wheel = 0;
    return new Uint8Array(record.buffer);
  }
}
