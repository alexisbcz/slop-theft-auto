// The models app: every model that our makers build, with its parameters, light, measures and exports.
import { h, icon, memory } from "../shell/dom.js";
import { add, dot, length, scale, sub, unit } from "../shell/math.js";
import { createShell } from "../shell/shell.js";
import * as controls from "../shell/controls.js";
import { download, onChanges, Viewport } from "../shell/viewport.js";
import { corners, hit, isNothing, LAYERS, nothing, through, widenBy, writeTable } from "./table.js";
import { Inspect, PAINTS } from "./inspect.js";
import { glb, plainMaterials } from "./glb.js";

const LAB = "models_lab";
const [CAMERA, LOOK, SHOW] = [100, 101, 103];
/** Triangles of one part, from docs/buildings.md. */
const BUDGET = 30000;
const SLOTS = ["A", "B"];
const degrees = Math.PI / 180;

const LOOKS = {
  "Studio": { turn: -51, height: 52, sun: 1.75, sky: 0.42, exposure: 1, open: false, lamps: 1 },
  "Day": { turn: -51, height: 45, sun: 1.12, sky: 0.45, exposure: 0.55, open: true, lamps: 0 },
  "Low sun": { turn: 65, height: 9, sun: 1.3, sky: 0.3, exposure: 0.6, open: true, lamps: 0 },
  "Dusk with lamps": { turn: 100, height: 3, sun: 0.06, sky: 0.08, exposure: 1.6, open: true, lamps: 1 },
  "Night with lamps": { turn: 100, height: 20, sun: 0, sky: 0.03, exposure: 1.5, open: false, lamps: 1 },
};
const VIEWS = {
  Perspective: [32, 18], Front: [0, 0], Back: [180, 0], Left: [-90, 0], Right: [90, 0], Top: [0, 85.9], Below: [0, -85.9],
};

const kept = memory.get("models/session", {});
const look = { name: "Studio", ...LOOKS.Studio, floor: true, person: false, follow: false, ...kept.look };
const inspect = { paint: 0, wire: false, box: true, sizes: true, axes: true, ...kept.inspect };
const turntable = { on: false, speed: 20, ...kept.turntable };
let compare = kept.compare ?? false;
let active = 0;
/** What stands on the floor: one variant, or two to compare. */
const slots = [undefined, undefined];
let [catalogue, view, overlay, scene, plain, measuring] = [undefined, undefined, undefined, undefined, undefined, false];
let [chosen, measured, hovered] = [undefined, [], undefined];
let fitNext = !kept.camera;

