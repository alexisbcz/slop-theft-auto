// Runs any demo: time, camera, input and what is inside the picture. The physics lab adds experiments of its own, see lab.js.
import * as ui from "/bench/shell/controls.js";
import { h, memory } from "/bench/shell/dom.js";
import { createShell } from "/bench/shell/shell.js";
import { download, onChanges, Viewport } from "/bench/shell/viewport.js";
import { TELL } from "/engine/host_web/demo.js";
import { EXPERIMENTS, Lab } from "./lab.js";
import * as over from "./overlays.js";
import { Run } from "./run.js";
import { createTimeline } from "./timeline.js";

const LAB = "demos_lab";
const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4];
const shows = memory.get("demos/shows", { shapes: false, bones: false, axes: false, words: true });
let view, run, lab, timeline, open, chosen, skeleton, banner;
let mode = "watch";
let recording = false;
let seed = 1;

const ready = () => Boolean(view?.demo);
const isLab = () => open?.startsWith("lab/");
const no = () => !ready();
const item = (label, keys, act, more = {}) => ({ label, keys, run: act, disabled: no, ...more });
const pause = () => {
  view.playing = false;
};

const shell = createShell({
  app: "demos",
  dock: true,
  menus: [
    {
      label: "Demo",
      items: [
        item("Start again", "mod+shift+k", () => restart()),
        item("Open the demo's own menu", undefined, () => ownMenu(), { disabled: () => no() || isLab() }),
        "-",
        item("Record input", "mod+shift+e", () => record(), { checked: () => recording, disabled: () => no() || isLab() }),
        item("Replay from the start", "mod+shift+p", () => replay(), { disabled: () => no() || !run.length }),
        item("Save the run as a file", "mod+s", () => exportRun(), { disabled: () => no() || !run.length }),
        item("Open a run from a file", "mod+o", () => importRun()),
        "-",
        item("Save picture", "mod+shift+s", () => savePicture()),
      ],
    },
    {
      label: "Time",
      items: [
        item("Play or pause", "space", () => playPause(), { checked: () => view?.playing }),
        item("One tick ahead", ".", () => step(1)),
        item("Ten ticks ahead", "shift+arrowright", () => step(10)),
        item("One tick back", ",", () => step(-1)),
        item("Ten ticks back", "shift+arrowleft", () => step(-10)),
        "-",
        item("Go to the start", "home", () => run.seek(0)),
        item("Go to the end", "end", () => run.seek(run.length)),
        item("Forget what follows", undefined, () => cut(), { disabled: () => no() || run.tick >= run.length }),
        "-",
        item("Slower", "x", () => faster(-1)),
        item("Faster", "v", () => faster(1)),
        item("Real time", "1", () => setSpeed(1), { checked: () => view?.speed === 1 }),
      ],
    },
    {
      label: "View",
      items: [
        item("Watch through the demo's camera", "w", () => setMode("watch"), { checked: () => mode === "watch" }),
        item("Look around freely", "l", () => setMode("look"), { checked: () => mode === "look" }),
        item("Play with keys and mouse", "p", () => setMode("play"), { checked: () => mode === "play", disabled: () => no() || isLab() }),
        item("Free camera back to the demo's", "c", () => home(), { disabled: () => mode !== "look" }),
        "-",
        ...[["shapes", "Shape boxes", "b"], ["bones", "Skeletons", "k"], ["axes", "Axes", "a"], ["words", "The demo's words", "t"]].map(([name, label, key]) =>
          item(label, key, () => setShow(name, !shows[name]), { checked: () => shows[name] })),
      ],
    },
    {
      label: "Lab",
      items: [["Drop a box", "n", () => lab.drop(0)], ["Drop a ball", "m", () => lab.drop(1)], ["Throw a ball", "f", () => lab.throwBall()],
        ["Remove the chosen thing", "backspace", () => lab.remove()]].map(([label, keys, act]) => item(label, keys, act, { disabled: () => no() || !isLab() })),
    },
  ],
});

