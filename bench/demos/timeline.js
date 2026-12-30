// The strip in the bottom panel: how far the run goes, where something was pressed, and where we are. Drag to move.
import { button } from "/bench/shell/controls.js";
import { h } from "/bench/shell/dom.js";

export const clock = (ticks) => `${Math.floor(ticks / 3600)}:${(ticks % 3600 / 60).toFixed(2).padStart(5, "0")}`;

export function createTimeline(parent, run, { cut }) {
  const [now, about, done] = [h("output"), h("span.soft"), h("progress", { max: "1" })];
  const canvas = h("canvas", { tabIndex: 0, role: "slider", "aria-label": "Moment of the run", "aria-valuemin": "0" });
  const wait = h("div.wait", { hidden: true }, done);
  button(wait, { label: "Stop here", run: () => run.cancel() });
  const head = h("header", {}, now, about, wait);
  const cutter = button(head, { label: "Forget what follows", run: cut });
  parent.append(h("div.timeline", {}, head, canvas));

  run.onseek = (share, goal) => {
    // Short trips are over before anybody could read this.
    wait.hidden = share === undefined || goal - run.tick < 60;
    if (share !== undefined) done.value = share;
  };
  const shown = () => Math.max(run.length, run.tick, 600);
  const at = (e) => (e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth * shown();
  let scale;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    scale = shown();
    run.seek(at(e));
  };
  canvas.onpointermove = (e) => scale && run.seek(at(e));
  canvas.onpointerup = canvas.onpointercancel = () => scale = undefined;
  canvas.onkeydown = (e) => {
    const goal = { ArrowLeft: run.tick - 1, ArrowRight: run.tick + 1, PageUp: run.tick - 60, PageDown: run.tick + 60, Home: 0, End: run.length }[e.key];
    if (goal === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    run.view.playing = false;
    run.seek(goal);
  };

  return function draw() {
    if (!canvas.clientWidth) return;
    const [tick, length, all] = [run.tick, run.length, shown()];
    now.textContent = clock(tick);
    about.textContent = `tick ${tick} of ${length}${run.stopAtEnd ? ", replaying" : ""}`;
    canvas.setAttribute("aria-valuemax", length);
    canvas.setAttribute("aria-valuenow", tick);
    cutter.el.hidden = tick >= length;
    const [w, t] = [canvas.clientWidth, canvas.clientHeight];
    const dots = devicePixelRatio;
    if (canvas.width !== Math.round(w * dots) || canvas.height !== Math.round(t * dots)) [canvas.width, canvas.height] = [w * dots, t * dots];
    const c = canvas.getContext("2d");
    c.setTransform(dots, 0, 0, dots, 0, 0);
    c.clearRect(0, 0, w, t);
    const x = (n) => n / all * w;
    const top = 20;
    c.fillStyle = "#27272b";
    c.fillRect(0, top, x(length), t - top);
    c.fillStyle = "#e0a52e2e";
    c.fillRect(0, top, x(tick), t - top);
    // One bar for each pixel in which something was pressed.
    c.fillStyle = "#a3a3a6";
    for (let p = 0; p < x(length); p++) {
      const to = Math.min(Math.ceil((p + 1) / w * all), length);
      for (let i = Math.floor(p / w * all); i < to; i++) {
        if (run.marks[i]) {
          c.fillRect(p, top + (t - top) * 0.35, 1, (t - top) * 0.3);
          break;
        }
      }
    }
    c.fillStyle = "#6d9fd8";
    for (const e of run.events) if (e.tick) c.fillRect(x(e.tick), top + (t - top) * 0.7, 1, (t - top) * 0.3);
    c.font = "10px ui-monospace, monospace";
    const step = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800].find((s) => x(s * 60) > 56) ?? 3600;
    for (let s = 0; s * 60 <= all; s += step) {
      c.fillStyle = "#45454c";
      c.fillRect(x(s * 60), 14, 1, t);
      c.fillStyle = "#a3a3a6";
      c.fillText(s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, x(s * 60) + 3, 11);
    }
    c.fillStyle = "#e0a52e";
    c.fillRect(Math.min(x(tick), w - 2), 0, 2, t);
  };
}