const entry = (id) => catalogue?.models.find((m) => m.id === id);
const current = () => slots[active];
const human = (key) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** "NetTied" → "Net tied", "WHITE_MARBLE" → "White marble". */
const spoken = (option) => human(option.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
const metres = (x) => x >= 1 ? `${x.toFixed(2)} m` : x >= 0.1 ? `${(x * 100).toFixed(1)} cm` : `${(x * 1000).toFixed(1)} mm`;
const many = (n) => Math.round(n).toLocaleString("en");
const rgb = (hex) => [1, 3, 5].map((i) => {
  const s = parseInt(hex.slice(i, i + 2), 16) / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

// Variants: a model with its parameters, colour and hidden parts.

const first = (p) => p.kind === "text" ? p.word : p.kind === "toggle" ? p.first > 0.5 : p.kind === "choice" ? p.options[p.first] : p.first;
const plainVariant = (id) => ({ id, values: {}, tint: "#ffffff", material: -1, variation: 0, hidden: [] });
/** Only what can be written down, for links, presets and undo. */
const written = (v) => v && { id: v.id, values: { ...v.values }, tint: v.tint, material: v.material, variation: v.variation, hidden: [...v.hidden] };
const value = (v, p) => {
  const x = v.values[p.key];
  if (x === undefined || (p.kind === "choice" && !p.options.includes(x))) return first(p);
  return p.kind === "number" || p.kind === "count" ? Math.min(Math.max(Number(x) || 0, p.low), p.high) : x;
};
function set(v, p, x) {
  if (x === first(p)) delete v.values[p.key];
  else v.values[p.key] = x;
}

/** Takes anything from a link or a file and keeps what makes sense. */
function understood(raw) {
  const about = entry(raw?.id);
  if (!about) return undefined;
  const v = plainVariant(raw.id);
  for (const p of about.params) {
    const x = raw.values?.[p.key];
    if (x === undefined) continue;
    if (p.kind === "toggle") set(v, p, x === true || x === "true");
    else if (p.kind === "text") set(v, p, String(x));
    else if (p.kind === "choice") p.options.includes(x) && set(v, p, x);
    else if (Number.isFinite(Number(x))) set(v, p, Math.min(Math.max(Number(x), p.low), p.high));
  }
  if (/^#[0-9a-f]{6}$/i.test(raw.tint)) v.tint = raw.tint;
  if (catalogue.materials.some((m) => m.id === Number(raw.material))) v.material = Number(raw.material);
  v.variation = Math.max(0, Math.round(Number(raw.variation) || 0));
  if (Array.isArray(raw.hidden)) v.hidden = raw.hidden.map(String);
  return v;
}

function toHash(v) {
  const words = new URLSearchParams(Object.entries(v.values).map(([k, x]) => [k, typeof x === "number" ? String(Number(x.toFixed(4))) : String(x)]));
  if (v.tint !== "#ffffff") words.set("~tint", v.tint);
  if (v.material >= 0) words.set("~material", v.material);
  if (v.variation) words.set("~variation", v.variation);
  return `#${v.id}${words.size ? `?${words}` : ""}`;
}
function fromHash() {
  const [id, words] = location.hash.slice(1).split(/\?(.*)/s);
  const values = Object.fromEntries(new URLSearchParams(words ?? ""));
  return id ? understood({ id, values, tint: values["~tint"], material: values["~material"] ?? -1, variation: values["~variation"] }) : undefined;
}

// The worker makes models. Only the newest wish of each variant is kept, so a slider never waits for old ones.

const maker = new Worker(new URL("maker.js", import.meta.url), { type: "module" });
let [ticket, underway, ready] = [0, undefined, false];
const wishes = [undefined, undefined];

function wish(slot) {
  wishes[slot] = slots[slot];
  next();
}
function next() {
  if (!ready || underway) return;
  const slot = wishes[active] ? active : wishes.findIndex(Boolean);
  if (slot < 0) return;
  const v = wishes[slot];
  wishes[slot] = undefined;
  const params = entry(v.id).params;
  const values = params.map((p) => {
    const x = value(v, p);
    return p.kind === "choice" ? p.options.indexOf(x) : p.kind === "text" ? 0 : Number(x);
  });
  underway = { ticket: ++ticket, slot, v, slow: setTimeout(() => shell.status(`Making ${entry(v.id).name}…`), 250) };
  maker.postMessage({ ticket, id: v.id, values, texts: params.filter((p) => p.kind === "text").map((p) => value(v, p)) });
}
maker.onerror = (e) => shell.trouble(new Error(`The maker stopped: ${e.message}`));
maker.onmessage = ({ data }) => {
  if (data.catalogue) return learn(data.catalogue);
  if (data.ticket === undefined) return shell.trouble(new Error(data.error));
  const { slot, v, slow } = underway;
  clearTimeout(slow);
  underway = undefined;
  // The variant may have been replaced while it was being made.
  if (slots[slot] === v) {
    if (data.error) {
      shell.trouble(new Error(`${entry(v.id).name} cannot be made with these values, so the last one that worked is still on show.\n${data.error}`));
      shell.status("");
    } else {
      shell.trouble();
      v.made = data.made;
      shell.status(`${entry(v.id).name}: made in ${data.made.took.toFixed(0)} ms`);
      build();
    }
  }
  next();
};

// The scene: the variants side by side, as one model for the renderer.

function build() {
  const shown = (compare ? slots : [current()]).filter((v) => v?.made);
  if (!view?.renderer || !shown.length) return;
  const all = { parts: [], copies: [], hidden: [], lamps: [], mirrors: [], ...nothing(), sides: [] };
  const vertices = new Uint32Array(shown.reduce((n, v) => n + v.made.vertices.length, 0));
  const indices = new Uint32Array(shown.reduce((n, v) => n + v.made.indices.length, 0));
  let [corner, index, x] = [0, 0, 0];
  for (const v of shown) {
    const m = v.made;
    const base = all.parts.length;
    vertices.set(m.vertices, corner * 8);
    for (let i = 0; i < m.indices.length; i++) indices[index + i] = m.indices[i] + corner;
    const box = nothing();
    for (const c of m.copies) widenBy(box, c);
    // The second one stands beside the first, along x.
    const wide = box.high[0] - box.low[0];
    const move = shown.length > 1 ? [x - box.low[0], 0, 0] : [0, 0, 0];
    x += wide + Math.max(wide * 0.18, 0.12);
    const tint = rgb(v.tint);
    for (const p of m.parts) {
      const from = p.from + corner;
      if (v.material >= 0 && p.layer === 0) {
        for (let i = from; i < from + p.vertices; i++) vertices[i * 8 + 6] = (vertices[i * 8 + 6] & ~255) | v.material;
      }
      all.parts.push({ ...p, first: p.first + index, from, owner: v });
    }
    const hidden = new Set(v.hidden);
    const side = { v, ...nothing() };
    for (const c of m.copies) {
      const copy = {
        ...c, part: c.part + base, position: add(c.position, move), low: add(c.low, move), high: add(c.high, move),
        tint: c.tint.map((t, i) => t * tint[i]), seed: (c.seed + v.variation) >>> 0,
      };
      if (hidden.has(m.parts[c.part].key)) continue;
      all.copies.push(copy);
      for (const b of [side, all]) widenBy(b, copy);
    }
    all.lamps.push(...m.lamps.map((l) => [...add(l, move), ...l.slice(3)]));
    all.mirrors.push(...m.mirrors.map((l) => [...add(l, move), ...l.slice(3)]));
    all.sides.push(side);
    corner += m.vertices.length / 8;
    index += m.indices.length;
  }
  scene = Object.assign(all, { vertices, indices });
  if (isNothing(scene)) Object.assign(scene, { low: [-0.5, 0, -0.5], high: [0.5, 1, 0.5] });
  chosen = scene.parts.findIndex((p) => p.owner === current() && p.key === current().chosen);
  if (chosen < 0) chosen = undefined;
  upload();
  tellLook();
  if (fitNext) fit();
  // With one of two still being made, the picture is fitted once more when it is there.
  if (shown.length === (compare ? 2 : 1)) fitNext = false;
  showNumbers();
  showParts();
}

/** Puts the corners where the renderer looks for them. Its groups hold on to the old buffers, so they go too. */
function upload() {
  const { device, renderer } = view;
  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: Math.max(data.byteLength, 32), usage: usage | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  renderer.buffers.model?.destroy();
  renderer.modelIndices?.destroy();
  renderer.buffers.model = buffer(scene.vertices, 0);
  renderer.modelIndices = buffer(scene.indices, GPUBufferUsage.INDEX);
  renderer.groups = new Map();
  view.tell(SHOW, writeTable(scene));
  overlay.show(renderer.buffers.model, renderer.modelIndices, scene);
}

// Camera and light.

const size = () => sub(scene.high, scene.low);
const middle = () => scale(add(scene.low, scene.high), 0.5);

function tellCamera() {
  if (!view?.demo) return;
  const { eye, target, fov, distance } = view.orbit;
  view.tell(CAMERA, new Float32Array([...eye, ...target, fov, Math.min(Math.max(distance * 0.01, 0.002), 0.2)]));
  if (look.follow) tellLook();
}

function tellLook() {
  if (!view?.demo) return;
  const around = (look.turn + (look.follow ? view.orbit.yaw / degrees : 0)) * degrees;
  const flat = Math.cos(look.height * degrees);
  const sun = [Math.sin(around) * flat, Math.sin(look.height * degrees), Math.cos(around) * flat];
  const wide = scene ? length(size()) : 4;
  const person = scene ? [scene.high[0] + 0.6, scene.low[1], middle()[2]] : [0, 0, 0];
  view.tell(LOOK, new Float32Array([
    ...sun, look.sun, look.sky, look.exposure, look.open ? 0 : 0.1 / Math.max(view.orbit.distance, 5.5), Math.min(Math.max(wide * 1.6, 3), 170),
    look.open ? 1 : 0, look.floor ? 1 : 0, scene ? scene.low[1] : 0, look.lamps, look.person ? 1 : 0, ...person,
  ]));
}

/** Comes as close as it can with everything still in the picture. */
function fit(box = scene) {
  if (!box || !view) return;
  const o = view.orbit;
  o.target = scale(add(box.low, box.high), 0.5);
  o.distance = 1;
  const ahead = unit(sub(o.target, o.eye));
  const aspect = view.canvas.clientWidth / Math.max(view.canvas.clientHeight, 1);
  const right = unit([-ahead[2], 0, ahead[0]]);
  const up = [right[1] * ahead[2] - right[2] * ahead[1], right[2] * ahead[0] - right[0] * ahead[2], right[0] * ahead[1] - right[1] * ahead[0]];
  const t = Math.tan(o.fov * degrees / 2) * 0.84;
  o.distance = Math.max(o.nearest, ...corners(box).map((p) => {
    const d = sub(p, o.target);
    return Math.max(Math.abs(dot(d, right)) / (t * aspect), Math.abs(dot(d, up)) / t) - dot(d, ahead);
  }));
  o.onchange();
}

function lookFrom(name) {
  const [yaw, pitch] = VIEWS[name];
  view.orbit.yaw = yaw * degrees;
  view.orbit.pitch = pitch * degrees;
  fit();
}

// What is done to the current variant.

const past = { back: [], ahead: [] };
let settle;
/** Undo works in steps of what somebody did, not of every value that a slider went through. */
function remember() {
  clearTimeout(settle);
  settle = setTimeout(() => {
    const now = JSON.stringify(slots.map(written));
    if (past.now !== undefined && past.now !== now) {
      past.back.push(past.now);
      past.back.splice(0, past.back.length - 100);
      past.ahead = [];
    }
    past.now = now;
  }, 400);
}
function travel(from, to) {
  if (!from.length) return;
  to.push(past.now);
  past.now = from.pop();
  JSON.parse(past.now).forEach((raw, i) => slots[i] = raw ? understood(raw) : undefined);
  if (compare && !slots[1]) setCompare(false);
  slots.forEach((v, i) => v && (compare || i === active) && wish(i));
  showVariant();
}

function changed({ geometry = true } = {}) {
  history.replaceState(null, "", toHash(current()));
  remember();
  if (geometry) wish(active);
  else build();
}

/** Puts a variant on show in the current place. */
function take(v, { link = true, frame = true } = {}) {
  if (!v) return;
  // What was there stays in the picture until the new one is made.
  v.made = undefined;
  slots[active] = v;
  [chosen, measured] = [undefined, []];
  fitNext ||= frame;
  if (link && location.hash !== toHash(v)) history.pushState(null, "", toHash(v));
  remember();
  showVariant();
  wish(active);
}

function setCompare(on, other) {
  compare = on;
  if (on) {
    slots[1 - active] = other ?? slots[1 - active] ?? understood(written(current()));
    wish(1 - active);
  }
  fitNext = true;
  build();
  showVariant();
}
function setActive(slot) {
  if (!compare) return;
  active = slot;
  history.replaceState(null, "", toHash(current()));
  showVariant();
  build();
}
function nearAndFar() {
  const detail = entry(current().id).params.find((p) => p.key === "detail");
  if (!detail) return shell.toast(`${entry(current().id).name} has only one level of detail.`);
  const [near, far] = [detail.options[0], detail.options.at(-1)].map((x) => {
    const v = understood(written(current()));
    set(v, detail, x);
    return v;
  });
  active = 0;
  slots[0] = near;
  wish(0);
  setCompare(true, far);
}

function newSeed() {
  const seed = entry(current().id).params.find((p) => p.key === "seed");
  if (!seed) return shell.toast(`${entry(current().id).name} has no seed.`);
  set(current(), seed, Math.floor(Math.random() * (seed.high + 1)));
  showVariant();
  changed();
}

function hide(keys, only = false) {
  const v = current();
  v.hidden = only ? v.made.parts.map((p) => p.key).filter((k) => !keys.includes(k)) : [...new Set([...v.hidden, ...keys])];
  changed({ geometry: false });
}
const chosenKey = () => chosen !== undefined && scene.parts[chosen].owner === current() ? scene.parts[chosen].key : undefined;
function choosePart(n) {
  const p = scene?.parts[n];
  if (p && p.owner !== current()) setActive(slots.indexOf(p.owner));
  chosen = n;
  current().chosen = p?.key;
  showParts();
}

/** The call that makes the current model, as it would stand in a demo. */
function asBlood() {
  const v = current();
  const { params } = entry(v.id);
  const { code } = v.made;
  const word = (p) => {
    const x = value(v, p);
    if (p.kind === "text") return `"${x.replace(/[\\"]/g, "\\$&").replace(/\$/g, "\\$")}"`;
    if (p.kind === "choice") return /^[A-Z]/.test(x) ? `.${x}` : x;
    if (p.kind === "number") return Number.isInteger(x) ? x.toFixed(1) : String(Number(x.toFixed(4)));
    return String(x);
  };
  const end = params.findIndex((p) => p.key === "detail");
  const fields = (end < 0 ? params : params.slice(0, end)).map((p) => `${p.key}: ${word(p)}`).join(", ");
  return code.replace("*", () => fields).replace(/\{(\w+)\}/g, (whole, key) => {
    const p = params.find((q) => q.key === key);
    return p ? word(p) : whole;
  });
}
async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    shell.toast(`Copied ${what}`);
  } catch {
    // Without the right to use the clipboard, it can still be copied by hand.
    shell.trouble(new Error(text));
  }
}

function savePicture() {
  view.draw();
  const { width, height } = view.canvas;
  const canvas = h("canvas", { width, height });
  const c = canvas.getContext("2d");
  for (const layer of [view.canvas, overlay.canvas, view.top]) if (!layer.hidden && layer.width > 1) c.drawImage(layer, 0, 0, width, height);
  canvas.toBlob((blob) => download(blob, `${current().id}.png`));
}
async function saveGlb() {
  plain ??= plainMaterials(await (await fetch("/shaders.json")).json(), view.shared.materials);
  const names = Object.fromEntries(catalogue.materials.map((m) => [m.id, m.name]));
  const blob = glb(scene, entry(current().id).name, names, plain);
  download(blob, `${current().id}.glb`);
  shell.toast(`Saved ${current().id}.glb, ${(blob.size / 1e6).toFixed(1)} MB. Textures are left out: materials are plain colours.`);
}

// Saved variants.

const presets = () => memory.get("models/presets", []);
function savePreset(name) {
  const list = presets().filter((p) => p.name !== name);
  memory.set("models/presets", [...list, { name, ...written(current()) }]);
  showPresets();
  shell.toast(`Saved “${name}”`);
}
const exportPresets = () => download(new Blob([JSON.stringify({ kind: "models", presets: presets() }, null, 2)], { type: "application/json" }), "models.json");
const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
  try {
    const data = JSON.parse(await file.files[0].text());
    const good = (data.kind === "models" && Array.isArray(data.presets) ? data.presets : [])
      .map((p) => ({ v: understood(p), name: String(p.name ?? p.id).slice(0, 80) })).filter((p) => p.v);
    if (!good.length) throw new Error("there are no models in it that this page knows");
    const names = new Set(good.map((p) => p.name));
    memory.set("models/presets", [...presets().filter((p) => !names.has(p.name)), ...good.map((p) => ({ name: p.name, ...written(p.v) }))]);
    showPresets();
    shell.toast(`Added ${good.length} saved ${good.length === 1 ? "model" : "models"}`);
  } catch (error) {
    shell.toast(`${file.files[0]?.name}: ${error.message}`, "bad");
  }
  file.value = "";
} });