// Toolbar.
const group = () => shell.toolbar.appendChild(h("div.group"));
const time = group();
ui.button(time, { label: "Go to the start (Home)", icon: "back", run: () => ready() && run.seek(0) });
const playButton = ui.button(time, { label: "Play or pause (Space)", icon: "pause", run: () => playPause() });
ui.button(time, { label: "One tick ahead (.)", icon: "step", run: () => ready() && step(1) });
ui.button(time, { label: "Ten ticks ahead (Shift →)", words: true, run: () => ready() && step(10) }).el.textContent = "+10";
ui.button(time, { label: "Start again", icon: "restart", run: () => ready() && restart() });
const speedButton = h("button.button.speed", {
  title: "Speed",
  onclick: () => {
    const { left, bottom } = speedButton.getBoundingClientRect();
    shell.menuAt({ preventDefault() {}, clientX: left, clientY: bottom + 4 }, SPEEDS.map((s) => ({ label: `${s}×`, checked: () => view.speed === s, run: () => setSpeed(s) })));
  },
}, "1×");
shell.toolbar.append(speedButton, h("span.gap"));
const modes = ui.choice(shell.toolbar, { options: [["watch", "Watch"], ["look", "Look"], ["play", "Play"]], value: "watch", change: (m) => setMode(m) });
shell.toolbar.append(h("span.gap"));
const recordButton = ui.button(shell.toolbar, { label: "Record input", icon: "record", words: true, run: () => ready() && record() });
ui.button(shell.toolbar, { label: "Save picture", icon: "camera", run: () => ready() && savePicture() });

// Left sidebar.
const list = ui.list(shell.left, { search: "Find a demo", choose: ({ id }) => id !== open && (location.hash = id) });
const labItems = EXPERIMENTS.map((e) => ({ id: `lab/${e.id}`, label: e.label, about: e.about, heading: "Physics lab" }));
list.fill(labItems);
fetch("/demos.json").then((r) => r.json()).then((demos) => {
  list.fill([...demos.map((d) => ({ id: d.name, label: d.name, about: d.about, picture: d.picture, heading: "Demos" })), ...labItems]);
  list.set(undefined);
  list.set(wanted());
}).catch((e) => shell.trouble(e));

// Right sidebar. The part for the lab changes with the experiment.
const labPart = h("div");
shell.right.append(labPart);
const timePart = ui.section(shell.right, "Time", { key: "demos/time" });
const speedSlider = ui.slider(timePart, { label: "Speed", min: 0.05, max: 4, value: 1, change: (x) => setSpeed(x) });
const seedInput = h("input", { type: "number", min: "0", step: "1", value: "1", id: "seed", onchange: () => setSeed(Number(seedInput.value)) });
timePart.append(h("div.row", {}, h("label", { for: "seed" }, "Seed"), seedInput));

const showPart = ui.section(shell.right, "Show", { key: "demos/show" });
const showToggles = Object.fromEntries([["shapes", "Shape boxes"], ["bones", "Skeletons"], ["axes", "Axes at zero"], ["words", "The demo's words"]]
  .map(([name, label]) => [name, ui.toggle(showPart, { label, value: shows[name], change: (x) => setShow(name, x) })]));
const quality = ui.slider(showPart, { label: "Picture size", min: 0.25, max: 1, step: 0.05, value: memory.get("demos/quality", 1), change: (x) => memory.set("demos/quality", x) });

const pickPart = ui.section(shell.right, "Chosen shape", { key: "demos/shape" });
const pickHint = h("div.hint", {}, "Click a shape in the picture. Detailed models are not shapes and cannot be chosen.");
pickPart.append(pickHint);
const pickReads = Object.fromEntries(["Number", "Centre", "Outer size", "Rounding", "Turned", "Colour", "Flags"].map((n) => [n, ui.readout(pickPart, n)]));

for (const r of Object.values(pickReads)) r.el.hidden = true;

const costPart = ui.section(shell.right, "Cost", { key: "demos/cost" });
const plots = {
  fps: ui.plot(costPart, { label: "Pictures", unit: "/s", digits: 0 }),
  tick: ui.plot(costPart, { label: "Ticks of a picture", unit: "ms", digits: 2, color: "#7fb685" }),
  draw: ui.plot(costPart, { label: "Describing and sending", unit: "ms", digits: 2, color: "#6d9fd8" }),
};
const insidePart = ui.section(shell.right, "In the picture", { key: "demos/inside" });
const inside = Object.fromEntries(["Packet", "Shapes", "Triangles in shapes", "Triangles in models", "Model copies", "Draws", "People", "Letters", "Signs", "Lamps", "Memory"]
  .map((n) => [n, ui.readout(insidePart, n)]));

