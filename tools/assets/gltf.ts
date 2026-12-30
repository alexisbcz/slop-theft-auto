// Reads the parts of a .glb file that a character needs: nodes, skin, mesh and animation clips.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
/** Rotation, then translation. The packs we read never scale a bone. */
export interface Pose {
  turn: Quat;
  move: Vec3;
}

interface Json {
  nodes: { name: string; children?: number[]; translation?: Vec3; rotation?: Quat; scale?: Vec3 }[];
  skins: { joints: number[] }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
  animations?: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { input: number; output: number; interpolation?: string }[];
  }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}

export class Glb {
  json: Json;
  #data: DataView;
  #parents: number[];

  constructor(file: Uint8Array) {
    const head = new DataView(file.buffer, file.byteOffset, file.byteLength);
    if (head.getUint32(0, true) !== 0x46546c67) throw new Error("not a .glb file");
    const size = head.getUint32(12, true);
    this.json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + size)));
    this.#data = new DataView(file.buffer, file.byteOffset + 28 + size);
    this.#parents = this.json.nodes.map(() => -1);
    this.json.nodes.forEach((n, i) => n.children?.forEach((c) => this.#parents[c] = i));
  }

  /** Every element of an accessor, as plain numbers. */
  read(index: number): number[][] {
    const a = this.json.accessors[index];
    const view = this.json.bufferViews[a.bufferView];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type]!;
    const [bytes, get] = ({
      5121: [1, (at: number) => this.#data.getUint8(at)],
      5123: [2, (at: number) => this.#data.getUint16(at, true)],
      5125: [4, (at: number) => this.#data.getUint32(at, true)],
      5126: [4, (at: number) => this.#data.getFloat32(at, true)],
    } as Record<number, [number, (at: number) => number]>)[a.componentType];
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const stride = view.byteStride ?? bytes * width;
    return Array.from({ length: a.count }, (_, i) =>
      Array.from({ length: width }, (_, k) => get(start + i * stride + k * bytes)));
  }

  node(name: string): number {
    const i = this.json.nodes.findIndex((n) => n.name === name);
    if (i < 0) throw new Error(`no bone called ${name}`);
    return i;
  }

  rest(node: number): Pose {
    const n = this.json.nodes[node];
    return { turn: n.rotation ?? [0, 0, 0, 1], move: n.translation ?? [0, 0, 0] };
  }

  parent(node: number): number { return this.#parents[node]; }

  clip(name: string): Clip {
    const a = this.json.animations?.find((a) => a.name === name);
    if (!a) throw new Error(`no clip called ${name}`);
    const tracks = new Map<string, { times: number[]; values: number[][] }>();
    let seconds = 0;
    for (const c of a.channels) {
      const times = this.read(a.samplers[c.sampler].input).map((t) => t[0]);
      seconds = Math.max(seconds, times.at(-1)!);
      tracks.set(`${c.target.node}/${c.target.path}`, { times, values: this.read(a.samplers[c.sampler].output) });
    }
    return new Clip(this, seconds, tracks);
  }

  /** Where every bone is in the model, given the local pose of each. */
  world(local: (node: number) => Pose): (node: number) => Pose {
    const done = new Map<number, Pose>();
    const at = (node: number): Pose => {
      let pose = done.get(node);
      if (!pose) {
        const up = this.parent(node);
        pose = up < 0 ? local(node) : joined(at(up), local(node));
        done.set(node, pose);
      }
      return pose;
    };
    return at;
  }
}

export class Clip {
  constructor(private glb: Glb, public seconds: number, private tracks: Map<string, { times: number[]; values: number[][] }>) {}

  local(node: number, time: number): Pose {
    const rest = this.glb.rest(node);
    const turn = this.#sample(`${node}/rotation`, time) as Quat | undefined;
    const move = this.#sample(`${node}/translation`, time) as Vec3 | undefined;
    return { turn: turn ? unit(turn) : rest.turn, move: move ?? rest.move };
  }

  #sample(key: string, time: number): number[] | undefined {
    const track = this.tracks.get(key);
    if (!track) return undefined;
    const { times, values } = track;
    let i = 0;
    while (i < times.length - 2 && times[i + 1] <= time) i++;
    if (times.length === 1) return values[0];
    const f = Math.min(1, Math.max(0, (time - times[i]) / (times[i + 1] - times[i])));
    const [a, b] = [values[i], values[i + 1]];
    const flip = a.length === 4 && a.reduce((sum, x, k) => sum + x * b[k], 0) < 0 ? -1 : 1;
    return a.map((x, k) => x * (1 - f) + flip * b[k] * f);
  }
}

export const unit = (q: Quat): Quat => {
  const n = Math.hypot(...q);
  return q.map((x) => x / n) as Quat;
};
export const times = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const back = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const turned = (q: Quat, v: Vec3): Vec3 => {
  const u: Vec3 = [q[0], q[1], q[2]];
  const t = cross(u, v).map((x) => 2 * x) as Vec3;
  return add(add(v, t.map((x) => x * q[3]) as Vec3), cross(u, t));
};
export const joined = (up: Pose, own: Pose): Pose => ({ turn: times(up.turn, own.turn), move: add(up.move, turned(up.turn, own.move)) });