// Window.

const flip = (object, key, then = () => {}) => () => {
  object[key] = !object[key];
  refresh();
  then();
};
const setWire = flip(inspect, "wire"), setTurn = flip(turntable, "on"), setFloor = flip(look, "floor", tellLook), setPerson = flip(look, "person", tellLook);
const setBox = flip(inspect, "box");
const setMeasure = () => {
  measuring = !measuring;
  [measured, hovered] = [[], undefined];
  if (view) view.canvas.parentElement.dataset.tool = measuring ? "measure" : "";
  refresh();
};
const waiting = () => !scene;

const shell = createShell({
  app: "models",
  menus: [
    { label: "File", items: [
      { label: "Save picture", keys: "mod+s", run: savePicture, disabled: waiting },
      { label: "Export GLB", keys: "mod+e", run: saveGlb, disabled: waiting },
      "-",
      { label: "Copy as Blood", keys: "mod+shift+c", run: () => copy(asBlood(), "the call in Blood"), disabled: waiting },
      { label: "Copy link", run: () => copy(location.href, "the link"), disabled: waiting },
      "-",
      { label: "Export saved models", run: exportPresets, disabled: () => !presets().length },
      { label: "Import saved models", run: () => file.click() },
    ] },
    { label: "Edit", items: [
      { label: "Undo", keys: "mod+z", run: () => travel(past.back, past.ahead), disabled: () => !past.back.length },
      { label: "Redo", keys: "mod+shift+z", run: () => travel(past.ahead, past.back), disabled: () => !past.ahead.length },
      "-",
      { label: "Another seed", keys: "r", run: newSeed, disabled: waiting },
      { label: "Back to the first values", run: () => take(plainVariant(current().id), { frame: false }), disabled: waiting },
    ] },
    { label: "View", items: [
      { label: "Fit in the picture", keys: "f", run: () => fit(), disabled: waiting },
      { label: "Fit the chosen part", keys: "shift+f", run: () => fit(partBox()), disabled: () => chosen === undefined },
      "-",
      ...Object.keys(VIEWS).map((name, i) => ({ label: name, keys: String((i + 1) % 10), run: () => lookFrom(name), disabled: waiting })),
      "-",
      { label: "Turntable", keys: "t", run: setTurn, checked: () => turntable.on },
      { label: "Floor grid", keys: "g", run: setFloor, checked: () => look.floor },
      { label: "Mannequin", keys: "p", run: setPerson, checked: () => look.person },
    ] },
    { label: "Inspect", items: [
      { label: "Wireframe", keys: "w", run: setWire, checked: () => inspect.wire },
      { label: "Box and size", keys: "b", run: setBox, checked: () => inspect.box },
      { label: "Measure", keys: "m", run: setMeasure, checked: () => measuring },
      "-",
      ...PAINTS.map(([id, label]) => ({ label, run: () => (inspect.paint = Number(id), refresh()), checked: () => inspect.paint === Number(id) })),
      "-",
      { label: "Hide the chosen part", keys: "h", run: () => hide([chosenKey()]), disabled: () => !chosenKey() },
      { label: "Show only the chosen part", keys: "i", run: () => hide([chosenKey()], true), disabled: () => !chosenKey() },
      { label: "Show every part", keys: "shift+h", run: () => (current().hidden = [], changed({ geometry: false })), disabled: () => !current()?.hidden.length },
    ] },
    { label: "Compare", items: [
      { label: "Two side by side", keys: "c", run: () => setCompare(!compare), checked: () => compare, disabled: waiting },
      { label: "Near against Far", keys: "d", run: nearAndFar, disabled: waiting },
      { label: "Work on the other one", keys: "x", run: () => setActive(1 - active), disabled: () => !compare },
    ] },
  ],
});
document.head.append(h("link", { rel: "stylesheet", href: "models.css" }));
document.body.append(file);

