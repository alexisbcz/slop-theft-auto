// Reads the block of bytes that a demo makes for each picture. docs/architecture.md lists what is in it.
import { lookAt, multiply, perspective } from "./math.js";

export class Packet {
  /** `layout` is graph.json's `packet`. */
  constructor(bytes, layout) {
    this.bytes = bytes;
    this.head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = (at) => this.head.getUint32(at, true);
    this.layout = layout;
    this.counts = { shapes: n(8), glyphs: n(12), people: n(24), signs: n(28), placements: n(32), draws: 0, lamps: n(80) };
    for (let i = 0; i < 11; i++) this.counts.draws += n(36 + i * 4);
    this.tick = n(16);
    let at = layout.header + layout.globals;
    this.at = {};
    const sizes = [["shapes", layout.shape], ["glyphs", layout.glyph], ["people", layout.person], ["bones", layout.bones * layout.bone],
      ["signs", layout.sign], ["placements", layout.placement], ["draws", layout.draw], ["lamps", layout.lamp]];
    for (const [name, size] of sizes) {
      this.at[name] = at;
      at += this.counts[name === "bones" ? "people" : name] * size;
    }
  }

  floats(at, count) {
    return Array.from({ length: count }, (_, i) => this.head.getFloat32(at + i * 4, true));
  }

  #global(at, count) {
    return this.floats(this.layout.header + at, count);
  }

  get viewProjection() { return this.#global(0, 16); }
  get view() { return this.#global(64, 16); }
  get eye() { return this.#global(192, 3); }

  /** { center, radius, rotation, half, color, flags } */
  shape(i) {
    const at = this.at.shapes + i * this.layout.shape;
    const f = this.floats(at, 15);
    return { center: f.slice(0, 3), radius: f[3], rotation: f.slice(4, 8), half: f.slice(8, 11), color: f.slice(12, 15), flags: this.head.getUint32(at + 60, true) };
  }

  /** Three rows of the matrix that carries the skin of a bone. */
  bone(person, i) {
    return this.floats(this.at.bones + (person * this.layout.bones + i) * this.layout.bone, 12);
  }

  /** Triangles that the camera draws from models. */
  modelTriangles() {
    let triangles = 0;
    for (let i = 0; i < this.head.getUint32(36, true); i++) {
      const at = this.at.draws + i * this.layout.draw;
      triangles += this.head.getUint32(at + 4, true) / 3 * this.head.getUint32(at + 12, true);
    }
    return triangles;
  }

  /** Looks from somewhere else. The demo has already left out model parts that its own camera cannot see, so those stay missing. */
  setCamera({ eye, target, fov, near = 0.05 }, width, height) {
    const [view, lens] = [lookAt(eye, target), perspective(fov, width / height, near)];
    const put = (at, values) => values.forEach((v, i) => this.head.setFloat32(this.layout.header + at + i * 4, v, true));
    put(0, multiply(lens, view));
    put(64, view);
    put(192, [...eye, near]);
    put(224, [lens[0], lens[5]]);
  }
}
