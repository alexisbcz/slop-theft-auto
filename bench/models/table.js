// The list of parts and copies that the lab writes in lab/table.blood, and what the page does with it.
import { add, cross, dot, scale, sub, turn } from "../shell/math.js";

export const LAYERS = ["Solid", "Glass", "Mirror"];
const [PART, COPY, LAMP, MIRROR] = [10, 12, 8, 6];

export function readTable(bytes) {
  const [n, f] = [new Uint32Array(bytes), new Float32Array(bytes)];
  let at = 4;
  const many = (count, size, read) => Array.from({ length: count }, () => {
    const out = read(at, (from, to) => [...f.subarray(at + from, at + to)]);
    at += size;
    return out;
  });
  return {
    parts: many(n[0], PART, (i, take) => ({ first: n[i], count: n[i + 1], layer: n[i + 2], center: take(3, 6), radius: f[i + 6], half: take(7, 10) })),
    copies: many(n[1], COPY, (i, take) => ({ part: n[i], position: take(1, 4), rotation: take(4, 8), tint: take(8, 11), seed: n[i + 11] })),
    lamps: many(n[2], LAMP, (_, take) => take(0, 8)),
    mirrors: many(n[3], MIRROR, (_, take) => take(0, 6)),
  };
}

export function writeTable({ parts, copies, lamps, mirrors }) {
  const n = new Uint32Array(4 + parts.length * PART + copies.length * COPY + lamps.length * LAMP + mirrors.length * MIRROR);
  const f = new Float32Array(n.buffer);
  n.set([parts.length, copies.length, lamps.length, mirrors.length]);
  let at = 4;
  for (const p of parts) {
    n.set([p.first, p.count, p.layer], at);
    f.set([...p.center, p.radius, ...p.half], at + 3);
    at += PART;
  }
  for (const c of copies) {
    n[at] = c.part;
    f.set([...c.position, ...c.rotation, ...c.tint], at + 1);
    n[at + 11] = c.seed;
    at += COPY;
  }
  for (const row of [...lamps, ...mirrors]) {
    f.set(row, at);
    at += row.length;
  }
  return new Uint8Array(n.buffer);
}

export const nothing = () => ({ low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] });
export const isNothing = (box) => !(box.low[0] <= box.high[0]);
/** Makes room for a point. */
export function widen(box, p) {
  for (let i = 0; i < 3; i++) {
    if (p[i] < box.low[i]) box.low[i] = p[i];
    if (p[i] > box.high[i]) box.high[i] = p[i];
  }
}
/** Makes room for a box. Parts without triangles have none. */
export const widenBy = (box, other) => isNothing(other) || (widen(box, other.low), widen(box, other.high));
export const corners = ({ low, high }) => Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((k) => (i >> k & 1 ? high : low)[k]));

/** Follows a ray to the nearest triangle. Gives { distance, point, copy, corners } or undefined. */
export function hit(scene, from, ahead) {
  const v = new Float32Array(scene.vertices.buffer, scene.vertices.byteOffset, scene.vertices.length);
  let best;
  scene.copies.forEach((copy, n) => {
    const part = scene.parts[copy.part];
    const back = [-copy.rotation[0], -copy.rotation[1], -copy.rotation[2], copy.rotation[3]];
    const [o, d] = [turn(back, sub(from, copy.position)), turn(back, ahead)];
    let [enter, leave] = [0, best?.distance ?? Infinity];
    for (let i = 0; i < 3; i++) {
      const [a, b] = [part.low[i] - 1e-4, part.high[i] + 1e-4].map((x) => (x - o[i]) / (d[i] || 1e-12));
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter > leave) return;
    for (let i = part.first; i < part.first + part.count; i += 3) {
      const [a, b, c] = [scene.indices[i] * 8, scene.indices[i + 1] * 8, scene.indices[i + 2] * 8];
      const [e1x, e1y, e1z] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]];
      const [e2x, e2y, e2z] = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
      const [px, py, pz] = [d[1] * e2z - d[2] * e2y, d[2] * e2x - d[0] * e2z, d[0] * e2y - d[1] * e2x];
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      const [tx, ty, tz] = [o[0] - v[a], o[1] - v[a + 1], o[2] - v[a + 2]];
      const u = (tx * px + ty * py + tz * pz) / det;
      if (u < 0 || u > 1) continue;
      const [qx, qy, qz] = [ty * e1z - tz * e1y, tz * e1x - tx * e1z, tx * e1y - ty * e1x];
      const w = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (w < 0 || u + w > 1) continue;
      const distance = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (distance > 1e-4 && distance < (best?.distance ?? Infinity)) best = { distance, n, at: [a, b, c] };
    }
  });
  if (!best) return undefined;
  const copy = scene.copies[best.n];
  return {
    distance: best.distance,
    copy,
    point: add(from, scale(ahead, best.distance)),
    corners: best.at.map((i) => add(turn(copy.rotation, [v[i], v[i + 1], v[i + 2]]), copy.position)),
  };
}

/** The direction from the eye through a point of the view, given from -1 to 1. */
export function through({ eye, target, fov }, x, y, aspect) {
  const ahead = scale(sub(target, eye), 1 / Math.sqrt(dot(sub(target, eye), sub(target, eye))));
  const side = cross(ahead, [0, 1, 0]);
  const right = scale(side, 1 / Math.hypot(...side));
  const t = Math.tan(fov * Math.PI / 360);
  const d = add(ahead, add(scale(right, x * t * aspect), scale(cross(right, ahead), y * t)));
  return scale(d, 1 / Math.hypot(...d));
}
