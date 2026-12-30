// Reads recordings of real people and puts them on our mannequin. engine/assets/README.md says where they come from.
import { add, cross, joined, type Pose, type Quat, times, turned, unit, type Vec3 } from "./gltf.ts";

/** A recorded person, 30 times a second, already in our axes: +y up, +z ahead, +x to their left. */
export interface Take {
  name: string;
  /** For each frame, the world turn of every source bone since the T-pose, and the point between the hip joints. */
  frames: { turns: Record<string, Quat>; hips: Vec3 }[];
  /** Leg length and ankle height of the recorded person. */
  leg: number;
  ankle: number;
}

export const FPS = 30;
const RIGHT_ANGLE = Math.PI / 180;
export const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
export const sub = (a: Vec3, b: Vec3): Vec3 => add(a, scale(b, -1));
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const length = (v: Vec3) => Math.hypot(...v);
export const about = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
export const blend = (a: Quat, b: Quat, f: number): Quat => {
  const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return unit(a.map((x, i) => x * (1 - f) + flip * b[i] * f) as Quat);
};
/** The shortest turn from one direction to another. */
export const arc = (a: Vec3, b: Vec3): Quat => {
  const [u, v] = [scale(a, 1 / length(a)), scale(b, 1 / length(b))];
  const c = cross(u, v);
  return unit([...c, 1 + dot(u, v)] as Quat);
};
const fromVector = (v: Vec3): Quat => {
  const angle = length(v);
  return angle < 1e-6 ? [0, 0, 0, 1] : about(scale(v, 1 / angle), angle);
};

/** PARC keeps 34 numbers a frame in a Python pickle. Only those numbers are read; nothing in the file is run. */
export function readParc(name: string, file: Uint8Array): Take {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const WIDTH = 34 * 4;
  // The numbers are the one long byte string: "B", its length, then the bytes.
  let at = 0;
  for (; at < file.length - 5; at++) {
    const size = view.getUint32(at + 1, true);
    if (file[at] === 0x42 && size % WIDTH === 0 && size >= WIDTH * 10 && size > file.length * 0.8 && at + 5 + size <= file.length) break;
  }
  if (at >= file.length - 5) throw new Error(`${name}: no frames found`);
  const count = view.getUint32(at + 1, true) / WIDTH;
  // Their axes: x ahead, y to the left, z up.
  const ours = (v: Vec3): Vec3 => [v[1], v[2], v[0]];
  const frames = Array.from({ length: count }, (_, i) => {
    const x = (k: number) => view.getFloat32(at + 5 + i * WIDTH + k * 4, true);
    const ball = (k: number) => fromVector(ours([x(k), x(k + 1), x(k + 2)]));
    const pelvis = ball(3);
    const torso = times(pelvis, ball(6));
    const head = times(torso, ball(9));
    const turns: Record<string, Quat> = {
      hips: pelvis,
      "spine.001": blend(pelvis, torso, 0.4),
      "spine.002": blend(pelvis, torso, 0.75),
      "spine.003": torso,
      neck: blend(torso, head, 0.5),
      head,
    };
    for (const [side, arm, leg] of [["R", 12, 20], ["L", 16, 24 + 3]] as const) {
      const upper = times(torso, ball(arm));
      const fore = times(upper, fromVector(ours([0, 0, x(arm + 3)])));
      turns[`upper_arm.${side}`] = upper;
      turns[`forearm.${side}`] = turns[`hand.${side}`] = fore;
      // This skeleton has no collarbones, but a raised arm lifts the shoulder.
      const out: Vec3 = [side === "L" ? 1 : -1, 0, 0];
      const lifted = turned(ball(arm), out);
      const raise = Math.max(0, lifted[1]);
      turns[`shoulder.${side}`] = times(torso, blend([0, 0, 0, 1], arc(out, lifted), 0.3 * raise));
      const thigh = times(pelvis, ball(leg));
      const shin = times(thigh, fromVector(ours([0, x(leg + 3), 0])));
      const foot = times(shin, ball(leg + 4));
      turns[`thigh.${side}`] = thigh;
      turns[`shin.${side}`] = shin;
      turns[`foot.${side}`] = turns[`toe.${side}`] = foot;
    }
    return { turns, hips: ours([x(0), x(1), x(2)]) };
  });
  return { name, frames, leg: 0.8314, ankle: 0.061 };
}

const HOLD_BONES: Record<string, string> = {
  hips: "Hips", "spine.001": "Spine1", "spine.002": "Spine2", "spine.003": "Spine3", neck: "Neck1", head: "Head",
};
for (const [s, side] of [["L", "Left"], ["R", "Right"]]) {
  Object.assign(HOLD_BONES, {
    [`shoulder.${s}`]: `${side}Shoulder`, [`upper_arm.${s}`]: `${side}Arm`, [`forearm.${s}`]: `${side}ForeArm`,
    [`hand.${s}`]: `${side}Hand`, [`thigh.${s}`]: `${side}UpLeg`, [`shin.${s}`]: `${side}Leg`,
    [`foot.${s}`]: `${side}Foot`, [`toe.${s}`]: `${side}ToeBase`,
  });
}

