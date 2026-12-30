// Turns recordings of real people and the free Quaternius mannequin into the two files the engine loads. Run it again only
// to add a movement:
//   deno run -A --no-config --no-lock tools/assets/bake_people.ts MANNEQUIN.glb HOLD_FOLDER PARC_FOLDER
// engine/assets/README.md says where they all come from.
import { dirname, join } from "node:path/posix";
import { back, type Clip, Glb, type Quat, times, turned, unit, type Vec3 } from "./gltf.ts";
import { about, arc, blend, dot, fit, FPS, length, type Placed, places, readHold, readParc, scale, sub } from "./mocap.ts";

/** Walking and running that the engine searches for the moment that fits best. */
const ROAMING = [
  ..."Walk_Random_Take_002 Walk_Random_Take_004 Walk_Random_Take_005 S1_fast_walk_0 u4_mixed_smooth_000".split(" "),
  ..."u4_mixed_sharp_000 u4_mixed_sharp_001 u4_sprint_000 s5_jog_000 s0_jog_000 s0_jog_002 s1_jog_004 s1_jog_006".split(" "),
  ..."s0_sprint_000 s0_sprint_001 s0_sprint_002 s0_sprint_003 sprint_full_room_002 sprint_full_room_003".split(" "),
  ...[0, 2, 6, 9, 11, 12, 15, 16, 19, 25, 27].map((i) => `dm_beyond_running_${String(i).padStart(3, "0")}`),
];

/**
 * Getting onto things. `cuts` are the frames to use, in order; a gap between two cuts leaves out a pause. The other
 * numbers are frames of the take: the last moment on the ground, the first moment hands or a foot hold the top, both
 * feet up, and the earliest moment the player may walk on. `floor` and `top` are heights in the take, `edge` how far
 * along its path the edge is from the hips at `off`.
 */
interface Move {
  take: string; cuts: [number, number][]; off: number; hold: number; up: number; free: number;
  floor: number; top: number; edge: number; hands: boolean;
  /** Over something thin and down on the other side; `up` is then the landing. */
  over?: boolean;
  /** Left and right swapped, for the other foot. */
  flip?: boolean;
}
const MOVES: Move[] = [
  // Running steps and leaps onto something as high as a knee.
  { take: "platform_009", cuts: [[34, 66]], off: 49, hold: 55, up: 58, free: 59, floor: 0, top: 0.6, edge: 0.65, hands: false },
  { take: "beyond_platform_003", cuts: [[20, 66]], off: 45, hold: 52, up: 56, free: 57, floor: 0, top: 0.6, edge: 0.6, hands: false },
  { take: "platform_022", cuts: [[4, 40]], off: 17, hold: 25, up: 30, free: 30, floor: 0, top: 0.6, edge: 0.5, hands: false },
  { take: "platform_025", cuts: [[8, 48]], off: 24, hold: 31, up: 36, free: 36, floor: 0, top: 0.6, edge: 0.55, hands: false },
  { take: "climbing_up_down_terrain_005_opt", cuts: [[16, 62]], off: 34, hold: 38, up: 51, free: 49, floor: 0, top: 0.61, edge: 0.55, hands: false },
  // Hip high, from standing.
  { take: "mid_blocks_001_dm", cuts: [[264, 306]], off: 274, hold: 272, up: 292, free: 296, floor: 0.58, top: 1.31, edge: 0.42, hands: true },
  // Waist high, from a run: one foot on the wall, then straight up.
  { take: "mid_blocks_004_dm", cuts: [[4, 56]], off: 13, hold: 19, up: 45, free: 42, floor: 0, top: 1.1, edge: 0.87, hands: true },
  { take: "mid_blocks_004_dm", cuts: [[4, 56]], off: 13, hold: 19, up: 45, free: 42, floor: 0, top: 1.1, edge: 0.87, hands: true, flip: true },
  // One hand on it and over.
  { take: "beyond_speed_vault_001", cuts: [[16, 70]], off: 34, hold: 40, up: 53, free: 58, floor: 0, top: 0.91, edge: 1.1, hands: true, over: true },
  { take: "beyond_speed_vault_001", cuts: [[16, 70]], off: 34, hold: 40, up: 53, free: 58, floor: 0, top: 0.91, edge: 1.1, hands: true, over: true, flip: true },
  // Chest high: running, then from standing.
  { take: "mid_blocks_001_dm", cuts: [[20, 60], [66, 100]], off: 43, hold: 47, up: 86, free: 92, floor: 0, top: 1.41, edge: 0.67, hands: true },
  { take: "climbing_up_down_terrain_005_opt", cuts: [[58, 84], [87, 114]], off: 70, hold: 66, up: 104, free: 108, floor: 0.61, top: 2.01, edge: 0.52, hands: true },
  // Above the head: two running, one from standing.
  { take: "climbing_up_down_terrain_001_opt", cuts: [[30, 116]], off: 54, hold: 61, up: 102, free: 107, floor: 0, top: 2.01, edge: 1.18, hands: true },
  { take: "climbing_up_down_terrain_002_opt", cuts: [[45, 118]], off: 67, hold: 72, up: 104, free: 110, floor: 0, top: 2.01, edge: 0.96, hands: true },
  { take: "climbing_up_down_terrain_003_opt", cuts: [[12, 40], [56, 68], [102, 140]], off: 29, hold: 33, up: 124, free: 130, floor: 0, top: 2.01, edge: 0.84, hands: true },
];
/**
 * Time in the air. `off` is the last moment on the ground, `land` the first one back on it, `drop` how much lower that
 * is. `calm` is for those that stay in one place: the share kept of how far the recorded person travelled.
 */
