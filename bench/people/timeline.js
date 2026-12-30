// The strip under the view: when feet and hands touch, the marked moments, and the frame that shows. Drag it to scrub.
import { h } from "/bench/shell/dom.js";

const ROWS = [[1, "left foot", "#7fb685"], [2, "right foot", "#e0705c"], [4, "left hand", "#6d9fd8"], [8, "right hand", "#c79be0"]];
const LEFT = 78;
const RIGHT = 14;

export class Timeline {
  frame = 0;

  /** `scrub(frame)` is called while someone drags. */
  constructor(parent, scrub) {
    this.canvas = h("canvas.timeline", { tabIndex: 0, role: "slider", "aria-label": "Frame", "aria-valuemin": "0" });
    this.el = h("div.strip", {}, this.canvas);
    parent.append(this.el);
    const put = (e) => {
      if (!this.recording) return;
      const wide = this.canvas.clientWidth - LEFT - RIGHT;
      const u = Math.min(Math.max((e.offsetX - LEFT) / wide, 0), 1);
      scrub(u * (this.recording.count - 1));
    };
    this.canvas.onpointerdown = (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      put(e);
    };
    this.canvas.onpointermove = (e) => e.buttons && put(e);
    this.canvas.onkeydown = (e) => {
      const by = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      scrub(Math.min(Math.max(Math.round(this.frame) + by, 0), this.recording.count - 1));
    };
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  open(recording, touch) {
    this.recording = recording;
    this.touch = Uint8Array.from({ length: recording.count }, (_, i) => touch(recording.first + i));
    this.rows = ROWS.filter(([bit]) => bit < 4 || this.touch.some((t) => t & bit));
    this.canvas.setAttribute("aria-valuemax", String(recording.count - 1));
    this.draw();
  }

  show(frame) {
    this.frame = frame;
    this.canvas.setAttribute("aria-valuenow", String(Math.round(frame)));
    this.draw();
  }

  draw() {
    const { canvas, recording } = this;
    const [w, t] = [canvas.clientWidth, canvas.clientHeight];
    if (!recording || !w) return;
    const size = devicePixelRatio;
    if (canvas.width !== Math.round(w * size) || canvas.height !== Math.round(t * size)) [canvas.width, canvas.height] = [Math.round(w * size), Math.round(t * size)];
    const c = canvas.getContext("2d");
    c.setTransform(size, 0, 0, size, 0, 0);
    c.clearRect(0, 0, w, t);
    c.font = "11px ui-monospace, monospace";
    c.textBaseline = "middle";
    const last = recording.count - 1;
    const x = (f) => LEFT + f / last * (w - LEFT - RIGHT);
    const [top, tall] = [34, 14];
    this.rows.forEach(([bit, name, color], i) => {
      const y = top + i * (tall + 6);
      c.fillStyle = "#a3a3a6";
      c.fillText(name, 6, y + tall / 2);
      c.fillStyle = "#161618";
      c.fillRect(LEFT, y, w - LEFT - RIGHT, tall);
      c.fillStyle = color;
      for (let f = 0; f < recording.count;) {
        if (!(this.touch[f] & bit)) { f++; continue; }
        const from = f;
        while (f < recording.count && this.touch[f] & bit) f++;
        c.fillRect(x(from), y, Math.max(x(Math.min(f, last)) - x(from), 1.5), tall);
      }
    });
    const bottom = top + this.rows.length * (tall + 6);
    // Seconds, as far apart as there is room for.
    const seconds = last / 30;
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find((s) => s / seconds * (w - LEFT) > 46) ?? 20;
    c.fillStyle = "#77777d";
    c.textAlign = "center";
    for (let s = 0; s <= seconds + 1e-6; s += step) {
      c.fillRect(x(s * 30), bottom, 1, 4);
      c.fillText(`${Number(s.toFixed(1))} s`, x(s * 30), bottom + 12);
    }
    let edge = [-1e9, -1e9];
    for (const [f, name] of [...recording.marks].sort((a, b) => a[0] - b[0])) {
      c.fillStyle = "#e0a52e";
      c.fillRect(x(f), 24, 1, bottom - 24);
      const wide = c.measureText(name).width / 2 + 4;
      const at = Math.min(Math.max(x(f), LEFT + wide), w - RIGHT - wide);
      // The second line is for names that would run into the one before.
      const line = at - wide > edge[0] ? 0 : 1;
      edge[line] = at + wide;
      c.fillText(name, at, line ? 20 : 7);
    }
    c.textAlign = "left";
    c.fillStyle = "#f2f2f0";
    c.fillRect(x(Math.min(this.frame, last)) - 1, 26, 2, bottom - 24);
  }
}