const wanted = () => {
  const id = decodeURIComponent(location.hash.slice(1));
  return /^(\w+|lab\/\w+)$/.test(id) ? id : "heights";
};

function guard(work) {
  return async (...args) => {
    try {
      return await work(...args);
    } catch (error) {
      shell.busy();
      shell.trouble(error);
    }
  };
}

/** Opens what the address says. `old` is a run to go through again: { records, events, tick, playing, seed, values, mode }. */
const load = guard(async (id, old) => {
  const experiment = id.startsWith("lab/") ? EXPERIMENTS.find((e) => `lab/${e.id}` === id) : undefined;
  if (id.startsWith("lab/") && !experiment) throw new Error(`There is no experiment called ${id.slice(4)}.`);
  const same = id === open;
  // The lab always looks freely; a demo starts with its own camera after it.
  const [wasMode, wasPlaying] = [old?.mode ?? (isLab() && !experiment ? "watch" : mode), old?.playing ?? true];
  setMode("watch");
  stopRecording();
  list.set(id);
  shell.busy(`Building ${experiment ? "the physics lab" : id}`);
  seed = old?.seed ?? seed;
  seedInput.value = seed;
  view.playing = false;
  run.names = await keyNames;
  try {
    if (!await view.open(experiment ? LAB : id, { seed })) return;
  } catch (error) {
    // What was open is still there, so go on with it.
    if (ready()) {
      list.set(open);
      setMode(wasMode === "play" ? "watch" : wasMode, true);
      view.playing = wasPlaying;
    }
    throw error;
  }
  shell.busy();
  shell.trouble();
  open = id;
  chosen = undefined;
  view.input.release();
  lab.use(experiment, old?.values);
  labPart.replaceChildren();
  if (experiment) lab.build(labPart);
  // The lab has a better way to choose things.
  pickPart.parentElement.hidden = Boolean(experiment);
  modes.el.lastChild.disabled = Boolean(experiment);
  // A run from before the lab learned another number starts from the present ones.
  if (experiment && old && old.events[0]?.data.length !== lab.setup().data.length) old.events[0] = lab.setup();
  run.begin(old ? { records: old.records, events: old.events } : { events: experiment ? [lab.setup()] : [] });
  Object.values(plots).forEach((p) => p.clear());
  view.playing = wasPlaying;
  if (old?.tick) await run.seek(old.tick);
  view.draw();
  if (experiment && !same) {
    view.orbit.from(experiment.from, experiment.at);
    view.orbit.fov = 40;
  }
  if (experiment || wasMode === "look") setMode("look", same || Boolean(experiment));
});

/** The demo writes the names of keys on the screen, and a French keyboard has others. Safari and Firefox cannot say. */
const keyNames = (async () => {
  const [{ keys }, map] = await Promise.all([fetch("/keys.json").then((r) => r.json()), navigator.keyboard?.getLayoutMap()]);
  const bytes = new Uint8Array(keys.length * 8);
  keys.forEach((k, i) => {
    const shown = (k.web.startsWith("Digit") ? "" : map?.get(k.web) ?? "").normalize("NFD")[0]?.toUpperCase();
    bytes.set(new TextEncoder().encode(/^[!-~]$/.test(shown) ? shown : k.name).subarray(0, 8), i * 8);
  });
  return bytes;
})();

const playPause = () => {
  if (no()) return;
  if (run.seeking) return run.cancel();
  // Play at the end of a replay means: from here on, live.
  if (!view.playing && run.tick >= run.length) run.stopAtEnd = false;
  view.playing = !view.playing;
};

const step = guard((count) => {
  pause();
  if (count < 0 || run.tick + count <= run.length) return run.seek(run.tick + count);
  view.step(count);
});