interface Leap {
  take: string; kind: number; from: number; off: number; land: number; to: number; drop?: number; calm?: number; flip?: boolean;
}
/** Real people getting up from the floor. `free` is when they may walk away. */
const RISES = [
  { take: "H2", from: 88, to: 140, free: 130, back: false },
  { take: "H1", from: 92, to: 162, free: 150, back: false },
  { take: "H6", from: 108, to: 166, free: 152, back: true },
  { take: "H7", from: 124, to: 186, free: 172, back: true },
];
/** The kinds, numbered as in engine/people/motion.blood. */
const [RUN, STAND, RUN_OFF, STEP_OFF, HARD] = [0, 1, 2, 3, 4];
const LEAPS: Leap[] = [
  { take: "strides_001_dm", kind: RUN, from: 46, off: 60, land: 74, to: 88 },
  { take: "strides_001_dm", kind: RUN, from: 72, off: 80, land: 91, to: 100 },
  { take: "run_jump_gap_002_dm", kind: RUN, from: 46, off: 59, land: 73, to: 86 },
  { take: "run_jump_gap_001_dm", kind: RUN, from: 46, off: 60, land: 74, to: 88 },
  { take: "F2", kind: STAND, from: 50, off: 62, land: 74, to: 95, calm: 0.35 },
  { take: "platform_008", kind: RUN_OFF, from: 34, off: 38, land: 45, to: 58, drop: 0.62 },
  { take: "platform_008", kind: RUN_OFF, from: 34, off: 38, land: 45, to: 58, drop: 0.62, flip: true },
  { take: "I4", kind: STEP_OFF, from: 150, off: 157, land: 166, to: 190, drop: 0.51, calm: 0.5 },
  { take: "F4", kind: HARD, from: 56, off: 62, land: 75, to: 98, calm: 0.4 },
];

const [mannequin, hold, parc] = Deno.args;
if (!parc) throw new Error("give one .glb file and two folders");
const first = new Glb(Deno.readFileSync(mannequin));
const { nodes } = first.json;
const assets = join(dirname(dirname(dirname(new URL(import.meta.url).pathname))), "engine/assets");

// The root bone only turns the model upright and carries travel, so it is folded into the hips and dropped.
const skin = first.json.skins[0].joints;
const joints = skin.slice(1);
const parents = joints.map((n) => joints.indexOf(first.parent(n)));
parents.forEach((p, i) => {
  if (p >= i || (p < 0 && i > 0)) throw new Error("parents must come first");
});

const bone = (name: string) => joints.findIndex((n) => nodes[n].name === name);
const TOES = [bone("DEF-toe.L"), bone("DEF-toe.R")];
const HANDS = [bone("DEF-hand.L"), bone("DEF-hand.R")];
/** Bones that recordings move. Fingers keep one relaxed shape. */
const MOVED = joints.map((_, i) => i).filter((i) => !/f_|thumb|palm/.test(nodes[joints[i]].name));

