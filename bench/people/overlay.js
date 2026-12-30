// Draws what cannot be seen on a body: its skeleton, where it wants to go, and what it is busy with. On top of the picture.
import { add, scale } from "/bench/shell/math.js";
import { BUSY, DOING } from "./lab.js";
import { BONES, isFinger } from "./motion.js";

export const OVERLAYS = [
  ["labels", "Names and states", true], ["goals", "Goal and wish", true], ["paths", "Patrols and trails", true], ["skeleton", "Skeleton", false],
  ["names", "Bone names", false], ["velocity", "Speed arrow", false], ["look", "Look direction", false], ["feet", "Planted feet", false], ["reach", "What is in reach", false],
];

const [YELLOW, BLUE, GREEN, RED, WHITE] = ["#e0a52e", "#6d9fd8", "#7fb685", "#e0705c", "#f2f2f0"];

export class Pen {
  constructor(c, project) {
    this.c = c;
    this.project = project;
    c.font = "11px ui-monospace, monospace";
    c.lineCap = "round";
  }

  line(points, color, width = 1.5, dash = []) {
    const { c } = this;
    c.beginPath();
    let pen = false;
    for (const p of points) {
      const s = this.project(p);
      if (s) pen ? c.lineTo(...s) : c.moveTo(...s);
      pen = Boolean(s);
    }
    c.setLineDash(dash);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
    c.setLineDash([]);
  }

  /** On the floor, around a point. */
  ring(at, radius, color, width, dash) {
    this.line(Array.from({ length: 41 }, (_, i) => add(at, [Math.sin(i / 20 * Math.PI) * radius, 0.01, Math.cos(i / 20 * Math.PI) * radius])), color, width, dash);
  }

  arrow(from, way, color) {
    const size = Math.hypot(...way);
    if (size < 0.05) return;
    const to = add(from, way);
    const ahead = scale(way, 1 / size);
    const side = [ahead[2], 0, -ahead[0]];
    const tip = (s) => add(add(to, scale(ahead, -0.12)), scale(side, s * 0.07));
    this.line([from, to], color, 2);
    this.line([tip(1), to, tip(-1)], color, 2);
  }

  dot(p, radius, color, edge) {
    const s = this.project(p);
    if (!s) return;
    this.c.beginPath();
    this.c.arc(...s, radius, 0, 7);
    this.c.fillStyle = color;
    this.c.fill();
    if (edge) {
      this.c.strokeStyle = edge;
      this.c.lineWidth = 1.5;
      this.c.stroke();
    }
  }

  words(p, lines, color = WHITE, { up = 0, box = true, align = "center" } = {}) {
    const s = this.project(p);
    if (!s) return;
    const { c } = this;
    const wide = Math.max(...lines.map((l) => c.measureText(l).width));
    const [x, y] = [s[0], s[1] - up - lines.length * 14];
    const left = align === "center" ? x - wide / 2 : x;
    if (box) {
      c.fillStyle = "#17181ccc";
      c.beginPath();
      c.roundRect(left - 6, y - 3, wide + 12, lines.length * 14 + 5, 4);
      c.fill();
    }
    c.textBaseline = "top";
    lines.forEach((l, i) => {
      c.fillStyle = i ? "#b4b4b8" : color;
      c.fillText(l, left, y + i * 14);
    });
  }

  skeleton(joints, body, { names = false, chosen } = {}) {
    for (let j = 1; j < BONES.length; j++) {
      this.line([body.places[joints[j].parent], body.places[j]], isFinger(j) ? "#e0a52e88" : YELLOW, isFinger(j) ? 1 : 2);
    }
    body.places.forEach((p, j) => !isFinger(j) && this.dot(p, j === chosen ? 5 : 2.5, j === chosen ? YELLOW : WHITE));
    if (chosen !== undefined && isFinger(chosen)) this.dot(body.places[chosen], 4, YELLOW);
    if (names) body.places.forEach((p, j) => (!isFinger(j) || j === chosen) && this.words(p, [BONES[j]], WHITE, { box: false, align: "left", up: -6 }));
  }
}