const models = controls.list(shell.left, { search: "Search models", choose: (item) => take(plainVariant(item.id)) });

const T = shell.toolbar;
const which = controls.choice(T, { options: SLOTS, value: "A", change: (s) => setActive(SLOTS.indexOf(s)) });
which.el.setAttribute("aria-label", "Variant to work on");
const bar = {};
const tool = (name, label, run) => bar[name] = controls.button(T, { label, run });
tool("compare", "Compare", () => setCompare(!compare));
tool("far", "Near and Far", nearAndFar);
T.append(h("span.gap"));
tool("fit", "Fit", () => fit());
for (const name of ["Front", "Right", "Top", "Perspective"]) tool(name, name, () => lookFrom(name));
tool("turn", "Turntable", setTurn);
T.append(h("span.gap"));
tool("wire", "Wireframe", setWire);
tool("box", "Size", setBox);
tool("measure", "Measure", setMeasure);
const paints = controls.select(T, { options: PAINTS, value: inspect.paint, change: (x) => (inspect.paint = Number(x), refresh()) });
paints.el.querySelector("select").setAttribute("aria-label", "Colours");

const R = shell.right;
const paramsBody = controls.section(R, "Parameters", { key: "models/params" });
const materialBody = controls.section(R, "Material", { key: "models/material", open: false });
const lightBody = controls.section(R, "Light and stage", { key: "models/light" });
const cameraBody = controls.section(R, "Camera", { key: "models/camera", open: false });
const numbersBody = controls.section(R, "Numbers", { key: "models/numbers" });
const partsBody = controls.section(R, "Parts", { key: "models/parts" });
const savedBody = controls.section(R, "Saved", { key: "models/saved" });

