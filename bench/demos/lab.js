// The physics lab: what each experiment can change, the mouse as a hand, and what goes on inside. The other end is lab/talk.blood.
import * as ui from "/bench/shell/controls.js";
import { h, memory } from "/bench/shell/dom.js";
import { add, arrow, ball, box, cameraOf, dot, dotAt, hit, label, line, rayAt, scale, sub } from "./overlays.js";
import { length, turn } from "/bench/shell/math.js";

const TELL = { setup: 100, number: 101, grab: 102, hand: 103, release: 104, edit: 105, add: 106, remove: 107, shove: 108 };
const NUMBERS = ["count", "size", "mass", "grip", "bounce", "height", "angle", "power", "awake"];
/** These change while it runs. The others build the experiment again. */
const LIVE = new Set(["mass", "grip", "bounce", "awake"]);

const count = (value, max, name = "How many") => [name, 1, max, 1, value];
const size = (value, min = 0.1, max = 1, name = "Size, m") => [name, min, max, 0.01, value];
const mass = (value, name = "Mass, kg") => [name, 0.1, 200, 0.1, value];
const grip = (value, name = "Grip") => [name, 0, 1.5, 0.01, value];
const bounce = (value, name = "Bounce") => [name, 0, 0.95, 0.01, value];

export const EXPERIMENTS = [
  { id: "stack", label: "Stack", about: "A tower of boxes. Pull one out.", from: [3.4, 2.4, 5], at: [0, 1.1, 0],
    numbers: { count: count(6, 20), size: size(0.4), mass: mass(5), grip: grip(0.5), bounce: bounce(0), height: ["Gap to fall, m", 0, 1, 0.01, 0] } },
  { id: "dominoes", label: "Dominoes", about: "A row that falls one after the other.", from: [1.5, 2.6, 6.4], at: [0, 0.4, 0],
    numbers: { count: count(16, 40), size: size(0.8, 0.3, 1.5, "Height, m"), mass: mass(4), grip: grip(0.4), bounce: bounce(0), height: ["Apart, m", 0.15, 1.2, 0.01, 0.4], power: ["Ball speed, m/s", 0, 10, 0.1, 3] } },
  { id: "ramp", label: "Ramp and grip", about: "The same box with more and more grip. Red numbers must slide.", from: [4.6, 4, 8.6], at: [0, 1.2, 0],
    numbers: { count: count(6, 10), size: size(0.45, 0.2, 0.8), mass: mass(10), grip: grip(0.9, "Highest grip"), angle: ["Slope, degrees", 0, 60, 0.5, 24] } },
  { id: "bounce", label: "Bounce", about: "Balls from the same height, from dead to lively.", from: [1.5, 2.4, 7.6], at: [0, 1.3, 0],
    numbers: { count: count(7, 12), size: size(0.36, 0.1, 0.8), mass: mass(1), grip: grip(0.5), bounce: bounce(0.9, "Highest bounce"), height: ["Drop from, m", 0.2, 6, 0.05, 2.5] } },
  { id: "joints", label: "Chain and gate", about: "Links tied at their ends, a weight, and a gate on a hinge.", from: [1.6, 3.4, 8.4], at: [-1.2, 1.6, 0],
    numbers: { count: count(9, 20, "Links"), size: size(0.3, 0.15, 0.6, "Link, m"), mass: mass(1, "Link mass, kg"), grip: grip(0.4), bounce: bounce(0), power: ["Weight at the end, kg", 0, 60, 0.5, 6] } },
  { id: "wrecker", label: "Wrecking ball", about: "A heavy ball on a rope meets a wall.", awake: true, from: [5.4, 3, 6.4], at: [0, 1.3, 0.4],
    numbers: { count: count(30, 72, "Bricks"), size: size(0.45, 0.25, 0.7), mass: mass(6, "Brick mass, kg"), grip: grip(0.5), bounce: bounce(0), height: ["Rope, m", 2, 6, 0.05, 3.6], angle: ["Pulled back, degrees", 0, 85, 1, 55], power: ["Ball mass, kg", 5, 500, 5, 150] } },
  { id: "pile", label: "Pile", about: "Boxes and balls dropped into a pen. The seed changes the mess.", from: [3.6, 3.8, 5.4], at: [0, 0.7, 0],
    numbers: { count: count(50, 150), size: size(0.3, 0.15, 0.6), mass: mass(3), grip: grip(0.5), bounce: bounce(0.1), height: ["Drop from, m", 1, 8, 0.1, 2] } },
  { id: "knock", label: "Knock people over", about: "Each ball weighs twice as much as the one before. Light ones only make people sway.", from: [4.4, 2, 5.4], at: [0, 1, 0.6],
    numbers: { count: count(3, 6, "People"), size: size(0.3, 0.1, 0.6, "Ball, m"), mass: mass(6, "First ball, kg"), grip: grip(0.5), bounce: bounce(0.2), height: ["Thrown from, m", 0.2, 2, 0.05, 1.2], power: ["Ball speed, m/s", 2, 20, 0.1, 10] } },
  { id: "push", label: "Push crates", about: "People walk into crates. Each weighs twice as much as the one before.", from: [4.6, 2.6, 6], at: [0, 0.8, 0.4],
    numbers: { count: count(4, 6, "People"), size: size(0.8, 0.5, 1.1), mass: mass(15, "First crate, kg"), grip: grip(0.45), bounce: bounce(0) } },
];