const restart = guard(async () => {
  stopRecording();
  if (isLab()) return await lab.restart();
  await run.again();
  Object.values(plots).forEach((p) => p.clear());
});

function cut() {
  const lost = run.cut();
  if (lost) shell.toast(`Forgot ${(lost / 60).toFixed(1)} s that came after this moment.`);
}

function setSpeed(x) {
  if (view) view.speed = x;
  speedSlider.set(x);
  speedButton.textContent = `${Number(x.toFixed(2))}×`;
}

function faster(way) {
  const next = way > 0 ? SPEEDS.find((s) => s > view.speed + 1e-6) : SPEEDS.findLast((s) => s < view.speed - 1e-6);
  if (next) setSpeed(next);
}

const setSeed = guard(async (value) => {
  seed = Math.min(Math.max(Math.round(value) || 0, 0), 4294967295);
  seedInput.value = seed;
  if (no()) return;
  stopRecording();
  await view.restart(seed);
  run.begin({ events: isLab() ? [lab.setup()] : [] });
});

function setShow(name, value) {
  shows[name] = value;
  showToggles[name].set(value);
  memory.set("demos/shows", shows);
}

/** The free camera starts where the demo's camera is, turning around what it looks at. */
function home() {
  if (isLab()) return view.orbit.from(lab.experiment.from, lab.experiment.at);
  view.camera = "demo";
  view.draw();
  const { eye, ahead, fov } = over.cameraOf(view.packet);
  const floor = ahead[1] < -0.05 ? -eye[1] / ahead[1] : 6;
  view.orbit.from(eye, over.add(eye, over.scale(ahead, Math.min(Math.max(floor, 2), 12))));
  view.orbit.fov = fov * 180 / Math.PI;
  view.camera = "free";
}

function setMode(next, keepCamera = false) {
  if (next === "play" && (no() || isLab())) next = mode;
  modes.set(next);
  if (next === mode) return;
  const was = mode;
  mode = next;
  if (was === "play") {
    view.input.live = false;
    view.input.release();
    delete shell.view.dataset.keys;
    banner?.remove();
    if (document.pointerLockElement) document.exitPointerLock();
    stopRecording();
  }
  if (!view) return;
  view.camera = next === "look" ? "free" : "demo";
  if (next === "look" && ready()) {
    if (!keepCamera) home();
    if (view.packet.counts.placements) shell.toast("Model parts outside the demo's own view are missing here.");
  }
  if (next === "play") {
    cut();
    view.playing = true;
    view.input.live = true;
    shell.view.dataset.keys = "demo";
    banner = h("div.playing", {}, "The demo has the keyboard and mouse", h("button.button", { onclick: () => setMode("watch") }, "Stop ", h("kbd", {}, "Esc")));
    shell.view.append(banner);
    view.canvas.focus();
  }
}

/** Whether the demo shows its menu, which wants a free pointer and the Escape key. */
const inOwnMenu = () => mode === "play" && !view.demo.wish().capture;

// Escape gives keyboard and mouse back, except in the demo's own menu, where it closes that menu.
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || mode !== "play" || inOwnMenu()) return;
  e.stopPropagation();
  setMode("watch");
}, true);
document.addEventListener("pointerlockchange", () => {
  if (!document.pointerLockElement && mode === "play" && !inOwnMenu()) setMode("watch");
});

async function ownMenu() {
  setMode("play");
  const { keys } = await (await fetch("/keys.json")).json();
  const key = keys.findIndex((k) => k.web === "Escape");
  const record = new DataView(new ArrayBuffer(64));
  record.setUint32(48 + (key >> 5) * 4, (1 << (key & 31)) >>> 0, true);
  run.tap = new Uint8Array(record.buffer);
}

const record = guard(async () => {
  if (recording) return setMode("watch");
  if (isLab()) return shell.toast("The lab keeps everything you do. Save the run from the Demo menu.");
  await restart();
  setMode("play");
  recording = true;
  recordButton.el.classList.add("hot");
  recordButton.el.lastChild.textContent = "Stop recording";
});

function stopRecording() {
  if (!recording) return;
  recording = false;
  recordButton.el.classList.remove("hot");
  recordButton.el.lastChild.textContent = "Record input";
  pause();
  shell.toast(`Recorded ${(run.length / 60).toFixed(1)} s. Replay it or save it from the Demo menu.`);
}