const tint = controls.color(materialBody, { label: "Tint", value: "#ffffff", change: (x) => (current().tint = x, changed({ geometry: false })) });
const material = controls.select(materialBody, { label: "Material", options: [["-1", "As made"]], value: "-1", change: (x) => (current().material = Number(x), changed({ geometry: false })) });
const variation = controls.slider(materialBody, { label: "Variation", min: 0, max: 50, step: 1, value: 0, change: (x) => (current().variation = x, changed({ geometry: false })) });

const lookControls = {};
lookControls.name = controls.select(lightBody, { label: "Light", options: [...Object.keys(LOOKS), "Own"], change: (name) => {
  Object.assign(look, LOOKS[name], { name });
  refresh();
  tellLook();
} });
const light = (key, label, min, max, step) => lookControls[key] = controls.slider(lightBody, { label, min, max, step, value: look[key], change: (x) => {
  look[key] = x;
  look.name = "Own";
  lookControls.name.set("Own");
  tellLook();
} });
light("turn", "Sun direction", -180, 180, 1);
light("height", "Sun height", 0, 90, 1);
light("sun", "Sun strength", 0, 4, 0.01);
light("sky", "Sky strength", 0, 1.5, 0.01);
light("exposure", "Exposure", 0.1, 8, 0.01);
light("lamps", "Lamps", 0, 5, 0.05);
const lightToggle = (key, label) => lookControls[key] = controls.toggle(lightBody, { label, value: look[key], change: (x) => (look[key] = x, refresh(), tellLook()) });
lightToggle("open", "Open sky");
lightToggle("follow", "Sun follows the camera");
lightToggle("floor", "Floor grid");
lightToggle("person", "Mannequin");

const fov = controls.slider(cameraBody, { label: "Field of view", min: 3, max: 100, step: 1, value: kept.camera?.fov ?? 40, change: (x) => {
  if (!view) return;
  // The same part of the model stays in the picture.
  const o = view.orbit;
  o.distance = Math.min(Math.max(o.distance * Math.tan(o.fov * degrees / 2) / Math.tan(x * degrees / 2), o.nearest), o.farthest);
  o.fov = x;
  o.onchange();
} });
controls.slider(cameraBody, { label: "Turntable speed", min: -90, max: 90, step: 1, value: turntable.speed, change: (x) => turntable.speed = x });
const where = controls.readout(cameraBody, "Eye");
const cameraToggle = (key, label) => bar[`${key} toggle`] = controls.toggle(cameraBody, { label, value: inspect[key], change: (x) => inspect[key] = x });
cameraToggle("sizes", "Sizes on the box");
cameraToggle("axes", "Axes in the corner");

const said = Object.fromEntries(["Metres", "Triangles", "Drawn now", "Before copies", "Vertices", "Parts", "Copies", "Layers", "Biggest part"]
  .map((label) => [label, controls.readout(numbersBody, label)]));
const warning = h("div.warn", { hidden: true, role: "status" });
numbersBody.append(warning);

const partButtons = controls.buttons(partsBody);
const hideButton = controls.button(partButtons, { label: "Hide", run: () => chosenKey() && hide([chosenKey()]) });
const onlyButton = controls.button(partButtons, { label: "Show only this", run: () => chosenKey() && hide([chosenKey()], true) });
const allButton = controls.button(partButtons, { label: "Show all", run: () => (current().hidden = [], changed({ geometry: false })) });
const partList = h("ul.parts");
partsBody.append(partList);

const presetName = h("input", { type: "text", placeholder: "Name", "aria-label": "Name to save as", onkeydown: (e) => e.key === "Enter" && savePreset(presetName.value.trim() || entry(current().id).name) });
const savedList = h("ul.saved");
savedBody.append(h("div.slide", {}, presetName, h("button.button", { onclick: () => savePreset(presetName.value.trim() || entry(current().id).name) }, "Save")), savedList);
const savedButtons = controls.buttons(savedBody);
controls.button(savedButtons, { label: "Export", run: exportPresets });
controls.button(savedButtons, { label: "Import", run: () => file.click() });

/** Brings buttons and light controls in step with what is set. */
function refresh() {
  bar.compare.on(compare);
  bar.turn.on(turntable.on);
  bar.wire.on(inspect.wire);
  bar.box.on(inspect.box);
  bar.measure.on(measuring);
  paints.set(inspect.paint);
  which.el.hidden = !compare;
  which.set(SLOTS[active]);
  for (const [key, control] of Object.entries(lookControls)) control.set(look[key]);
}

