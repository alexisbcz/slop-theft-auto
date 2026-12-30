// What a setup is: a scene and everyone in it. The page owns it; the lab is told about every change.

export const SCENES = [
  { id: 0, label: "Empty floor", about: "Room to walk and to try rules", target: [0, 0.95, 0], distance: 8 },
  { id: 1, label: "Steps and ledges", about: "Six walls from 0.4 to 2.5 m, stairs, a slope, a fence", target: [0, 0.5, -0.6], distance: 14 },
  { id: 2, label: "Crowd", about: "Ten people between four pillars", target: [0, 0.8, 0], distance: 12 },
  { id: 3, label: "Things to carry and push", about: "Crates, boxes, balls, bottles, a case", target: [0, 0.6, -0.6], distance: 10 },
];

/** In the order of `Rule` in lab/minds.blood. `near` and `far` say what the two distances mean, when the rule uses them. */
export const RULES = [
  { label: "Stand", about: "Stays where they are." },
  { label: "Look at someone", about: "Head first, then the feet.", target: true },
  { label: "Wander", about: "Picks places around the start, with short rests.", far: "Radius", pace: true },
  { label: "Patrol", about: "Walks from point to point, over and over.", points: true, pace: true },
  { label: "Follow", about: "Stays behind someone.", target: true, near: "Distance", pace: true },
  { label: "Keep a distance", about: "Backs off when too near, comes closer when too far.", target: true, near: "Nearest", far: "Farthest", pace: true },
  { label: "Flee", about: "Runs once someone is near, until they are far enough.", target: true, near: "Starts at", far: "Safe at", pace: true },
  { label: "Crowd around", about: "Everyone takes a place in a ring and looks in.", target: true, near: "Ring", pace: true },
];
export const PACES = [[0, "Walk"], [1, "Run"], [2, "Sprint"], [3, "Crouch"]];

export const LOOKS = [
  ["Mannequin", "#d9dad8", "#2d2f36"], ["Yellow", "#e0a52e", "#2d2f36"], ["Red", "#c8483c", "#2b2024"], ["Teal", "#2f8f8a", "#1d2b2c"],
  ["Blue", "#355a8a", "#d5d9df"], ["Night", "#34363e", "#e0a52e"], ["Leaf", "#6f9a4f", "#28301f"], ["Clay", "#b98a54", "#3b2c20"],
];

export const PEOPLE_AT_MOST = 40;

/** Numbers in 0..1 that are always the same for one seed. */
export function chances(seed) {
  let x = (seed % 2147483646) + 1;
  return () => (x = x * 48271 % 2147483647) / 2147483647;
}

export function randomLook(seed) {
  const next = chances(seed * 7919 + 13);
  for (let i = 0; i < 3; i++) next();
  const hue = next() * 360;
  const body = hsl(hue, 0.15 + next() * 0.5, 0.35 + next() * 0.4);
  // Joints are dark, or now and then a light contrast.
  const joints = next() < 0.75 ? hsl(hue + 20, 0.15, 0.13 + next() * 0.08) : hsl(hue + 180, 0.4, 0.75);
  return { body, joints };
}

function hsl(h, s, l) {
  const part = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

const number = (x, otherwise, low, high) => Number.isFinite(x) ? Math.min(Math.max(x, low), high) : otherwise;
const colour = (x, otherwise) => /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : otherwise;

/** A whole person from whatever parts of one there are. Files that people import go through here too. */
export function person(p = {}, count = Infinity) {
  const plan = p.plan ?? {};
  const target = Number.isInteger(plan.target) && plan.target >= 0 && plan.target < count ? plan.target : -1;
  return {
    name: String(p.name ?? "Someone").slice(0, 40),
    at: [0, 1, 2].map((i) => number(p.at?.[i], 0, -200, 200)),
    yaw: number(p.yaw, 0, -100, 100),
    body: colour(p.body, LOOKS[0][1]),
    joints: colour(p.joints, LOOKS[0][2]),
    plan: {
      rule: Math.round(number(plan.rule, 0, 0, RULES.length - 1)),
      target,
      near: number(plan.near, 2, 0.6, 30),
      far: number(plan.far, 5, 0.6, 40),
      pace: Math.round(number(plan.pace, 0, 0, 3)),
      reaction: number(plan.reaction, 0.25, 0, 3),
      seed: Math.round(number(plan.seed, 1, 0, 1e6)),
      climbs: Boolean(plan.climbs),
      points: (Array.isArray(plan.points) ? plan.points : []).slice(0, 64).map((q) => [number(q?.[0], 0, -200, 200), number(q?.[1], 0, -200, 200)]),
    },
  };
}

export function tidy(raw) {
  if (!raw || !Array.isArray(raw.people)) throw new Error("This file holds no setup.");
  const people = raw.people.slice(0, PEOPLE_AT_MOST).map((p, _, all) => person(p, all.length));
  const player = Number.isInteger(raw.player) && raw.player >= 0 && raw.player < people.length ? raw.player : -1;
  return { scene: Math.round(number(raw.scene, 0, 0, SCENES.length - 1)), player, people };
}

/** The setup that a scene starts with. */
export function ready(scene) {
  const hero = { name: "Player", at: [0, 0, 0], yaw: 0 };
  const yellow = { body: LOOKS[1][1], joints: LOOKS[1][2] };
  const people = {
    0: () => [hero, { ...yellow, name: "Follower", at: [-2.5, 0, -2], plan: { rule: 4, target: 0, near: 1.6, pace: 1 } }],
    1: () => [{ ...hero, at: [-3, 0, -1.4], yaw: Math.PI }, { ...yellow, name: "Climber", at: [3.5, 0, 0.2], plan: { rule: 3, pace: 1, climbs: true, points: [[3.5, 4], [3.5, 0]] } }],
    2: () => [{ ...hero, plan: { rule: 2, far: 3, seed: 3 } }, ...Array.from({ length: 9 }, (_, i) => {
      const angle = i / 9 * Math.PI * 2;
      const plan = i < 5 ? { rule: 7, target: 0, near: 2.2, reaction: 0.4 } : i < 7 ? { rule: 2, far: 5 } : { rule: 6, target: 0, near: 2.5, far: 5, pace: 1 };
      return { ...randomLook(i + 1), name: `${["Fan", "Passer-by", "Shy one"][i < 5 ? 0 : i < 7 ? 1 : 2]} ${i + 1}`, at: [Math.sin(angle) * 4, 0, Math.cos(angle) * 4], yaw: angle + Math.PI, plan: { ...plan, seed: i + 1 } };
    })],
    3: () => [{ ...hero, yaw: Math.PI }, { ...yellow, name: "Watcher", at: [2.4, 0, 0.4], plan: { rule: 1, target: 0 } }],
  }[scene]();
  return tidy({ scene, player: 0, people });
}