/** HOLD is plain BVH at 120 frames a second. Their axes: x to the right, y ahead, z up. */
export function readHold(name: string, text: string): Take {
  const split = text.indexOf("MOTION");
  const nodes: { name: string; up: number; move: Vec3; channels: string[]; first: number }[] = [];
  const open: number[] = [];
  let width = 0;
  let end = false;
  for (const line of text.slice(0, split).split("\n")) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "ROOT" || w[0] === "JOINT") nodes.push({ name: w[1], up: open.at(-1) ?? -1, move: [0, 0, 0], channels: [], first: 0 });
    else if (w[0] === "End") end = true;
    else if (w[0] === "{") open.push(end ? -1 : nodes.length - 1);
    else if (w[0] === "}") { open.pop(); end = false; }
    else if (w[0] === "OFFSET" && !end) nodes.at(-1)!.move = w.slice(1, 4).map(Number) as Vec3;
    else if (w[0] === "CHANNELS") {
      Object.assign(nodes.at(-1)!, { channels: w.slice(2), first: width });
      width += Number(w[1]);
    }
  }
  const lines = text.slice(split).split("\n").slice(3).filter((l) => l.trim());
  const every = 120 / FPS;
  const ours = (v: Vec3): Vec3 => [-v[0], v[2], v[1]];
  const AXES: Record<string, Vec3> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
  const frames = [];
  for (let i = 0; i < lines.length; i += every) {
    const x = lines[i].trim().split(/\s+/).map(Number);
    const world: Pose[] = [];
    nodes.forEach((n) => {
      if (/corner$/.test(n.name)) { world.push(world[n.up]); return; }
      let turn: Quat = [0, 0, 0, 1];
      const move = [...n.move] as Vec3;
      n.channels.forEach((c, j) => {
        const value = x[n.first + j];
        if (c.endsWith("position")) move["XYZ".indexOf(c[0])] += value;
        else turn = times(turn, about(AXES[c[0]], value * RIGHT_ANGLE));
      });
      world.push(n.up < 0 ? { turn, move } : joined(world[n.up], { turn, move }));
    });
    const find = (bone: string) => world[nodes.findIndex((n) => n.name === bone)];
    const turns: Record<string, Quat> = {};
    for (const [mine, theirs] of Object.entries(HOLD_BONES)) {
      const q = find(theirs).turn;
      turns[mine] = [...ours([q[0], q[1], q[2]]), q[3]] as Quat;
    }
    frames.push({ turns, hips: ours(scale(add(find("LeftUpLeg").move, find("RightUpLeg").move), 0.5)) });
  }
  const drop = (bone: string) => -nodes.find((n) => n.name === bone)!.move[2];
  const take = { name, frames, leg: drop("LeftLeg") + drop("LeftFoot"), ankle: 0.105 };
  level(take);
  return take;
}

/**
 * Sessions differ in how a flat foot is turned and in how high the floor is. Standing feet tell: they are the ones that
 * keep still, and they must come out level, with the ankle at one height.
 */
function level(take: Take) {
  const { frames } = take;
  const tilt = (q: Quat) => Math.asin(turned(q, [0, 0, 1])[1]);
  const middle = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1];
  for (const side of ["L", "R"]) {
    for (const part of ["foot", "toe"]) {
      const bone = `${part}.${side}`;
      const still: number[] = [];
      for (let i = 2; i < frames.length - 2; i++) {
        const [a, b] = [frames[i - 2].turns, frames[i + 2].turns];
        const [u, v] = [bone, `shin.${side}`].map((n) => Math.abs(a[n].reduce((sum, x, k) => sum + x * b[n][k], 0)));
        if (u > 0.99998 && v > 0.9995) still.push(tilt(frames[i].turns[bone]));
      }
      // Takes that never stand still come from the same session as the ones that gave these numbers.
      const angle = still.length > 20 ? middle(still) : part === "foot" ? -0.32 : 0.06;
      for (const f of frames) f.turns[bone] = times(f.turns[bone], about([1, 0, 0], angle));
    }
  }
}

/** What the mannequin does in one frame: world turn of each of its bones, and where its hips are. */
export interface Placed { hips: Vec3; turns: Quat[] }

/** Puts a take on our skeleton. Everyone stands in the same T-pose, so turns since that pose carry over as they are. */
export function fit(take: Take, bones: { name: string; up: number; local: Pose; rest: Pose }[]): Placed[] {
  const at = (name: string) => bones.findIndex((b) => b.name === name);
  const [thigh, shin, foot, other] = ["thigh.L", "shin.L", "foot.L", "thigh.R"].map((n) => bones[at(n)].rest.move);
  const size = (length(sub(shin, thigh)) + length(sub(foot, shin))) / take.leg;
  const lift = foot[1] - size * take.ankle;
  const middle = sub(scale(add(thigh, other), 0.5), bones[0].rest.move);
  return take.frames.map((f) => {
    const turns: Quat[] = [];
    bones.forEach((b) => {
      const own = f.turns[b.name];
      turns.push(own ? times(own, b.rest.turn) : times(turns[b.up], b.local.turn));
    });
    const hips = sub(add(scale(f.hips, size), [0, lift, 0]), turned(f.turns.hips, middle));
    return { hips, turns };
  });
}

/** Where every bone is. */
export function places(p: Placed, bones: { up: number; local: Pose }[]): Vec3[] {
  const out: Vec3[] = [];
  bones.forEach((b, i) => out.push(i === 0 ? p.hips : add(out[b.up], turned(p.turns[b.up], b.local.move))));
  return out;
}