function showVariant() {
  const v = current();
  if (!v || !catalogue) return;
  const about = entry(v.id);
  models.set(v.id);
  document.title = `${about.name} · Models · Workbench`;
  paramsBody.replaceChildren(h("div.about-model", {}, h("strong", {}, about.name), compare && h("span", {}, SLOTS[active])));
  const rows = [];
  // Some parameters only count with another one, such as the lid of one kind of bin.
  const sift = () => {
    for (const { p, el } of rows) {
      const [key, wanted] = p.when.split("=");
      el.hidden = Boolean(p.when) && String(value(v, about.params.find((q) => q.key === key))) !== wanted;
    }
  };
  for (const p of about.params) {
    const change = (x) => (set(v, p, x), sift(), changed());
    const common = { label: human(p.key), value: value(v, p), change };
    let el;
    if (p.kind === "toggle") el = controls.toggle(paramsBody, common).el;
    else if (p.kind === "choice") el = controls.select(paramsBody, { ...common, options: p.options.map((o) => [o, spoken(o)]) }).el;
    else if (p.kind === "text") {
      const input = h("input", { type: "text", value: common.value, maxLength: 40, "aria-label": common.label, oninput: () => change(input.value) });
      el = h("div.row", {}, h("span.name", {}, common.label), input);
      paramsBody.append(el);
    } else {
      const s = controls.slider(paramsBody, { ...common, value: first(p), min: p.low, max: p.high, step: p.step });
      s.set(common.value);
      el = s.el;
    }
    rows.push({ p, el });
  }
  sift();
  if (!about.params.length) paramsBody.append(h("div.empty", {}, "It always comes out the same."));
  const row = controls.buttons(paramsBody);
  if (about.params.length) controls.button(row, { label: "First values", run: () => take(plainVariant(v.id), { frame: false }) });
  if (about.params.some((p) => p.key === "seed")) controls.button(row, { label: "Another seed", run: newSeed });
  controls.button(row, { label: "Copy as Blood", run: () => copy(asBlood(), "the call in Blood") });
  tint.set(v.tint);
  material.set(v.material);
  variation.set(v.variation);
  refresh();
}

function showNumbers() {
  const v = current();
  const side = scene.sides.find((s) => s.v === v);
  const m = v.made;
  if (!m || !side) return;
  const box = isNothing(side) ? { low: [0, 0, 0], high: [0, 0, 0] } : side;
  const s = sub(box.high, box.low);
  const triangles = (p) => p.count / 3;
  const biggest = m.parts.reduce((a, b) => triangles(b) > triangles(a) ? b : a, m.parts[0]);
  said.Metres.set(s.map((x) => x.toFixed(3)).join(" × "));
  said.Triangles.set(many(m.copies.reduce((n, c) => n + triangles(m.parts[c.part]), 0)));
  said["Before copies"].set(many(m.indices.length / 3));
  said.Vertices.set(many(m.vertices.length / 8));
  said.Parts.set(many(m.parts.length));
  said.Copies.set(many(m.copies.length));
  said.Layers.set(LAYERS.map((name, i) => [name, m.parts.filter((p) => p.layer === i).length]).filter(([, n]) => n).map(([name, n]) => `${n} ${name.toLowerCase()}`).join(", "));
  said["Biggest part"].set(biggest ? `${biggest.key}, ${many(triangles(biggest))}` : "none");
  const heavy = m.parts.filter((p) => triangles(p) > BUDGET);
  const all = m.indices.length / 3;
  warning.hidden = !heavy.length && (entry(v.id).whole || all <= BUDGET);
  warning.textContent = heavy.length
    ? `${heavy.length === 1 ? `${heavy[0].key} has` : `${heavy.length} parts have`} more than the ${many(BUDGET)} triangles that docs/buildings.md allows for a part near the player.`
    : `All parts together have more than ${many(BUDGET)} triangles, the budget in docs/buildings.md for one part near the player.`;
}

function showParts() {
  const v = current();
  if (!v?.made) return;
  const hidden = new Set(v.hidden);
  const start = scene.parts.findIndex((p) => p.owner === v);
  // What the model does not use, such as other levels of detail, comes last.
  const order = v.made.parts.map((p, i) => ({ p, n: start + i })).sort((a, b) => !a.p.copies - !b.p.copies);
  partList.replaceChildren(...order.map(({ p, n }) => {
    const box = h("input", { type: "checkbox", checked: !hidden.has(p.key), title: "Shown", "aria-label": `Show ${p.key}`, onclick: (e) => e.stopPropagation(), onchange: () => {
      v.hidden = box.checked ? v.hidden.filter((k) => k !== p.key) : [...v.hidden, p.key];
      changed({ geometry: false });
    } });
    const li = h(
      "li", { title: `${p.materials.map((m) => catalogue.materials.find((x) => x.id === m)?.name ?? m).join(", ")}`, onclick: () => choosePart(chosen === n ? undefined : n) },
      box, h("span.name", {}, p.key), p.layer > 0 && h("span.note", {}, LAYERS[p.layer]), p.copies !== 1 && h("span.note", {}, p.copies ? `× ${p.copies}` : "unused"),
      h(p.count / 3 > BUDGET ? "span.note.over" : "span.note", {}, many(p.count / 3)),
    );
    li.classList.toggle("on", chosen === n);
    li.classList.toggle("off", hidden.has(p.key));
    li.oncontextmenu = (e) => (choosePart(n), partMenu(e));
    return li;
  }));
  const row = partList.querySelector(".on");
  if (row) partList.scrollTop = row.offsetTop - partList.offsetTop - partList.clientHeight / 2;
  hideButton.el.disabled = onlyButton.el.disabled = chosenKey() === undefined;
  allButton.el.disabled = !v.hidden.length;
}
const partMenu = (e) => shell.menuAt(e, [
  { label: "Hide", keys: "h", run: () => hide([chosenKey()]) },
  { label: "Show only this", keys: "i", run: () => hide([chosenKey()], true) },
  { label: "Fit in the picture", keys: "shift+f", run: () => fit(partBox()) },
  "-",
  { label: "Show every part", run: () => (current().hidden = [], changed({ geometry: false })), disabled: () => !current().hidden.length },
]);

function showPresets() {
  const list = presets();
  savedList.replaceChildren(...list.map((p) => {
    const load = () => entry(p.id) ? take(understood(p)) : shell.toast(`There is no model called ${p.id} any more.`, "bad");
    const remove = () => {
      memory.set("models/presets", presets().filter((q) => q.name !== p.name));
      showPresets();
    };
    const li = h("li", {}, h("button.button", { onclick: load, title: p.name }, p.name, h("small", {}, entry(p.id)?.name ?? p.id)), h("button.button", { onclick: remove, title: `Delete ${p.name}` }, "Delete"));
    li.oncontextmenu = (e) => shell.menuAt(e, [
      { label: "Open", run: load },
      { label: "Compare with it", run: () => entry(p.id) && setCompare(true, understood(p)) },
      { label: "Delete", run: remove },
    ]);
    return li;
  }));
}

// Drawing on top.