const replay = guard(async () => {
  setMode(mode === "play" ? "watch" : mode);
  run.stopAtEnd = true;
  await run.seek(0);
  view.playing = true;
});

const toText = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
const fromText = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** A run as text. The input of a lab is empty, so only its length counts. */
const describe = () => ({
  open, seed, tick: run.tick, length: run.length, playing: run.seeking ? true : view.playing, mode: mode === "play" ? "watch" : mode, values: lab.values,
  events: run.events.map((e) => ({ ...e, data: toText(e.data) })), records: isLab() ? undefined : toText(run.file()),
});
const revive = (saved) => ({
  ...saved, events: saved.events.map((e) => ({ ...e, data: fromText(e.data) })),
  records: saved.records === undefined ? new Uint8Array(saved.length * 64) : fromText(saved.records),
});

function exportRun() {
  if (isLab()) return download(new Blob([JSON.stringify(describe())]), `${lab.experiment.id}.lab.json`);
  // The seed is not in the file, so the name tells it.
  download(new Blob([run.file()]), `${open}-seed${seed}.input`);
}

function importRun() {
  const input = h("input", { type: "file", accept: ".input,.json" });
  input.onchange = guard(async () => {
    const [file] = input.files;
    if (!file) return;
    if (file.name.endsWith(".json")) {
      const saved = JSON.parse(await file.text());
      if (!EXPERIMENTS.some((e) => `lab/${e.id}` === saved.open) || !Array.isArray(saved.events)) throw new Error(`${file.name} is not a run of the physics lab.`);
      history.replaceState(null, "", `#${saved.open}`);
      await load(saved.open, { ...revive(saved), tick: 0, playing: true });
    } else {
      const records = new Uint8Array(await file.arrayBuffer());
      if (!records.length || records.length % 64) throw new Error(`${file.name} is not an input file: its size must be a multiple of 64 bytes.`);
      if (isLab()) throw new Error("Input files are for demos. Choose the demo that it was recorded in first.");
      const known = file.name.match(/-seed(\d+)/)?.[1];
      if (known !== undefined && Number(known) !== seed) await setSeed(Number(known));
      await run.again({ records });
      view.playing = true;
    }
    run.stopAtEnd = true;
    shell.trouble();
    shell.toast(`Replaying ${(run.length / 60).toFixed(1)} s from ${file.name}.`);
  });
  input.click();
}

const savePicture = guard(async () => download(await view.picture(), `${open.replace("/", "-")}-${run.tick}.png`));

function showChosen(packet) {
  const shape = chosen < packet.counts.shapes ? packet.shape(chosen) : undefined;
  pickHint.hidden = Boolean(shape);
  for (const r of Object.values(pickReads)) r.el.hidden = !shape;
  if (!shape) return;
  const three = (a, digits = 2) => a.map((x) => x.toFixed(digits)).join("  ");
  pickReads.Number.set(String(chosen));
  pickReads.Centre.set(three(shape.center));
  pickReads["Outer size"].set(three(shape.half.map((x) => (x + shape.radius) * 2)));
  pickReads.Rounding.set(`${shape.radius.toFixed(3)} m`);
  pickReads.Turned.set(`${(2 * Math.acos(Math.min(Math.abs(shape.rotation[3]), 1)) * 180 / Math.PI).toFixed(1)}°`);
  const srgb = shape.color.map((x) => Math.round(255 * Math.min(x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055, 1)));
  pickReads.Colour.set(`#${srgb.map((x) => x.toString(16).padStart(2, "0")).join("")}`);
  pickReads.Flags.set(["unlit", "grid", "no shadow"].filter((_, i) => shape.flags >> i & 1).join(", ") || "none");
}

/** Clicks choose a shape; drags turn the camera. */
function choosing(canvas) {
  let from;
  canvas.addEventListener("pointerdown", (e) => from = e.button ? undefined : [e.clientX, e.clientY]);
  canvas.addEventListener("pointerup", (e) => {
    if (!from || no() || mode === "play" || isLab() || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4) return;
    const found = over.pickShape(view, e.offsetX, e.offsetY);
    chosen = found === chosen ? undefined : found;
  });
}