class Writer {
  bytes: number[] = [];
  u32(x: number) { this.#put(4, (v) => v.setUint32(0, x, true)); }
  i32(x: number) { this.#put(4, (v) => v.setInt32(0, x, true)); }
  f32(...xs: number[]) { for (const x of xs) this.#put(4, (v) => v.setFloat32(0, x, true)); }
  i16(x: number) {
    if (Math.abs(x) > 32767) throw new Error(`${x} does not fit`);
    this.#put(2, (v) => v.setInt16(0, Math.round(x), true));
  }
  #put(size: number, write: (v: DataView) => void) {
    const v = new DataView(new ArrayBuffer(size));
    write(v);
    for (const b of new Uint8Array(v.buffer)) this.bytes.push(b);
  }
}

const rest = first.world((n) => first.rest(n));
const bones = joints.map((n, i) => ({
  name: nodes[n].name.replace("DEF-", ""),
  up: parents[i],
  local: i === 0 ? rest(n) : first.rest(n),
  rest: rest(n),
}));

/** One moment. The root is a point on the floor under the hips with a heading; everything else is relative to it. */
interface Frame {
  hips: Vec3;
  /** Roaming: the step to the next frame, ahead being +z. Moves: the place relative to the edge, z towards the wall. */
  root: Vec3;
  turn: number;
  /** Bit 0 and 1: left and right foot down. Bit 2 and 3: hands holding. */
  touch: number;
  turns: Quat[];
}

const UP: Vec3 = [0, 1, 0];
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const heading = (p: Placed) => {
  const left = turned(times(p.turns[0], back(bones[0].rest.turn)), [1, 0, 0]);
  return Math.atan2(-left[2], left[0]);
};
/** Averages over neighbours, so that the root glides instead of swaying with every step. */
function smooth(xs: number[], width: number): number[] {
  return xs.map((_, i) => {
    let [sum, all] = [0, 0];
    const reach = Math.ceil(3 * width);
    for (let k = -reach; k <= reach; k++) {
      const w = Math.exp(-(k * k) / (2 * width * width));
      // Past the ends, carry on in a straight line.
      const j = i + k;
      const x = j < 0 ? 2 * xs[0] - xs[Math.min(-j, xs.length - 1)]
        : j >= xs.length ? 2 * xs.at(-1)! - xs[Math.max(2 * xs.length - 2 - j, 0)] : xs[j];
      sum += w * x;
      all += w;
    }
    return sum / all;
  });
}
interface Root { at: Vec3; turn: number }
function rootsOf(ps: Placed[], width: number): Root[] {
  const xs = smooth(ps.map((p) => p.hips[0]), width);
  const zs = smooth(ps.map((p) => p.hips[2]), width);
  let last = 0;
  const turns = smooth(ps.map((p, i) => last = i === 0 ? heading(p) : last + wrap(heading(p) - last)), width * 1.5);
  return ps.map((_, i) => ({ at: [xs[i], 0, zs[i]], turn: turns[i] }));
}
/** The world pose, as turns relative to the bone above and to the root. */
function local(p: Placed, root: Root): { hips: Vec3; turns: Quat[] } {
  const undo = about(UP, -root.turn);
  return {
    hips: turned(undo, sub(p.hips, root.at)),
    turns: p.turns.map((q, i) => i === 0 ? times(undo, q) : times(back(p.turns[parents[i]]), q)),
  };
}
const read = (name: string) => {
  try {
    return readParc(name, Deno.readFileSync(join(parc, `${name}.pkl`)));
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
    return readHold(name, Deno.readTextFileSync(join(hold, `${name}.bvh`)));
  }
};
const placed = (name: string, flip = false) => {
  const all = fit(read(name), bones);
  return flip ? all.map(mirrored) : all;
};
/** The same moment seen in a mirror. */
function mirrored(p: Placed): Placed {
  const across = ([x, y, z, w]: Quat): Quat => [x, -y, -z, w];
  return {
    hips: [-p.hips[0], p.hips[1], p.hips[2]],
    turns: p.turns.map((_, i) => {
      const other = twin(i);
      return times(across(times(p.turns[other], back(bones[other].rest.turn))), bones[i].rest.turn);
    }),
  };
}
function twin(i: number): number {
  const name = bones[i].name;
  const other = name.endsWith(".L") ? name.slice(0, -1) + "R" : name.endsWith(".R") ? name.slice(0, -1) + "L" : name;
  return bones.findIndex((b) => b.name === other);
}
const speedAt = (at: Vec3[][], i: number, b: number) => {
  const [a, c] = [Math.max(0, i - 1), Math.min(at.length - 1, i + 1)];
  return length(sub(at[c][b], at[a][b])) * FPS / (c - a);
};

// Moves. Everything is told relative to the edge: z is the way in, 0 at the edge.
const moves = MOVES.map((m) => {
  const all = placed(m.take, m.flip);
  const roots = rootsOf(all, 2);
  const at = all.map((p) => places(p, bones));
  // A climber faces the wall while holding it, a runner crosses the edge the way they run.
  const [a, b] = m.hands && !m.over ? [m.off - 6, m.hold + 2] : [m.off - 6, m.up + 4];
  const way = m.hands && !m.over ? roots[m.hold + 4].turn : Math.atan2(roots[b].at[0] - roots[a].at[0], roots[b].at[2] - roots[a].at[2]);
  const undo = about(UP, -way);
  const start = turned(undo, roots[m.off].at);
  const kept: { f: Frame; source: number }[] = [];
  m.cuts.forEach(([from, to], part) => {
    const added = Array.from({ length: to - from }, (_, k) => {
      const i = from + k;
      const l = local(all[i], roots[i]);
      const there = turned(undo, roots[i].at);
      const toe = TOES.map((t) => at[i][t][1]);
      const still = (b: number, most: number) => speedAt(at, i, b) < most;
      const level = (y: number) => Math.min(Math.abs(y - m.floor - 0.015), Math.abs(y - m.top - 0.015)) < 0.05;
      const holding = (k: number) => m.hands && i >= m.hold && i < m.up && still(HANDS[k], m.over ? 2.6 : 0.6) && Math.abs(at[i][HANDS[k]][1] - m.top - 0.11) < 0.13;
      const f: Frame = {
        hips: [l.hips[0], l.hips[1] - m.floor, l.hips[2]],
        root: [there[0] - start[0], 0, there[2] - start[2] - m.edge],
        turn: wrap(roots[i].turn - way),
        touch: TOES.reduce((bits, t, k) => bits | (still(t, 0.5) && level(toe[k]) ? 1 << k : 0), 0)
          | [0, 1].reduce((bits, k) => bits | (holding(k) ? 4 << k : 0), 0),
        turns: l.turns,
      };
      return { f, source: i };
    });
    if (part > 0) {
      // Join the two sides of a cut: start where the last part ended, then let the difference fade.
      const end = kept.at(-1)!.f;
      const [first] = added;
      const off = {
        turns: end.turns.map((q, j) => times(q, back(first.f.turns[j]))),
        hips: sub(end.hips, first.f.hips),
        root: sub(end.root, first.f.root),
        turn: wrap(end.turn - first.f.turn),
      };
      // The place keeps its shift: hands must not slide while they hold.
      added.forEach(({ f }, k) => {
        const u = Math.min(1, k / 10);
        const left = 1 - u * u * (3 - 2 * u);
        f.turns = f.turns.map((q, j) => times(blend([0, 0, 0, 1], off.turns[j], left), q));
        f.hips = sub(f.hips, scale(off.hips, -left));
        f.root = sub(f.root, scale(off.root, -left));
        f.turn = wrap(f.turn + off.turn * left);
      });
    }
    kept.push(...added);
  });
  const find = (source: number) => {
    const i = kept.findIndex((k) => k.source >= source);
    if (i < 0) throw new Error(`${m.take}: frame ${source} was cut`);
    return i;
  };
  const frames = kept.map((k) => k.f);
  const path = (i: number) => frames[i].root[2];
  const times4 = [find(m.off), find(m.hold), find(m.up), find(m.free)];
  const speed = (path(6) - path(0)) * FPS / 6;
  console.log("move", m.take.padEnd(34), `${frames.length} frames, ${(m.top - m.floor).toFixed(2)} m, from ${path(0).toFixed(2)} at ${speed.toFixed(1)} m/s, off ${path(times4[0]).toFixed(2)}, out ${path(frames.length - 1).toFixed(2)}`,
    frames.map((f) => "0123456789abcdef"[f.touch]).join(""));
  return { frames, times: times4, height: m.top - m.floor, kind: (m.hands ? 1 : 0) | (m.over ? 2 : 0) };
});

// Leaps. In the air the engine throws the root like a ball, so the hips are told relative to such a throw.
const leaps = LEAPS.map((leap) => {
  const { take, from, off, land, to, drop = 0, calm } = leap;
  const all = placed(take, leap.flip);
  const at = all.map((p) => places(p, bones));
  const middle = (i: number) => scale([at[i][TOES[0]][0] + at[i][TOES[1]][0], 0, at[i][TOES[0]][2] + at[i][TOES[1]][2]], 0.5);
  let roots = rootsOf(all, 3);
  if (calm !== undefined) {
    // Someone who stays in one place is told from between their feet, not from below their hips.
    const [a, b] = [middle(off - 2), middle(land + 2)];
    const turn = roots[off].turn;
    const toes = turned(about(UP, turn), [0, 0, 0.12]);
    roots = all.map((_, i) => {
      const u = Math.min(1, Math.max(0, (i - off) / (land - off)));
      return { at: sub(blendPlaces(a, b, u), toes), turn };
    });
  }
  const air = (land - off) / FPS;
  const frames = Array.from({ length: to - from }, (_, k): Frame => {
    const i = from + k;
    const root = roots[i];
    const l = local(calm === undefined ? all[i] : calmed(all[i], root, calm), root);
    const t = (i - off) / FPS;
    const floor = t <= 0 ? drop : t >= air ? 0 : drop + (9.81 / 2 * air - drop / air) * t - 9.81 / 2 * t * t;
    return { hips: [l.hips[0], l.hips[1] - floor, l.hips[2]], root: [0, 0, 0], turn: 0, touch: t <= 0 || t >= air ? 3 : 0, turns: l.turns };
  });
  console.log("leap", take.padEnd(22), `kind ${leap.kind}, ${air.toFixed(2)} s in the air, hips ${frames.map((f) => f.hips[1].toFixed(2)).join(" ")}`);
  return { frames, times: [off - from, land - from], kind: leap.kind };
});
for (const { take, from, to, free, back: onBack } of RISES) {
  const all = placed(take);
  const roots = rootsOf(all, 3);
  const at = all.map((p) => places(p, bones));
  const undo = about(UP, -roots[from].turn);
  const frames = Array.from({ length: to - from }, (_, k): Frame => {
    const i = from + k;
    const l = local(all[i], roots[i]);
    const down = (b: number, high: number, bit: number) => at[i][b][1] < high && speedAt(at, i, b) < 0.5 ? bit : 0;
    return {
      ...l, root: turned(undo, sub(roots[i].at, roots[from].at)), turn: wrap(roots[i].turn - roots[from].turn),
      touch: down(TOES[0], 0.06, 1) | down(TOES[1], 0.06, 2),
    };
  });
  const low = at.slice(from, to).map((ps) => Math.min(...MOVED.map((b) => ps[b][1])));
  console.log("rise", take, `${((to - from) / FPS).toFixed(1)} s, hips ${frames.filter((_, i) => i % 6 === 0).map((f) => f.hips[1].toFixed(2)).join(" ")} | lowest bone ${Math.min(...low).toFixed(3)} | turns ${frames.filter((_, i) => i % 6 === 0).map((f) => f.turn.toFixed(1)).join(" ")}`);
  leaps.push({ frames, times: [0, free - from], kind: onBack ? 6 : 5 });
}
function blendPlaces(a: Vec3, b: Vec3, u: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
/** Keeps only a share of how far hips and feet are ahead of the root, and bends the legs to match. */
function calmed(p: Placed, root: Root, share: number): Placed {
  const ahead = turned(about(UP, root.turn), [0, 0, 1]);
  const less = (v: Vec3): Vec3 => {
    const d = sub(v, root.at);
    return scale(ahead, (d[0] * ahead[0] + d[2] * ahead[2]) * (share - 1));
  };
  const was = places(p, bones);
  const hips = plus(p.hips, less(p.hips));
  const q: Placed = { hips, turns: [...p.turns] };
  const now = places(q, bones);
  for (const foot of [TOES[0] - 1, TOES[1] - 1]) {
    const [thigh, shin] = [foot - 2, foot - 1];
    const goal = plus(was[foot], less(was[foot]));
    const [a, mid, end] = [now[thigh], now[shin], now[foot]];
    const [one, two] = [length(sub(mid, a)), length(sub(end, mid))];
    const to = sub(goal, a);
    const far = Math.min(Math.max(length(to), Math.abs(one - two) + 0.02), (one + two) * 0.997);
    const line = scale(to, 1 / length(to));
    // Bend in the plane the knee already points in.
    const knee = sub(mid, a);
    const side = sub(knee, scale(line, dot(knee, line)));
    const along = (one * one + far * far - two * two) / (2 * far);
    const elbow = plus(plus(a, scale(line, along)), scale(side, Math.sqrt(Math.max(one * one - along * along, 0)) / length(side)));
    q.turns[thigh] = times(arc(knee, sub(elbow, a)), q.turns[thigh]);
    q.turns[shin] = times(arc(sub(end, mid), sub(plus(a, scale(line, far)), elbow)), q.turns[shin]);
  }
  return q;
}
function plus(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }

// Roaming: the frames and, for each, the numbers the search compares.
const AHEAD = [10, 20, 30];
const FEATURES = 27;
/** How much each group matters: feet places, feet speeds, hip speed, path ahead, headings ahead. */
const WEIGHTS = [...Array(6).fill(0.75), ...Array(6).fill(1), ...Array(3).fill(1), ...Array(6).fill(1), ...Array(6).fill(1.5)];
const roaming: Frame[] = [];
const features: number[][] = [];
const ranges: [number, number][] = [];
for (const name of ROAMING) {
  const all = placed(name);
  const at = all.map((p) => places(p, bones));
  // Put the floor where the lowest toes are.
  const toes = at.map((p) => Math.min(p[TOES[0]][1], p[TOES[1]][1])).sort((a, b) => a - b);
  const floor = toes[Math.floor(toes.length * 0.1)] - 0.012;
  const roots = rootsOf(all, 4);
  const here = (i: number, v: Vec3) => turned(about(UP, -roots[i].turn), v);
  const good = roots.map((r, i) => {
    const [a, b] = [Math.max(0, i - 4), Math.min(roots.length - 1, i + 4)];
    const v = scale(sub(roots[b].at, roots[a].at), FPS / (b - a));
    // Nobody in our demos walks backwards or sideways yet.
    return length(v) < 0.6 || Math.abs(wrap(Math.atan2(v[0], v[2]) - r.turn)) < 0.75;
  });
  let from = 0;
  for (let i = 0; i < all.length; i++) {
    const ends = !good[i] || i === all.length - 1;
    if (!ends) continue;
    if (i - from >= 45) {
      ranges.push([roaming.length, i - from]);
      for (let j = from; j < i; j++) {
        const l = local(all[j], roots[j]);
        const next = Math.min(j + 1, all.length - 1);
        roaming.push({
          hips: [l.hips[0], l.hips[1] - floor, l.hips[2]],
          root: here(j, sub(roots[next].at, roots[j].at)),
          turn: wrap(roots[next].turn - roots[j].turn),
          touch: TOES.reduce((bits, t, k) => bits | (at[j][t][1] - floor < 0.055 && speedAt(at, j, t) < 0.7 ? 1 << k : 0), 0),
          turns: l.turns,
        });
        const row: number[] = [];
        const feet = [TOES[0] - 1, TOES[1] - 1];
        for (const b of feet) row.push(...here(j, sub(at[j][b], roots[j].at)));
        for (const b of [...feet, 0]) {
          const [a, c] = [Math.max(0, j - 1), Math.min(all.length - 1, j + 1)];
          row.push(...here(j, scale(sub(at[c][b], at[a][b]), FPS / (c - a))));
        }
        const future = AHEAD.map((k) => roots[Math.min(j + k, all.length - 1)]);
        for (const r of future) { const p = here(j, sub(r.at, roots[j].at)); row.push(p[0], p[2]); }
        for (const r of future) row.push(Math.sin(r.turn - roots[j].turn), Math.cos(r.turn - roots[j].turn));
        features.push(row);
      }
    }
    from = i + 1;
  }
}
const mean = Array.from({ length: FEATURES }, (_, k) => features.reduce((s, r) => s + r[k], 0) / features.length);
// One scale per group of three or two numbers, so that no direction counts more than another.
const spread = mean.map((m, k) => Math.sqrt(features.reduce((s, r) => s + (r[k] - m) ** 2, 0) / features.length));
const groups = [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 17], [17, 19], [19, 21], [21, 23], [23, 25], [25, 27]];
const gain = WEIGHTS.map((w, k) => {
  const [a, b] = groups.find(([a, b]) => k >= a && k < b)!;
  return w / (spread.slice(a, b).reduce((s, x) => s + x, 0) / (b - a));
});
console.log(`roaming: ${roaming.length} frames in ${ranges.length} stretches, ${(roaming.length / FPS / 60).toFixed(1)} minutes`);

const motion = new Writer();
motion.u32(0x3354_4f4d); // "MOT3"
for (const n of [joints.length, MOVED.length, FPS, moves.length, leaps.length, ranges.length, roaming.length]) motion.u32(n);
joints.forEach((n, i) => {
  const world = rest(n);
  const undo = back(world.turn);
  motion.i32(parents[i]);
  motion.f32(...bones[i].local.move, ...undo, ...turned(undo, world.move).map((x) => -x));
});
MOVED.forEach((i) => motion.u32(i));
// The relaxed shape of the hands, from the standing clip.
const idle = first.clip("Idle_Loop");
joints.forEach((n) => motion.f32(...idle.local(n, 0).turn));
const frames: Frame[] = [];
const put = (fs: Frame[]) => { motion.u32(frames.length); motion.u32(fs.length); frames.push(...fs); };
for (const m of moves) { put(m.frames); m.times.forEach((t) => motion.u32(t)); motion.f32(m.height); motion.u32(m.kind); }
for (const l of leaps) { put(l.frames); l.times.forEach((t) => motion.u32(t)); motion.u32(l.kind); }
for (const [a, n] of ranges) { motion.u32(frames.length + a); motion.u32(n); }
frames.push(...roaming);
motion.f32(...mean, ...gain);
for (const r of features) motion.f32(...r.map((x, k) => (x - mean[k]) * gain[k]));
for (const f of frames) {
  if (![...f.hips, ...f.root, f.turn, ...f.turns.flat()].every(Number.isFinite)) throw new Error("a frame holds a broken number");
  motion.f32(...f.hips, ...f.root, f.turn);
  motion.u32(f.touch);
  for (const i of MOVED) for (const x of unit(f.turns[i])) motion.i16(x * 32767);
}
await Deno.writeFile(join(assets, "people.motion"), new Uint8Array(motion.bytes));
console.log(`people.motion: ${(motion.bytes.length / 1e6).toFixed(2)} MB`);

// The body. Vertex: position, four bone numbers, normal, three weights and a material number.
const body = new Writer();
const vertices: number[][] = [];
const indices: number[] = [];
for (const p of first.json.meshes[0].primitives) {
  const get = (name: string) => first.read(p.attributes[name]);
  const [points, normals, bones, weights] = ["POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0"].map(get);
  for (const i of first.read(p.indices)) indices.push(vertices.length + i[0]);
  points.forEach((point, i) => {
    const own = bones[i].map((b, k) => [Math.max(0, b - 1), weights[i][k]]).sort((a, b) => b[1] - a[1]);
    const total = own.reduce((sum, w) => sum + w[1], 0);
    const parts = own.map((w) => Math.round(w[1] / total * 255));
    vertices.push([...point, ...own.map((w) => w[0]), ...normals[i], ...parts.slice(0, 3), p.material]);
  });
}
body.u32(vertices.length);
body.u32(indices.length);
for (const v of vertices) {
  body.f32(v[0], v[1], v[2]);
  body.bytes.push(v[3], v[4], v[5], v[6]);
  body.f32(v[7], v[8], v[9]);
  body.bytes.push(v[10], v[11], v[12], v[13]);
}
indices.forEach((i) => body.u32(i));
await Deno.writeFile(join(assets, "people.body"), new Uint8Array(body.bytes));

const low = vertices.reduce((m, v) => Math.min(m, v[1]), 9), high = vertices.reduce((m, v) => Math.max(m, v[1]), -9);
console.log(`${vertices.length} vertices, ${indices.length / 3} triangles, height ${low.toFixed(2)} to ${high.toFixed(2)} m`);
console.log(joints.map((n, i) => `${i} ${nodes[n].name.replace("DEF-", "")}<${parents[i]}`).join("  "));