const css = getComputedStyle(document.documentElement);
const ink = Object.fromEntries(["x", "y", "z", "accent", "ink"].map((n) => [n, css.getPropertyValue(`--${n}`)]));

function stroke(c, points, color, width = 1, dash = []) {
  const p = points.map((q) => view.project(q));
  if (p.some((q) => !q)) return;
  c.beginPath();
  for (const q of p) c.lineTo(...q);
  c.setLineDash(dash);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
  c.setLineDash([]);
}
function label(c, at, text, color) {
  const p = view.project(at);
  if (!p) return;
  const [w, t] = [view.canvas.clientWidth, view.canvas.clientHeight];
  // What is far outside the picture gets no label at its edge.
  if (p[0] < -30 || p[1] < -30 || p[0] > w + 30 || p[1] > t + 30) return;
  c.font = "12px ui-monospace, Menlo, monospace";
  c.textAlign = "center";
  c.textBaseline = "middle";
  const wide = c.measureText(text).width + 12;
  const [x, y] = [Math.min(Math.max(p[0], wide / 2 + 2), w - wide / 2 - 2), Math.min(Math.max(p[1], 12), t - 12)];
  c.fillStyle = "#161618d9";
  c.beginPath();
  c.roundRect(x - wide / 2, y - 10, wide, 20, 4);
  c.fill();
  c.fillStyle = color;
  c.fillText(text, x, y + 0.5);
}

function drawBox(c, box) {
  const at = corners(box);
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) stroke(c, [at[i], at[i | bit]], "#ffffff55");
  if (!inspect.sizes) return;
  const s = sub(box.high, box.low);
  const eye = view.orbit.eye;
  const off = length(s) * 0.05;
  // Width and depth lie on the floor on the sides nearest to the eye, height stands on the corner that is most to one side.
  const front = eye[2] > (box.low[2] + box.high[2]) / 2 ? [box.high[2], 1] : [box.low[2], -1];
  const side = eye[0] > (box.low[0] + box.high[0]) / 2 ? [box.high[0], 1] : [box.low[0], -1];
  const y = box.low[1];
  const measure = (a, b, out, axis, long) => {
    if (long < 1e-4) return;
    const [p, q] = [add(a, scale(out, off)), add(b, scale(out, off))];
    for (const [from, to] of [[a, p], [b, q]]) stroke(c, [from, add(to, scale(out, off * 0.25))], "#ffffff40");
    stroke(c, [p, q], ink[axis], 1.5);
    label(c, scale(add(p, q), 0.5), metres(long), ink[axis]);
  };
  measure([box.low[0], y, front[0]], [box.high[0], y, front[0]], [0, 0, front[1]], "x", s[0]);
  measure([side[0], y, box.low[2]], [side[0], y, box.high[2]], [side[1], 0, 0], "z", s[2]);
  const far = [-side[1] > 0 ? box.high[0] : box.low[0], front[0]];
  measure([far[0], box.low[1], far[1]], [far[0], box.high[1], far[1]], [-side[1], 0, 0], "y", s[1]);
}

function drawAxes(c) {
  const m = view.packet.view;
  const [x, y] = [38, view.canvas.clientHeight - 38];
  c.font = "11px ui-monospace, Menlo, monospace";
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (const [i, name] of ["x", "y", "z"].entries()) {
    const [dx, dy] = [m[i * 4] * 24, -m[i * 4 + 1] * 24];
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + dx, y + dy);
    c.strokeStyle = c.fillStyle = ink[name];
    c.lineWidth = 2;
    c.stroke();
    c.fillText(name.toUpperCase(), x + dx * 1.35, y + dy * 1.35);
  }
}

function dotAt(c, at, color) {
  const p = view.project(at);
  if (!p) return;
  c.beginPath();
  c.arc(...p, 4, 0, 7);
  c.fillStyle = color;
  c.fill();
  c.strokeStyle = "#000";
  c.lineWidth = 1;
  c.stroke();
}

function drawTop(c, packet) {
  if (!scene) return;
  const part = chosen === undefined ? undefined : chosen;
  overlay.draw({ matrix: view.matrix, eye: packet.eye, paint: inspect.paint, wire: inspect.wire, chosen: part });
  if (inspect.box) {
    const one = partBox();
    const boxes = one ? [one] : scene.sides;
    for (const b of boxes) if (b && !isNothing(b)) drawBox(c, b);
  }
  if (compare) scene.sides.forEach((s) => !isNothing(s) && label(c, [(s.low[0] + s.high[0]) / 2, s.high[1], (s.low[2] + s.high[2]) / 2], SLOTS[slots.indexOf(s.v)] ?? "", s.v === current() ? ink.accent : ink.ink));
  if (inspect.axes) drawAxes(c);
  if (measuring) {
    const points = measured.length === 1 && hovered ? [measured[0], hovered] : measured;
    if (points.length === 2) {
      const [a, b] = points;
      const d = sub(b, a);
      // The way along each axis, one after the other.
      const [p, q] = [[b[0], a[1], a[2]], [b[0], a[1], b[2]]];
      stroke(c, [a, p], ink.x, 1, [4, 3]);
      stroke(c, [p, q], ink.z, 1, [4, 3]);
      stroke(c, [q, b], ink.y, 1, [4, 3]);
      stroke(c, [a, b], ink.accent, 2);
      label(c, scale(add(a, b), 0.5), `${metres(length(d))}   x ${metres(Math.abs(d[0]))}  y ${metres(Math.abs(d[1]))}  z ${metres(Math.abs(d[2]))}`, ink.accent);
    }
    for (const p of measured) dotAt(c, p, ink.accent);
    if (hovered && measured.length < 2) dotAt(c, hovered, "#fff");
  }
  shell.numbers(`${many(packet.modelTriangles())} triangles drawn   ${view.stats.fps.toFixed(0)} fps`);
  said["Drawn now"].set(many(packet.modelTriangles()));
  where.set(view.orbit.eye.map((x) => x.toFixed(2)).join("  "));
}

function partBox() {
  if (chosen === undefined) return undefined;
  const box = nothing();
  for (const c of scene.copies) if (c.part === chosen) widenBy(box, c);
  return isNothing(box) ? undefined : box;
}

// Clicks in the view: choose a part, or a point to measure from.

