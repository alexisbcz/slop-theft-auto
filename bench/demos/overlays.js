// Lines drawn over the picture, from the packet alone, so they work for every demo.
import { add, cross, dot, scale, sub, turn, unit } from "/bench/shell/math.js";

const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export function line(c, view, a, b, color, width = 1.5) {
  const [p, q] = [view.project(a), view.project(b)];
  if (!p || !q) return;
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(...p);
  c.lineTo(...q);
  c.stroke();
}

export function arrow(c, view, from, way, color, width = 2) {
  const [p, q] = [view.project(from), view.project(add(from, way))];
  if (!p || !q) return;
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (long < 3) return;
  line(c, view, from, add(from, way), color, width);
  const [x, y] = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
  const head = Math.min(8, long * 0.5);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(q[0] + x * 2, q[1] + y * 2);
  c.lineTo(q[0] - x * head - y * head * 0.5, q[1] - y * head + x * head * 0.5);
  c.lineTo(q[0] - x * head + y * head * 0.5, q[1] - y * head - x * head * 0.5);
  c.fill();
}

export function dotAt(c, view, at, color, size = 3) {
  const p = view.project(at);
  if (!p) return;
  c.fillStyle = color;
  c.beginPath();
  c.arc(...p, size, 0, 7);
  c.fill();
}

/** Words on a dark ground, beside a point of the world. */
export function label(c, view, at, text, color = "#e6e6e3") {
  const p = view.project(at);
  if (!p) return;
  c.font = "11px ui-monospace, monospace";
  c.fillStyle = "#161618cc";
  c.fillRect(p[0] + 6, p[1] - 8, c.measureText(text).width + 8, 16);
  c.fillStyle = color;
  c.fillText(text, p[0] + 10, p[1] + 4);
}

/** `half` is half the outer size. */
export function box(c, view, center, rotation, half, color, width = 1) {
  const points = CORNERS.map((k) => view.project(add(center, turn(rotation, k.map((s, i) => s * half[i])))));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  for (const [a, b] of EDGES) {
    if (!points[a] || !points[b]) continue;
    c.moveTo(...points[a]);
    c.lineTo(...points[b]);
  }
  c.stroke();
}

export function ball(c, view, center, radius, color, width = 1) {
  c.strokeStyle = color;
  c.lineWidth = width;
  for (const [u, v] of [[[1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, 1]], [[1, 0, 0], [0, 0, 1]]]) {
    c.beginPath();
    for (let i = 0; i <= 24; i++) {
      const p = view.project(add(center, add(scale(u, Math.cos(i * Math.PI / 12) * radius), scale(v, Math.sin(i * Math.PI / 12) * radius))));
      if (p) c.lineTo(...p);
    }
    c.stroke();
  }
}

const outer = (shape) => shape.half.map((x) => x + shape.radius);

export function outline(c, view, shape, color, width) {
  if (shape.half.every((x) => x === 0)) ball(c, view, shape.center, shape.radius, color, width);
  else box(c, view, shape.center, shape.rotation, outer(shape), color, width);
}

export function shapes(c, view, packet) {
  const count = Math.min(packet.counts.shapes, 3000);
  for (let i = 0; i < count; i++) {
    const shape = packet.shape(i);
    if (Math.max(...shape.half) < 100) outline(c, view, shape, "#8fd0ff99");
  }
}

export function axes(c, view) {
  arrow(c, view, [0, 0, 0], [1, 0, 0], "#e0705c");
  arrow(c, view, [0, 0, 0], [0, 1, 0], "#7fb685");
  arrow(c, view, [0, 0, 0], [0, 0, 1], "#6d9fd8");
  [["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]]].forEach(([name, at]) => label(c, view, at, name));
}

/** Parents and resting places of the bones, from engine/assets/people.motion. */
export function readSkeleton(motion, bones) {
  const data = new DataView(motion.buffer, motion.byteOffset);
  return Array.from({ length: bones }, (_, i) => {
    const at = 32 + i * 44;
    const f = (o) => data.getFloat32(at + o, true);
    // `undo` takes a skin point into the bone's space, where the joint is at zero.
    const [q, move] = [[-f(16), -f(20), -f(24), f(28)], [f(32), f(36), f(40)]];
    return { parent: i ? data.getInt32(at, true) : -1, rest: turn(q, scale(move, -1)) };
  });
}

export function skeletons(c, view, packet, skeleton) {
  for (let person = 0; person < packet.counts.people; person++) {
    const at = skeleton.map(({ rest }, i) => {
      const m = packet.bone(person, i);
      return [0, 4, 8].map((r) => m[r] * rest[0] + m[r + 1] * rest[1] + m[r + 2] * rest[2] + m[r + 3]);
    });
    skeleton.forEach(({ parent }, i) => parent >= 0 && line(c, view, at[parent], at[i], "#e0a52e", 2));
    for (const p of at) dotAt(c, view, p, "#fff", 2);
  }
}

/** Where the picture was taken from: { eye, ahead, right, up, fov }. */
export function cameraOf(packet) {
  const m = packet.view;
  const [, tall] = packet.floats(packet.layout.header + 224, 2);
  return { eye: packet.eye, right: [m[0], m[4], m[8]], up: [m[1], m[5], m[9]], ahead: [-m[2], -m[6], -m[10]], fov: 2 * Math.atan(1 / tall) };
}

/** The line of sight through a point of the view, in CSS pixels. */
export function rayAt(view, x, y) {
  const { eye, right, up, ahead, fov } = cameraOf(view.packet);
  const { clientWidth: w, clientHeight: t } = view.canvas;
  const tan = Math.tan(fov / 2);
  const way = add(ahead, add(scale(right, (x / w * 2 - 1) * tan * w / t), scale(up, (1 - y / t * 2) * tan)));
  return { eye, way: unit(way) };
}

/** Metres along the ray, or undefined. A `radius` with no size is a ball. */
export function hit({ eye, way }, center, rotation, half, radius = 0) {
  const from = sub(eye, center);
  if (half.every((x) => x === 0)) {
    const b = dot(from, way);
    const deep = b * b - dot(from, from) + radius * radius;
    return deep >= 0 && -b - Math.sqrt(deep) > 0 ? -b - Math.sqrt(deep) : undefined;
  }
  const back = [-rotation[0], -rotation[1], -rotation[2], rotation[3]];
  const [o, d] = [turn(back, from), turn(back, way)];
  let [near, far] = [0, Infinity];
  for (let i = 0; i < 3; i++) {
    const size = half[i] + radius;
    if (Math.abs(d[i]) < 1e-9) {
      if (Math.abs(o[i]) > size) return undefined;
      continue;
    }
    const [a, b] = [(-size - o[i]) / d[i], (size - o[i]) / d[i]];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  // From inside, a thing cannot be meant.
  return near <= far && near > 0 ? near : undefined;
}

export function pickShape(view, x, y) {
  const ray = rayAt(view, x, y);
  let best;
  for (let i = 0; i < view.packet.counts.shapes; i++) {
    const s = view.packet.shape(i);
    // The endless floor is behind everything and says nothing.
    if (Math.max(...s.half) > 100) continue;
    const far = hit(ray, s.center, s.rotation, s.half, s.radius);
    if (far !== undefined && far < (best?.far ?? Infinity)) best = { far, i };
  }
  return best?.i;
}

export { add, cross, dot, scale, sub, unit };
