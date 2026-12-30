// Reads engine/assets/people.motion, laid out as in engine/people/motion.blood: the skeleton, and a list of what was recorded.

export const RATE = 30;
const JOINT = 44;
const FEATURES = 27;

const side = (name) => ["shoulder", "upper arm", "forearm", "hand", "index 1", "index 2", "index 3", "middle 1", "middle 2", "middle 3",
  "little 1", "little 2", "little 3", "ring 1", "ring 2", "ring 3", "thumb 1", "thumb 2", "thumb 3"].map((b) => `${name} ${b}`);
const leg = (name) => ["thigh", "shin", "foot", "toe"].map((b) => `${name} ${b}`);
export const BONES = ["hips", "lower back", "back", "chest", "neck", "head", ...side("left"), ...side("right"), ...leg("left"), ...leg("right")];
/** The bone on the other side. */
export const TWIN = BONES.map((name) => BONES.indexOf(name.startsWith("left") ? name.replace("left", "right") : name.replace("right", "left")));
export const isFinger = (i) => /\d$/.test(BONES[i]);
/** Limbs by their first bone; the end is two bones further. */
export const LIMBS = [[7, "Left hand"], [26, "Right hand"], [44, "Left foot"], [48, "Right foot"]];

// The takes, in the order of tools/assets/bake_people.ts.
const MOVES = [
  ["Step up from a run", "platform_009"], ["Leap up 1", "beyond_platform_003"], ["Leap up 2", "platform_022"], ["Leap up 3", "platform_025"],
  ["Step up at a walk", "climbing_up_down_terrain_005_opt"], ["Hip high, from standing", "mid_blocks_001_dm"], ["Waist high, from a run", "mid_blocks_004_dm"],
  ["Waist high, mirrored", "mid_blocks_004_dm, mirrored"], ["Speed vault", "beyond_speed_vault_001"], ["Speed vault, mirrored", "beyond_speed_vault_001, mirrored"],
  ["Chest high, from a run", "mid_blocks_001_dm"], ["Chest high, from standing", "climbing_up_down_terrain_005_opt"], ["Overhead, long run-up", "climbing_up_down_terrain_001_opt"],
  ["Overhead, short run-up", "climbing_up_down_terrain_002_opt"], ["Overhead, from standing", "climbing_up_down_terrain_003_opt"],
];
const LEAPS = [
  ["Running jump 1", "strides_001_dm"], ["Running jump 2", "strides_001_dm"], ["Running jump 3", "run_jump_gap_002_dm"], ["Running jump 4", "run_jump_gap_001_dm"],
  ["Jump on the spot", "F2"], ["Run off an edge", "platform_008"], ["Run off an edge, mirrored", "platform_008, mirrored"], ["Step off an edge", "I4"],
  ["Hard landing", "F4"], ["Up from the front 1", "H2"], ["Up from the front 2", "H1"], ["Up from the back 1", "H6"], ["Up from the back 2", "H7"],
];