function under(e) {
  const r = view.canvas.getBoundingClientRect();
  const [x, y] = [e.clientX - r.left, e.clientY - r.top];
  const ray = (px, py) => through(view.orbit, px / r.width * 2 - 1, 1 - py / r.height * 2, r.width / r.height);
  let found = scene && hit(scene, view.orbit.eye, ray(x, y));
  // Just beside an edge is close enough to measure from it.
  for (let i = 0; measuring && scene && !found && i < 8; i++) {
    found = hit(scene, view.orbit.eye, ray(x + Math.cos(i * Math.PI / 4) * 8, y + Math.sin(i * Math.PI / 4) * 8));
  }
  if (!found) return undefined;
  // A corner close to the pointer wins over a point in the middle of a face.
  let [best, point] = [14, found.point];
  for (const p of found.corners) {
    const s = view.project(p);
    const away = s ? Math.hypot(s[0] - x, s[1] - y) : Infinity;
    if (away < best) [best, point] = [away, p];
  }
  return { ...found, snapped: point };
}

function listen() {
  const { canvas } = view;
  let [down, asked] = [undefined, false];
  canvas.addEventListener("pointerdown", (e) => down = [e.clientX, e.clientY, e.button]);
  canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || !scene) return;
    const found = under(e);
    if (down[2] === 0 && measuring) {
      if (found) measured = measured.length === 2 ? [found.snapped] : [...measured, found.snapped];
      if (measured.length === 2) shell.status(`Distance ${metres(length(sub(measured[1], measured[0])))}`);
    } else if (down[2] === 0) choosePart(found?.copy.part);
    else if (down[2] === 2 && found) {
      choosePart(found.copy.part);
      partMenu(e);
    }
    down = undefined;
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointermove", (e) => {
    if (!measuring || e.buttons || asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      hovered = under(e)?.snapped;
    });
  });
  canvas.addEventListener("dblclick", (e) => {
    const found = !measuring && under(e);
    if (!found) return;
    view.orbit.target = found.point;
    view.orbit.onchange();
  });
}

// Start, and start again when someone saves a file.

function learn(fresh) {
  catalogue = fresh;
  memory.set("models/catalogue", fresh);
  fillList();
  ready = true;
  // Values that the new code no longer knows fall away.
  slots.forEach((v, i) => {
    if (!v) return;
    const made = v.made;
    slots[i] = understood(written(v)) ?? plainVariant(fresh.models[0].id);
    Object.assign(slots[i], { made, chosen: v.chosen });
  });
  slots[0] ??= fromHash() ?? understood(kept.slots?.[0]) ?? plainVariant("window");
  if (compare) slots[1] ??= understood(kept.slots?.[1]) ?? understood(written(slots[0]));
  if (toHash(current()) !== toHash(understood(kept.slots?.[0]) ?? current())) fitNext = true;
  history.replaceState(null, "", toHash(current()));
  remember();
  showVariant();
  showPresets();
  wish(0);
  if (compare) wish(1);
}
function fillList() {
  models.fill(catalogue.models.map((m) => ({ id: m.id, label: m.name, heading: m.group, note: m.params.length ? String(m.params.length) : "" })));
  material.fill([["-1", "As made"], ...catalogue.materials.map((m) => [String(m.id), spoken(m.name)])]);
}

async function loadMaker() {
  const built = await fetch(`/build/${LAB}`, { method: "POST" });
  if (!built.ok) throw new Error(await built.text());
  ready = false;
  if (underway) clearTimeout(underway.slow);
  underway = undefined;
  const wasm = await (await fetch(`/wasm/${LAB}.wasm`, { cache: "no-store" })).arrayBuffer();
  maker.postMessage({ wasm }, [wasm]);
}

async function openView() {
  if (!await view.open(LAB)) return;
  tellCamera();
  tellLook();
  build();
}

function saveSession() {
  const o = view?.orbit;
  memory.set("models/session", {
    look, inspect, turntable, compare, slots: slots.map(written),
    camera: o ? { target: o.target, yaw: o.yaw, pitch: o.pitch, distance: o.distance, fov: o.fov } : kept.camera,
  });
}
addEventListener("pagehide", saveSession);
addEventListener("popstate", () => {
  const v = catalogue && fromHash();
  if (v && toHash(v) !== toHash(current())) take(v, { link: false });
});

refresh();
catalogue = memory.get("models/catalogue");
if (catalogue) {
  fillList();
  models.set(fromHash()?.id ?? kept.slots?.[0]?.id ?? "window");
}
shell.status("Building the lab…");
const makerLoaded = loadMaker().then(() => shell.status("Loading textures…"));
makerLoaded.catch((error) => shell.trouble(error));

let changing;
onChanges((kind, place) => {
  if (!["models", "shell", "engine"].includes(place)) return;
  if (kind === "page") {
    saveSession();
    return location.reload();
  }
  // One save can touch several files.
  clearTimeout(changing);
  changing = setTimeout(async () => {
    shell.status("Building again…");
    try {
      if (kind === "code") await loadMaker();
      if (view) await openView();
      plain = undefined;
      shell.trouble();
      shell.status("Up to date with the code");
    } catch (error) {
      shell.trouble(error);
      shell.status("The last version that worked is still on show");
    }
  }, 150);
});

shell.busy("Loading textures…");
try {
  view = await Viewport.create(shell.view);
  const canvas = h("canvas.overlay", { "aria-hidden": "true", hidden: true });
  view.top.before(canvas);
  overlay = new Inspect(view.device, canvas);
  view.onerror = (error) => shell.trouble(error);
  Object.assign(view.orbit, { farthest: 5000, nearest: 0.02 }, kept.camera);
  view.orbit.onchange = tellCamera;
  view.onoverlay = drawTop;
  view.onbefore = () => {
    if (!turntable.on || !scene) return;
    view.orbit.yaw += turntable.speed * degrees / 60;
    tellCamera();
  };
  listen();
  await makerLoaded;
  shell.busy("Opening the lab…");
  await openView();
  shell.busy();
} catch (error) {
  shell.busy();
  shell.trouble(error);
}
/** For trying things from the console. */
window.models = { get view() { return view; }, get scene() { return scene; }, get slots() { return slots; }, take, fit, asBlood, glb: () => glb(scene, "test", {}, plain ?? new Map()) };