let shownPlay;
function everyPicture(packet) {
  const wish = view.demo.wish();
  view.input.capture = wish.capture;
  view.quality = quality.get() * wish.scale;
  if (wish.quit && mode === "play") {
    setMode("watch");
    shell.toast("The demo wants to close. Start it again to go on.");
  }
  if (isLab()) lab.update();
  else showChosen(packet);
  if (!shows.words) {
    // Letters without a size are not drawn.
    for (let i = 0; i < packet.counts.glyphs; i++) packet.head.setFloat64(packet.at.glyphs + i * packet.layout.glyph + 8, 0, true);
  }
  if (view.playing) for (const [name, p] of Object.entries(plots)) p.push(view.stats[name]);
  const { counts } = packet;
  const n = (x) => x.toLocaleString("en-GB");
  inside.Packet.set(`${(packet.bytes.length / 1024).toFixed(1)} kB`);
  inside.Shapes.set(n(counts.shapes));
  inside["Triangles in shapes"].set(n(counts.shapes * view.renderer.meshes.shapes.count / 3));
  inside["Triangles in models"].set(n(packet.modelTriangles()));
  inside["Model copies"].set(n(counts.placements));
  inside.Draws.set(n(counts.draws));
  inside.People.set(n(counts.people));
  inside.Letters.set(n(counts.glyphs));
  inside.Signs.set(n(counts.signs));
  inside.Lamps.set(n(counts.lamps));
  inside.Memory.set(`${(view.demo.x.memory.buffer.byteLength / 1048576).toFixed(0)} MB`);
  const running = view.playing || run.seeking;
  if (shownPlay !== running) playButton.icon((shownPlay = running) ? "pause" : "play");
  shell.status(`${open}  tick ${run.tick}${running ? "" : "  paused"}`);
  shell.numbers(`${view.stats.fps.toFixed(0)} pictures/s   ${view.canvas.width} × ${view.canvas.height}`);
  timeline();
}

function overlay(c, packet) {
  if (shows.shapes) over.shapes(c, view, packet);
  if (shows.bones) over.skeletons(c, view, packet, skeleton ??= over.readSkeleton(view.motion, packet.layout.bones));
  if (shows.axes) over.axes(c, view);
  if (isLab()) lab.draw(c);
  else if (chosen < packet.counts.shapes) over.outline(c, view, packet.shape(chosen), "#e0a52e", 2);
}

const STASH = "bench/demos/run";
/** The page itself changed: load it again and go on at the same moment. */
function reload() {
  if (ready()) {
    try {
      sessionStorage.setItem(STASH, JSON.stringify(describe()));
    } catch { /* Too long to keep: the demo starts from the beginning. */ }
  }
  location.reload();
}

shell.busy("Loading textures");
try {
  view = await Viewport.create(shell.view);
  globalThis.bench = { view };
  view.onerror = (error) => shell.trouble(error);
  run = globalThis.bench.run = new Run(view);
  lab = globalThis.bench.lab = new Lab(view, run, shell);
  run.greet = () => view.demo.tell(TELL.names, run.names);
  run.prepare = () => lab.prepare();
  timeline = createTimeline(shell.dock, run, { cut });
  view.onpacket = everyPicture;
  view.onoverlay = overlay;
  choosing(view.canvas);
  setSpeed(1);
  addEventListener("hashchange", () => load(wanted()));
  const stash = JSON.parse(sessionStorage.getItem(STASH) ?? "null");
  await load(wanted(), stash?.open === wanted() ? revive(stash) : undefined);
  // Only now: the page may be loaded again while the demo is still being built.
  if (ready()) sessionStorage.removeItem(STASH);
  onChanges((kind, where) => {
    if (kind === "page" && (where === "shell" || where === "demos")) return reload();
    const mine = where === "engine" || (where === "demos" ? isLab() : where === open);
    if (kind === "page" || !mine || !open) return;
    load(open, { ...revive(describe()) });
  });
} catch (error) {
  shell.busy();
  shell.trouble(error);
}