export class Recordings {
  constructor(buffer) {
    const v = new DataView(buffer);
    const u = (at) => v.getUint32(at, true);
    const floats = (at, n) => Array.from({ length: n }, (_, i) => v.getFloat32(at + i * 4, true));
    if (u(0) !== 0x33544f4d || u(4) !== BONES.length) throw new Error("people.motion has another layout than this page knows.");
    const [moved, , moves, leaps, stretches, roam] = [2, 3, 4, 5, 6, 7].map((i) => u(i * 4));
    let at = 32;
    this.joints = BONES.map((name, i) => {
      const from = at + i * JOINT;
      return { name, parent: i ? v.getInt32(from, true) : -1, undo: floats(from + 16, 4) };
    });
    at += BONES.length * (JOINT + 16) + moved * 4;
    this.view = v;
    this.size = 32 + moved * 8;
    this.frames = at + moves * 32 + leaps * 20 + stretches * 8 + (roam + 2) * FEATURES * 4;

    this.all = [];
    for (let i = 0; i < moves; i++, at += 32) {
      const [first, count, off, hold, up, free] = [0, 4, 8, 12, 16, 20].map((o) => u(at + o));
      const [label, take] = MOVES[i] ?? [`Move ${i + 1}`, ""];
      const over = (u(at + 28) & 2) !== 0;
      const height = v.getFloat32(at + 24, true);
      this.all.push({
        id: `move${i}`, list: 1, label, about: `${height.toFixed(2)} m, ${take}`, heading: over ? "Over things" : "Onto things", first, count, height, over, off,
        marks: [[off, "push-off"], [hold, "grip"], [up, over ? "landing" : "both feet up"], [free, "may walk on"]],
      });
    }
    for (let i = 0; i < leaps; i++, at += 20) {
      const [first, count, off, land, kind] = [0, 4, 8, 12, 16].map((o) => u(at + o));
      const [label, take] = LEAPS[i] ?? [`Leap ${i + 1}`, ""];
      const rising = kind >= 5;
      this.all.push({
        id: `leap${i}`, list: 2, label, about: take, heading: rising ? "Getting up" : "Jumps and falls", first, count, off, land, kind,
        marks: rising ? [[land, "may walk on"]] : [[off, "push-off"], [land, "landing"]],
      });
    }
    const roaming = [];
    for (let i = 0; i < stretches; i++, at += 8) {
      const [first, count] = [u(at), u(at + 4)];
      let far = 0;
      for (let f = 0; f < count; f++) far += Math.hypot(...floats(this.#frame(first + f) + 12, 3));
      const speed = far / count * RATE;
      const kind = speed < 0.4 ? 0 : speed < 2 ? 1 : speed < 4.6 ? 2 : 3;
      roaming.push({
        id: `roam${i}`, list: 0, label: `${["Standing", "Walk", "Run", "Sprint"][kind]} ${i + 1}`, about: `${speed.toFixed(1)} m/s on average`,
        heading: ["Standing", "Walking", "Running", "Sprinting"][kind], order: kind, first, count, marks: [],
      });
    }
    this.all.push(...roaming.sort((a, b) => a.order - b.order || a.first - b.first));
    const groups = [...new Set(this.all.map((r) => r.heading))];
    this.all.sort((a, b) => groups.indexOf(a.heading) - groups.indexOf(b.heading));
    for (const r of this.all) r.note = `${(r.count / RATE).toFixed(1)} s`;
  }

  #frame(i) { return this.frames + i * this.size; }

  /** Bit 0 and 1: left and right foot on the ground. Bit 2 and 3: the hands hold on. */
  touch(frame) { return this.view.getUint32(this.#frame(frame) + 28, true); }

  /** The recording that a frame of the file belongs to. */
  at(frame) { return this.all.find((r) => frame >= r.first && frame < r.first + r.count); }
}

// Turns. Joints are told in the pose they were measured in: standing with the arms out, x to the left, y up, z ahead.
export const times = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz,
];
export const back = ([x, y, z, w]) => [-x, -y, -z, w];

/** How far a joint is bent from the measured pose, from turns in the world. */
export function bendOf(joints, turns, j) {
  const own = times(turns[j], joints[j].undo);
  const up = joints[j].parent;
  return up < 0 ? own : times(back(times(turns[up], joints[up].undo)), own);
}
/** The same from and to the turn relative to the bone above, which is how poses are kept. */
export function bendFromLocal(joints, local, j) {
  const up = joints[j].parent;
  const own = times(local, joints[j].undo);
  return up < 0 ? own : times(back(joints[up].undo), own);
}
export function localFromBend(joints, bend, j) {
  const up = joints[j].parent;
  const own = times(bend, back(joints[j].undo));
  return up < 0 ? own : times(joints[up].undo, own);
}

/** Degrees about x (forwards), y (twist) and z (sideways), done in the order z, x, y. */
export function angles([x, y, z, w]) {
  const deg = 180 / Math.PI;
  const s = Math.min(Math.max(2 * (w * x - y * z), -1), 1);
  if (Math.abs(s) > 0.9999) return [Math.asin(s) * deg, Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z)) * deg, 0];
  return [Math.asin(s) * deg, Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) * deg, Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) * deg];
}
export function fromAngles([x, y, z]) {
  const about = (i, deg) => {
    const q = [0, 0, 0, Math.cos(deg * Math.PI / 360)];
    q[i] = Math.sin(deg * Math.PI / 360);
    return q;
  };
  return times(about(1, y), times(about(0, x), about(2, z)));
}
