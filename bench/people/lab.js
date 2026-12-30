// Talks to bench/people/lab: names for the kinds of message and for the numbers that come back. demo.blood has the same list.

const TELL = {
  all: 101, plan: 102, add: 103, remove: 104, move: 105, player: 106, camera: 107, drive: 108, act: 109,
  show: 112, recording: 113, pose: 114, reach: 115, copyPose: 116, paint: 118, frame: 119,
};
export const SHOW = { people: 0, movements: 1, pose: 2 };
export const ACT = { jump: 1, climb: 2, crouch: 3, take: 4, toss: 5, drop: 6, shove: 7, knock: 8, sit: 9, stand: 10 };

export const DOING = [
  "Standing", "Walking", "Running", "Sprinting", "Crouching", "Jumping", "Falling", "Climbing", "Landing", "Fallen", "Getting up", "Sitting",
];
/** What the rule is busy with, in the order of `State` in minds.blood. */
export const BUSY = ["", "waiting", "going", "looking", "following", "backing off", "fleeing", "going round", "watching", "asked to climb"];

const STATE = 42;
const hex = (color) => parseInt(color.slice(1), 16);
const record = (p) => [
  ...p.at, p.yaw, hex(p.body), hex(p.joints), p.plan.rule, p.plan.target, p.plan.near, p.plan.far, p.plan.pace, p.plan.reaction,
  p.plan.seed, p.plan.climbs ? 1 : 0, p.plan.points.length, ...p.plan.points.flat(),
];

export class Lab {
  /** Set once the viewport runs. Until then, whatever is told is dropped: `sync` sends everything again. */
  view;

  get ready() {
    return this.view?.demo && this.view.name === "people_lab" && !this.view.broken;
  }

  #tell(kind, numbers) {
    if (this.ready) this.view.tell(kind, new Uint8Array(new Float32Array(numbers).buffer));
  }

  #ask(what) {
    const bytes = this.ready ? this.view.ask("lab_ask", what) : undefined;
    return bytes ? new Float32Array(bytes.buffer) : new Float32Array();
  }

  all(setup) { this.#tell(TELL.all, [setup.scene, setup.player, setup.people.length, ...setup.people.flatMap(record)]); }
  plan(k, p) { this.#tell(TELL.plan, [k, ...record(p)]); }
  add(p) { this.#tell(TELL.add, record(p)); }
  remove(k) { this.#tell(TELL.remove, [k]); }
  /** Puts someone on top of whatever is there. */
  move(k, x, z, yaw) { this.#tell(TELL.move, [k, x, 100, z, yaw]); }
  player(k) { this.#tell(TELL.player, [k]); }
  camera(eye, target, fov) { this.#tell(TELL.camera, [...eye, ...target, fov]); }
  drive(on) { this.#tell(TELL.drive, [on ? 1 : 0]); }
  act(k, what, a = 0, b = 0) { this.#tell(TELL.act, [k, what, a, b]); }
  show(mode) { this.#tell(TELL.show, [SHOW[mode]]); }
  recording(r, flight) {
    this.#tell(TELL.recording, [r.list, r.first, r.count, r.height ?? 0, r.over ? 1 : 0, r.off ?? 0, r.land ?? 0, r.kind ?? 0, flight ? 1 : 0]);
  }
  frame(frame, ghosts) { this.#tell(TELL.frame, [frame, ghosts]); }
  pose(pose) { this.#tell(TELL.pose, [...pose.hips, ...pose.turns.flat()]); }
  reach(bone, goal) { this.#tell(TELL.reach, [bone, ...goal]); }
  copyPose(k) { this.#tell(TELL.copyPose, [k]); }
  paint(body, joints) { this.#tell(TELL.paint, [hex(body), hex(joints)]); }

  /** Everyone, as they are now. */
  states() {
    const f = this.#ask(1);
    return Array.from({ length: f[0] ?? 0 }, (_, k) => {
      const n = (i) => f[1 + k * STATE + i];
      const at = (i) => [n(i), n(i + 1), n(i + 2)];
      return {
        at: at(0), yaw: n(3), velocity: at(4), speed: Math.hypot(n(4), n(6)), doing: n(7), landed: n(8), impact: n(9), carries: n(10),
        busy: n(11), goal: n(15) ? at(12) : undefined, go: at(16), look: n(19), list: n(20), frame: n(21), crouch: n(22),
        edge: n(23) >= 0 ? { height: n(23), at: at(24) } : undefined, takes: n(27) ? at(39) : undefined,
        rise: n(28), air: n(29), feet: [{ down: n(30) > 0, at: at(32) }, { down: n(31) > 0, at: at(35) }], shaken: n(38),
      };
    });
  }

  /** { places, turns } of every bone of a person, or of the one in the studio. Undefined when there is no body yet. */
  bones(k) { return this.#body(this.#ask(100 + k)); }
  studioBones() { return this.#body(this.#ask(90)); }

  #body(f) {
    if (f.length < 7) return undefined;
    const body = { places: [], turns: [] };
    for (let i = 0; i < f.length; i += 7) {
      body.places.push([...f.subarray(i, i + 3)]);
      body.turns.push([...f.subarray(i + 3, i + 7)]);
    }
    return body;
  }

  readPose() {
    const f = this.#ask(91);
    if (f.length < 7) return undefined;
    return { hips: [...f.subarray(0, 3)], turns: Array.from({ length: (f.length - 3) / 4 }, (_, i) => [...f.subarray(3 + i * 4, 7 + i * 4)]) };
  }

  /** How well the recording that plays fits, against the best one. Undefined while something else moves the body. */
  fit(k) {
    const f = this.#ask(1000 + k);
    return f.length < 3 ? undefined : { cost: f[0], best: f[1], least: f[2] };
  }
}