/** Four bytes each: whole numbers first, then decimals. */
const pack = (whole, decimals = []) => {
  const out = new DataView(new ArrayBuffer((whole.length + decimals.length) * 4));
  whole.forEach((x, i) => out.setUint32(i * 4, x, true));
  decimals.forEach((x, i) => out.setFloat32((whole.length + i) * 4, x, true));
  return new Uint8Array(out.buffer);
};

const table = (bytes, width) => {
  const data = new DataView(bytes.buffer);
  return Array.from({ length: bytes.length / 4 / width }, (_, row) => ({
    f: (i, n) => n ? Array.from({ length: n }, (_, k) => data.getFloat32((row * width + i + k) * 4, true)) : data.getFloat32((row * width + i) * 4, true),
    i: (i) => data.getInt32((row * width + i) * 4, true),
  }));
};

export class Lab {
  things = [];
  spots = [];
  ties = [];
  selected;
  #held;
  #sent;
  #values;
  #shows = memory.get("demos/lab-shows", { speed: true, forces: true, friction: false, middle: false, sleep: true, ties: true, numbers: false });
  #add = memory.get("demos/lab-add", { size: 0.4, mass: 5, grip: 0.5, bounce: 0.1, speed: 12 });

  constructor(view, run, shell) {
    Object.assign(this, { view, run, shell });
    const host = view.canvas.parentElement;
    const on = (kind, react) => host.addEventListener(kind, (e) => this.experiment && !view.input.live && e.target === view.canvas && react(e), true);
    on("pointerdown", (e) => this.#down(e));
    on("pointermove", (e) => this.#move(e));
    for (const kind of ["pointerup", "pointercancel"]) on(kind, () => this.release());
    host.addEventListener("wheel", (e) => {
      if (!this.#held) return;
      e.preventDefault();
      e.stopPropagation();
      this.#held.far = Math.max(0.5, this.#held.far * Math.exp(-e.deltaY * 0.001));
      this.#aim(this.#held.x, this.#held.y);
    }, { capture: true, passive: false });
  }

  get values() { return this.#values; }

  /** The first event of every run. */
  setup() {
    return { tick: 0, kind: TELL.setup, data: pack([EXPERIMENTS.indexOf(this.experiment)], NUMBERS.map((n) => this.#values[n] ?? 0)) };
  }

  /** Chooses an experiment, or none. */
  use(experiment, values) {
    this.experiment = experiment;
    this.selected = this.#held = undefined;
    this.things = [];
    if (!experiment) return;
    this.#values = Object.fromEntries(Object.entries(experiment.numbers).map(([name, n]) => [name, n[4]]));
    this.#values.awake = experiment.awake ? 1 : 0;
    Object.assign(this.#values, values ?? memory.get(`demos/lab/${experiment.id}`, {}));
  }

  #save() { memory.set(`demos/lab/${this.experiment.id}`, this.#values); }

  /** Fills the right sidebar. */
  build(parent) {
    const { experiment } = this;
    const numbers = ui.section(parent, experiment.label, { key: "demos/experiment" });
    const sliders = {};
    for (const [name, [title, min, max, step, value]] of Object.entries(experiment.numbers)) {
      sliders[name] = ui.slider(numbers, {
        label: title, min, max, step, value: this.#values[name],
        change: (x) => {
          if (this.#values[name] === x) return;
          this.#values[name] = x;
          this.#save();
          if (LIVE.has(name)) this.run.tell(TELL.number, pack([NUMBERS.indexOf(name)], [x]));
          else this.restart();
        },
      });
      sliders[name].first = value;
    }
    // Things that lie still stop being worked out. Whatever hits them fast meets a wall for one tick.
    const sleep = ui.toggle(numbers, {
      label: "Let things sleep", value: !this.#values.awake,
      change: (x) => {
        this.#values.awake = x ? 0 : 1;
        this.#save();
        this.run.tell(TELL.number, pack([NUMBERS.indexOf("awake")], [this.#values.awake]));
      },
    });
    const row = ui.buttons(numbers);
    ui.button(row, { label: "Build again", main: true, run: () => this.restart() });
    ui.button(row, {
      label: "First values",
      run: () => {
        for (const [name, s] of Object.entries(sliders)) s.set(this.#values[name] = s.first);
        this.#values.awake = experiment.awake ? 1 : 0;
        sleep.set(!experiment.awake);
        this.#save();
        this.restart();
      },
    });

    this.panel = ui.section(parent, "Chosen thing", { key: "demos/thing" });
    this.#thingPanel();

    const more = ui.section(parent, "Add things", { key: "demos/add" });
    const keep = (name) => (x) => {
      this.#add[name] = x;
      memory.set("demos/lab-add", this.#add);
    };
    ui.slider(more, { label: "Size, m", min: 0.1, max: 1.5, value: this.#add.size, change: keep("size") });
    ui.slider(more, { label: "Mass, kg", min: 0.1, max: 200, step: 0.1, value: this.#add.mass, change: keep("mass") });
    ui.slider(more, { label: "Grip", min: 0, max: 1.5, value: this.#add.grip, change: keep("grip") });
    ui.slider(more, { label: "Bounce", min: 0, max: 0.95, value: this.#add.bounce, change: keep("bounce") });
    ui.slider(more, { label: "Throw, m/s", min: 1, max: 30, step: 0.5, value: this.#add.speed, change: keep("speed") });
    const adders = ui.buttons(more);
    ui.button(adders, { label: "Drop a box", run: () => this.drop(0) });
    ui.button(adders, { label: "Drop a ball", run: () => this.drop(1) });
    ui.button(adders, { label: "Throw a ball", run: () => this.throwBall() });

    const shows = ui.section(parent, "Show inside", { key: "demos/shows" });
    const names = {
      speed: "Speed", forces: "Contact forces", friction: "Friction", middle: "Centre of mass", sleep: "Asleep", ties: "Joints", numbers: "Newtons",
    };
    for (const [name, title] of Object.entries(names)) {
      ui.toggle(shows, {
        label: title, value: this.#shows[name],
        change: (x) => {
          this.#shows[name] = x;
          memory.set("demos/lab-shows", this.#shows);
        },
      });
    }
    this.sums = ui.readout(shows, "Awake, contacts");

    const energy = ui.section(parent, "Energy", { key: "demos/energy" });
    this.plots = [
      ui.plot(energy, { label: "Moving", unit: "J" }),
      ui.plot(energy, { label: "Turning", unit: "J", color: "#6d9fd8" }),
      ui.plot(energy, { label: "Height", unit: "J", color: "#7fb685" }),
      ui.plot(energy, { label: "All", unit: "J", color: "#e6e6e3" }),
    ];
  }

  /** A new run with the present numbers. */
  async restart() {
    this.release();
    this.selected = undefined;
    this.plots?.forEach((p) => p.clear());
    await this.run.again({ events: [this.setup()] });
    this.read();
    this.#thingPanel();
  }

  drop(kind) {
    const a = this.#add;
    const [x, y, z] = this.view.camera === "free" ? this.view.orbit.target : [0, 1, 0];
    // Above whatever is there already.
    const top = Math.max(0, ...this.things.filter((t) => !t.gone && !t.person && Math.hypot(t.at[0] - x, t.at[2] - z) < t.reach + a.size)
      .map((t) => t.at[1] + t.reach));
    this.#put(kind, [x, Math.max(top, y) + a.size + 0.5, z], [0, 0, 0]);
  }

  throwBall() {
    const { eye, ahead } = cameraOf(this.view.packet);
    this.#put(1, add(eye, scale(ahead, 0.6)), scale(ahead, this.#add.speed));
  }

  #put(kind, at, speed) {
    if (this.things.length >= 400) return this.shell.toast("The yard is full. Build again to clear it.", "bad");
    const a = this.#add;
    this.run.tell(TELL.add, pack([kind], [a.size, a.mass, a.grip, a.bounce, ...at, ...speed]));
    this.read();
    this.select(this.things.length - 1);
  }

  remove() {
    if (!this.things[this.selected] || this.things[this.selected].person) return;
    this.run.tell(TELL.remove, pack([this.selected]));
    this.select(undefined);
  }

  /** A knock of so many newton seconds. */
  shove(way, strength = this.things[this.selected].mass * 4, at = this.things[this.selected].at) {
    this.run.tell(TELL.shove, pack([this.selected], [...scale(way, strength), ...at]));
  }

  select(i) {
    this.selected = i;
    this.#thingPanel();
  }

  #thingPanel() {
    if (!this.panel) return;
    const t = this.things[this.selected];
    this.panel.replaceChildren();
    this.reads = undefined;
    if (!t) return this.panel.append(h("div.hint", {}, "Click a thing to look at it. Drag to carry it, let go to throw it, Alt-click to knock it."));
    this.reads = Object.fromEntries(["Place", "Speed", "Turning", "State", "Touching", "Pushed up"].map((n) => [n, ui.readout(this.panel, n)]));
    if (t.fixed || t.person) return;
    const edit = { mass: t.mass, grip: t.grip, bounce: t.bounce };
    const change = (name) => (x) => {
      edit[name] = x;
      this.run.tell(TELL.edit, pack([this.selected], [edit.mass, edit.grip, edit.bounce]));
    };
    ui.slider(this.panel, { label: "Mass, kg", min: 0.1, max: 500, step: 0.1, value: t.mass, change: change("mass") });
    ui.slider(this.panel, { label: "Grip", min: 0, max: 1.5, value: t.grip, change: change("grip") });
    ui.slider(this.panel, { label: "Bounce", min: 0, max: 0.95, value: t.bounce, change: change("bounce") });
    const row = ui.buttons(this.panel);
    ui.button(row, { label: "Knock up", run: () => this.shove([0, 1, 0]) });
    ui.button(row, { label: "Remove", run: () => this.remove() });
  }

  /** Asks the lab how everything is. */
  read() {
    const { view } = this;
    this.things = table(view.ask("lab_ask", 0), 21).map((r) => {
      const [half, radius, flags] = [r.f(7, 3), r.f(10), r.i(20)];
      return {
        at: r.f(0, 3), turn: r.f(3, 4), half, radius, mass: r.f(11), grip: r.f(12), bounce: r.f(13), speed: r.f(14, 3), spin: r.f(17, 3),
        reach: radius || length(half), asleep: Boolean(flags & 1), gone: Boolean(flags & 2), fixed: Boolean(flags & 8), person: Boolean(flags & 16),
      };
    });
    this.spots = table(view.ask("lab_ask", 1), 12).map((r) => ({ a: r.i(0), b: r.i(1), at: r.f(2, 3), way: r.f(5, 3), force: r.f(8), grip: r.f(9, 3) }));
    this.ties = table(view.ask("lab_ask", 2), 9).map((r) => ({ a: r.i(0), b: r.i(1), from: r.f(2, 3), to: r.f(5, 3), load: r.f(8) }));
    this.energy = table(view.ask("lab_ask", 3), 3)[0].f(0, 3);
  }

  /** With every picture. */
  update() {
    this.read();
    if (!this.plots) return;
    if (this.view.playing || this.tick !== this.run.tick) {
      this.energy.forEach((x, i) => this.plots[i].push(x));
      this.plots[3].push(this.energy.reduce((a, b) => a + b));
    }
    this.tick = this.run.tick;
    const awake = this.things.filter((t) => !t.asleep && !t.gone && !t.fixed).length;
    this.sums.set(`${awake} of ${this.things.filter((t) => !t.gone && !t.fixed).length}, ${this.spots.length}`);
    // Going back in time can take a thing away that was added later.
    if (this.selected !== undefined && (!this.things[this.selected] || this.things[this.selected].gone)) this.select(undefined);
    const t = this.things[this.selected];
    if (!t || !this.reads) return;
    const mine = this.spots.filter((s) => s.a === this.selected || s.b === this.selected);
    const up = mine.reduce((sum, s) => sum + (s.force * s.way[1] + s.grip[1]) * (s.b === this.selected ? 1 : -1), 0);
    this.reads.Place.set(t.at.map((x) => x.toFixed(2)).join("  "));
    this.reads.Speed.set(`${length(t.speed).toFixed(2)} m/s`);
    this.reads.Turning.set(`${length(t.spin).toFixed(2)} rad/s`);
    this.reads.State.set(t.fixed ? "fixed" : t.asleep ? "asleep" : "awake");
    this.reads.Touching.set(t.asleep ? "not worked out asleep" : `${mine.length} points`);
    this.reads["Pushed up"].set(t.asleep ? "–" : `${up.toFixed(0)} N`);
  }

  draw(c) {
    const { view, things } = this;
    const show = this.#shows;
    things.forEach((t, i) => {
      if (t.gone) return;
      const chosen = i === this.selected;
      if (chosen || (show.sleep && t.asleep && !t.person)) {
        const [color, width] = chosen ? ["#e0a52e", 2] : ["#6d9fd8aa", 1];
        if (t.radius) ball(c, view, t.at, t.radius, color, width);
        else box(c, view, t.at, t.turn, t.half, color, width);
      }
      if (t.fixed) return;
      if (show.middle) dotAt(c, view, t.at, "#fff", 2.5);
      if (show.speed && length(t.speed) > 0.05) arrow(c, view, t.at, scale(t.speed, 0.2), "#7fb685");
    });
    if (show.ties) {
      for (const j of this.ties) {
        // Green when slack, red when it carries much.
        const color = `hsl(${120 - Math.min(j.load / 10, 120)} 60% 62%)`;
        if (!things[j.a].gone) line(c, view, things[j.a].at, j.from, color, 2);
        line(c, view, j.to, things[j.b].at, color, 2);
        dotAt(c, view, j.to, color, 3);
        if (show.numbers) label(c, view, j.to, `${j.load.toFixed(0)} N`);
      }
    }
    for (const s of this.spots) {
      if (show.forces) {
        dotAt(c, view, s.at, "#e0705c", 2.5);
        // Forces span a wide range, so the length grows slower than the force.
        arrow(c, view, s.at, scale(s.way, Math.cbrt(s.force) * 0.06), "#e0705c");
      }
      const slip = length(s.grip);
      if (show.friction && slip > 0.5) arrow(c, view, s.at, scale(s.grip, Math.cbrt(slip) * 0.06 / slip), "#c9a0dc");
      if (show.numbers && s.force > 1) label(c, view, s.at, `${s.force.toFixed(0)} N`);
    }
    if (this.#held) {
      const t = things[this.#held.i];
      line(c, view, add(t.at, turn(t.turn, this.#held.arm)), this.#held.goal, "#e0a52e", 2);
      dotAt(c, view, this.#held.goal, "#e0a52e", 5);
    }
  }

  #pick(ray) {
    let best;
    this.things.forEach((t, i) => {
      if (t.gone) return;
      const far = hit(ray, t.at, t.turn, t.half, t.radius);
      if (far !== undefined && far < (best?.far ?? Infinity)) best = { far, i };
    });
    return best;
  }

  #down(e) {
    if (e.button || e.shiftKey) return;
    this.read();
    const ray = rayAt(this.view, e.offsetX, e.offsetY);
    const found = this.#pick(ray);
    this.select(found?.i);
    if (!found || this.things[found.i].fixed) return;
    const at = add(ray.eye, scale(ray.way, found.far));
    if (e.altKey) {
      e.preventDefault();
      return this.shove(ray.way, undefined, at);
    }
    // Nothing moves while time stands still, so the mouse turns the view then.
    if (!this.view.playing) return;
    e.preventDefault();
    this.view.canvas.setPointerCapture(e.pointerId);
    const t = this.things[found.i];
    const arm = turn([-t.turn[0], -t.turn[1], -t.turn[2], t.turn[3]], sub(at, t.at));
    const { ahead } = cameraOf(this.view.packet);
    this.#held = { i: found.i, arm, goal: at, far: dot(sub(at, ray.eye), ahead), x: e.offsetX, y: e.offsetY };
    this.#sent = at;
    this.run.tell(TELL.grab, pack([found.i], [...arm, ...at]));
  }

  #move(e) {
    if (this.#held) this.#aim(e.offsetX, e.offsetY);
  }

  /** The hand moves in a plane that faces the camera. */
  #aim(x, y) {
    const ray = rayAt(this.view, x, y);
    const { ahead } = cameraOf(this.view.packet);
    const goal = add(ray.eye, scale(ray.way, this.#held.far / dot(ray.way, ahead)));
    goal[1] = Math.max(goal[1], 0.02);
    Object.assign(this.#held, { goal, x, y });
  }

  /** At most one message per tick. */
  prepare() {
    if (!this.#held || this.#held.goal === this.#sent) return;
    this.#sent = this.#held.goal;
    this.run.tell(TELL.hand, pack([], this.#sent));
  }

  release() {
    if (!this.#held) return;
    this.prepare();
    this.#held = undefined;
    this.run.tell(TELL.release, new Uint8Array());
  }
}