/** Everyone in the world. `on` holds the switches of OVERLAYS; `bones(k)` asks the lab. */
export function drawPeople(pen, { setup, states, chosen, on, everyone, joints, bones, trails, playing }) {
  states.forEach((s, k) => {
    const p = setup.people[k];
    if (!p) return;
    const close = everyone || k === chosen;
    if (k === chosen && !playing) pen.ring(s.at, 0.42, YELLOW, 2);
    if (on.paths) {
      const { points, rule } = p.plan;
      if (rule === 3 && points.length) {
        pen.line([...points, points[0]].map(([x, z]) => [x, 0.015, z]), "#6d9fd8aa", 1.5, [6, 5]);
        points.forEach(([x, z], i) => {
          pen.dot([x, 0.015, z], 4, BLUE);
          if (k === chosen) pen.words([x, 0.015, z], [`${i + 1}`], BLUE, { up: 6, box: false });
        });
      }
      if (close && trails[k]) pen.line(trails[k], "#f2f2f055", 1.5);
    }
    if (on.goals && !(playing && k === setup.player)) {
      if (s.goal) {
        pen.line([add(s.at, [0, 0.02, 0]), add(s.goal, [0, 0.02, 0])], "#7fb68599", 1.5, [3, 5]);
        pen.ring(s.goal, 0.16, GREEN, 2);
      }
      if (close) pen.arrow(add(s.at, [0, 0.04, 0]), s.go, GREEN);
    }
    if (close) {
      if (on.velocity) pen.arrow(add(s.at, [0, 1, 0]), scale(s.velocity, 0.35), BLUE);
      if (on.look) {
        const eyes = add(s.at, [0, 1.62 - s.crouch * 0.45, 0]);
        pen.arrow(eyes, [Math.sin(s.look) * 0.9, 0, Math.cos(s.look) * 0.9], "#c79be0");
      }
      if (on.feet) s.feet.forEach((f, i) => f.down && (pen.ring(f.at, 0.09, i ? RED : GREEN, 2.5), pen.dot(f.at, 2, i ? RED : GREEN)));
      if (on.reach) drawReach(pen, s);
      if (on.skeleton || on.names) {
        const body = bones(k);
        if (body && joints) pen.skeleton(joints, body, { names: on.names });
      }
    }
    if (on.labels && !(playing && k === setup.player)) {
      const busy = BUSY[s.busy];
      const lines = [p.name, busy ? `${DOING[s.doing].toLowerCase()}, ${busy}` : DOING[s.doing].toLowerCase()];
      const down = s.doing === 9 || s.doing === 10;
      pen.words(add(s.at, [0, down ? 0.7 : 1.92 - s.crouch * 0.5, 0]), lines, k === setup.player ? YELLOW : WHITE, { up: 2 });
    }
  });
}

function drawReach(pen, s) {
  // The engine looks for edges this far ahead; see Walker.edge_ahead.
  const far = 0.85 + s.speed * 0.6;
  const ahead = [Math.sin(s.yaw) * far, 0, Math.cos(s.yaw) * far];
  pen.line([add(s.at, [0, 0.03, 0]), add(add(s.at, ahead), [0, 0.03, 0])], "#ffffff66", 1.5, [2, 4]);
  if (s.edge) {
    const { height, at } = s.edge;
    const side = [Math.cos(s.yaw) * 0.35, 0, -Math.sin(s.yaw) * 0.35];
    const [words, color] = height <= 0.42 ? ["walks over", GREEN] : height <= 2.3 ? ["can climb", YELLOW] : ["too high", RED];
    pen.line([add(at, side), add(at, scale(side, -1))], color, 3);
    pen.words(at, [`${height.toFixed(2)} m, ${words}`], color, { up: 6 });
  }
  if (s.takes) {
    pen.dot(add(s.takes, [0, 0.08, 0]), 5, YELLOW, "#17181c");
    pen.words(add(s.takes, [0, 0.1, 0]), ["can take"], YELLOW, { up: 8 });
  }
}
