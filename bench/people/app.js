// The People app: a cast in a scene, the recorded movements one by one, and poses made by hand.
import { h, memory } from "/bench/shell/dom.js";
import { createShell } from "/bench/shell/shell.js";
import * as ui from "/bench/shell/controls.js";
import { download, onChanges, Viewport } from "/bench/shell/viewport.js";
import { ACT, DOING, Lab } from "./lab.js";
import { angles, bendOf, BONES, isFinger, RATE, Recordings } from "./motion.js";
import { drawPeople, OVERLAYS, Pen } from "./overlay.js";
import { PoseTab, rayAt } from "./pose.js";
import { LOOKS, PACES, PEOPLE_AT_MOST, person, randomLook, ready, RULES, SCENES, tidy } from "./setup.js";
import { Timeline } from "./timeline.js";
import { textField } from "./fields.js";

const lab = new Lab();
let view, recordings;
const hash = new URLSearchParams(location.hash.slice(1));

// ---- What the page remembers ----

let setup;
try {
  setup = tidy(memory.get("people/now"));
} catch {
  setup = ready(0);
}
let mode = ["people", "movements", "pose"].includes(hash.get("tab")) ? hash.get("tab") : "people";
let chosen = Math.min(Math.max(Number(hash.get("person") ?? 1) - 1 || 0, 0), setup.people.length - 1);
let states = [];
let [following, playing, placing] = [false, false, false];
const on = { ...Object.fromEntries(OVERLAYS.map(([id, , first]) => [id, first])), ...memory.get("people/overlays", {}) };
let everyone = memory.get("people/everyone", false);
const trails = [];
const player = { recording: undefined, frame: 0, speed: 1, loop: true, ghosts: 0, flight: true, follow: true, ...memory.get("people/player", {}) };

const save = () => {
  memory.set("people/now", setup);
  remember();
};
const remember = () => {
  const out = new URLSearchParams({ tab: mode });
  if (mode === "people") out.set("person", chosen + 1);
  if (mode === "movements" && player.recording) {
    out.set("recording", player.recording.id);
    out.set("frame", Math.round(player.frame));
  }
  history.replaceState(null, "", `#${out}`);
};
const me = () => setup.people[chosen];

// ---- Window ----

const inPeople = () => mode !== "people" || playing || !me();
const act = (label, name, keys) => ({ label, keys, run: () => doAct(name), disabled: () => mode !== "people" || !me() });
const shell = createShell({
  app: "people",
  dock: true,
  menus: [
    {
      label: "Setup",
      items: [
        ...SCENES.map((s) => ({ label: s.label, run: () => openScene(s.id), checked: () => setup.scene === s.id })), "-",
        { label: "Export as a file", keys: "mod+e", run: exportSetup }, { label: "Import a file", run: () => file.click() }, "-",
        { label: "Save picture", run: () => picture(false) }, { label: "Save picture with drawings", run: () => picture(true) },
      ],
    },
    {
      label: "Person",
      items: [
        { label: "Play as this person", keys: "p", run: () => play(chosen), disabled: inPeople },
        { label: "Follow with the camera", keys: "f", run: () => follow(!following), checked: () => following, disabled: inPeople }, "-",
        { label: "Add someone", keys: "n", run: () => addPerson(), disabled: () => mode !== "people" },
        { label: "Duplicate", keys: "d", run: () => duplicate(chosen), disabled: inPeople },
        { label: "Remove", keys: "backspace", run: () => removePerson(chosen), disabled: inPeople }, "-",
        { label: "Random look", keys: "l", run: () => look(randomLook(Math.floor(Math.random() * 1e6))), disabled: inPeople },
        { label: "Take this pose to the Pose tab", run: () => takePose(), disabled: inPeople },
      ],
    },
    {
      label: "Action",
      items: [
        act("Jump", "jump", "j"), act("Climb what is ahead", "climb", "c"), act("Crouch or stand up", "crouch", "x"), "-",
        act("Take or put down", "take", "e"), act("Throw", "toss", "t"), act("Let go", "drop"), act("Shove", "shove", "v"), "-",
        act("Knock", "knock", "k"), act("Fall over", "fall", "o"), act("Sit or get up", "sit", "s"),
      ],
    },
    {
      label: "Time",
      items: [
        { label: "Pause", keys: "space", run: () => pause(view?.playing), checked: () => view && !view.playing },
        { label: "Next moment", keys: "arrowright", run: () => step(1) },
        { label: "Previous frame", keys: "arrowleft", run: () => step(-1), disabled: () => mode !== "movements" },
        { label: "Start again", keys: "r", run: restart },
      ],
    },
    {
      label: "Show",
      items: [
        ...OVERLAYS.map(([id, label]) => ({ label, checked: () => on[id], run: () => switchOverlay(id, !on[id]) })), "-",
        { label: "Undo in the Pose tab", keys: "mod+z", run: () => pose.undo(), disabled: () => mode !== "pose" },
      ],
    },
  ],
});
const file = h("input", { type: "file", accept: ".json,application/json", hidden: true });
document.body.append(file);

const tabs = ui.choice(shell.toolbar, { options: [["people", "People"], ["movements", "Movements"], ["pose", "Pose"]], value: mode, change: (x) => setMode(x) });
const pauseButton = ui.button(shell.toolbar, { label: "Pause or go on", icon: "pause", run: () => pause(view?.playing) });
ui.button(shell.toolbar, { label: "Next moment", icon: "step", run: () => step(1) });
ui.button(shell.toolbar, { label: "Start again", icon: "restart", run: () => restart() });
const speeds = ui.choice(shell.toolbar, { options: [[0.1, "0.1×"], [0.25, "¼×"], [0.5, "½×"], [1, "1×"], [2, "2×"]], value: 1, change: (x) => view && (view.speed = x) });
shell.toolbar.append(h("span.gap"));
const followButton = ui.button(shell.toolbar, { label: "Follow", run: () => follow(!following) });
const playButton = ui.button(shell.toolbar, { label: "Play as this person", main: true, run: () => play(chosen) });

/** One column of a sidebar for each tab. */
const pane = (parent) => Object.fromEntries(["people", "movements", "pose"].map((m) => [m, parent.appendChild(h("div", { hidden: true }))]));
const [left, right, dock] = [pane(shell.left), pane(shell.right), pane(shell.dock)];

// ---- People: left ----

const scenes = ui.list(ui.section(left.people, "Scenes", { key: "people/scenes" }), { choose: (s) => openScene(s.id) });
scenes.fill(SCENES);
const castPart = ui.section(left.people, "Cast", { key: "people/cast" });
const castButtons = ui.buttons(castPart);
ui.button(castButtons, { label: "Add", run: () => addPerson() });
ui.button(castButtons, { label: "Duplicate", run: () => duplicate(chosen) });
ui.button(castButtons, { label: "Remove", run: () => removePerson(chosen) });
const cast = ui.list(castPart, { choose: (item) => choose(item.id), context: (e, item) => personMenu(e, item.id) });
const setupPart = ui.section(left.people, "Saved setups", { key: "people/setups" });
const setupName = textField(setupPart, "Name", "", () => {});
let saved = memory.get("people/setups", []);
ui.button(ui.buttons(setupPart), {
  label: "Save setup", main: true, run: () => {
    const name = setupName.get().trim() || `Setup ${saved.length + 1}`;
    saved = [...saved.filter((s) => s.name !== name), { name, setup: structuredClone(setup) }];
    keepSetups();
    shell.toast(`"${name}" is saved in this browser.`);
  },
});
const setups = ui.list(setupPart, {
  choose: (item) => load(saved[item.id].setup),
  context: (e, item) => shell.menuAt(e, [{ label: "Delete", run: () => (saved.splice(item.id, 1), keepSetups()) }]),
});
function keepSetups() {
  memory.set("people/setups", saved);
  setups.set(undefined);
  setups.fill(saved.map((s, id) => ({ id, label: s.name, about: `${SCENES[s.setup.scene].label}, ${s.setup.people.length} people` })));
}
keepSetups();

// ---- People: right ----

const nobody = right.people.appendChild(h("div.empty", {}, "Nobody is chosen. Add someone on the left."));
const own = right.people.appendChild(h("div"));
const who = ui.section(own, "Person", { key: "people/person" });
const nameField = textField(who, "Name", "", (x) => {
  me().name = x.trim() || "Someone";
  fillCast();
  save();
});
const isPlayer = ui.toggle(who, { label: "Is the player", change: (x) => makePlayer(x ? chosen : -1) });
const body = ui.color(who, { label: "Body", value: "#d9dad8", change: (x) => look({ body: x }) });
const joints = ui.color(who, { label: "Joints", value: "#2d2f36", change: (x) => look({ joints: x }) });
who.append(h("div.chips", {}, LOOKS.map(([name, a, b]) =>
  h("button", { title: name, "aria-label": `${name} look`, style: `background:linear-gradient(115deg,${a} 65%,${b} 65%)`, onclick: () => look({ body: a, joints: b }) }))));
const lookSeed = ui.slider(who, { label: "Look from seed", min: 0, max: 999, step: 1, value: 0, change: (x) => look(randomLook(x)) });

const mind = ui.section(own, "Behaviour", { key: "people/mind" });
const plan = (change) => {
  Object.assign(me().plan, change);
  lab.plan(chosen, me());
  save();
};
const rule = ui.select(mind, { label: "Rule", options: RULES.map((r, i) => [i, r.label]), change: (x) => (plan({ rule: Number(x) }), aim(), showPerson()) });
const about = mind.appendChild(h("p.hint"));
const target = ui.select(mind, { label: "Whom", options: [], change: (x) => plan({ target: Number(x) }) });
const near = ui.slider(mind, { label: "Near", min: 0.6, max: 15, step: 0.1, value: 2, change: (x) => plan({ near: x }) });
const far = ui.slider(mind, { label: "Far", min: 0.6, max: 25, step: 0.1, value: 5, change: (x) => plan({ far: x }) });
const pace = ui.choice(mind, { label: "Pace", options: PACES, value: 0, change: (x) => plan({ pace: x }) });
pace.el.classList.add("whole");
const points = mind.appendChild(h("div.buttons"));
const placeButton = ui.button(points, { label: "Place points", run: () => setPlacing(!placing) });
ui.button(points, { label: "Remove last", run: () => (plan({ points: me().plan.points.slice(0, -1) }), showPerson()) });
ui.button(points, { label: "Clear", run: () => (plan({ points: [] }), showPerson()) });
const reaction = ui.slider(mind, { label: "Reaction, s", min: 0, max: 3, step: 0.05, value: 0.25, change: (x) => plan({ reaction: x }) });
const seed = ui.slider(mind, { label: "Seed", min: 0, max: 999, step: 1, value: 1, change: (x) => plan({ seed: x }) });
const climbs = ui.toggle(mind, { label: "Climbs over things", change: (x) => plan({ climbs: x }) });

const actions = ui.section(own, "Actions", { key: "people/actions" });
const actionButtons = ui.buttons(actions);
for (const [label, name] of [["Jump", "jump"], ["Climb", "climb"], ["Crouch", "crouch"], ["Take / put down", "take"], ["Throw", "toss"], ["Let go", "drop"], ["Shove", "shove"], ["Sit / get up", "sit"], ["Fall over", "fall"]]) {
  ui.button(actionButtons, { label, run: () => doAct(name) });
}
const knockWay = ui.select(actions, { label: "Knock towards", options: [[0, "Ahead"], [Math.PI / 2, "Left"], [Math.PI, "Back"], [-Math.PI / 2, "Right"]], value: 0 });
const knockPower = ui.slider(actions, { label: "Strength, m/s", min: 0.2, max: 6, step: 0.1, value: 1.2 });
actions.append(h("p.hint", {}, "Above about 1.7 m/s nobody keeps their balance."));
ui.button(ui.buttons(actions), { label: "Knock", run: () => doAct("knock") });

const now = ui.section(own, "Right now", { key: "people/now" });
const read = Object.fromEntries([["doing", "Doing"], ["speed", "Speed"], ["height", "Height"], ["landing", "Last landing"], ["edge", "Edge ahead"], ["hands", "Hands"], ["shaken", "Off balance"], ["recording", "Recording"], ["fit", "Its cost"], ["best", "Best cost"]]
  .map(([id, label]) => [id, ui.readout(now, label)]));
ui.button(ui.buttons(now), {
  label: "Open this recording", run: () => {
    const s = states[chosen];
    const r = s && s.list < 4 && recordings?.at(Math.floor(s.frame));
    if (!r) return shell.toast("No recording moves this person right now.");
    setMode("movements");
    openRecording(r, s.frame - r.first);
  },
});

const showPart = ui.section(own, "Show", { key: "people/show" });
const switches = Object.fromEntries(OVERLAYS.map(([id, label]) => [id, ui.toggle(showPart, { label, value: on[id], change: (x) => switchOverlay(id, x) })]));
ui.toggle(showPart, { label: "For everyone", value: everyone, change: (x) => memory.set("people/everyone", everyone = x) });

const bonePart = ui.section(own, "Bones", { key: "people/bones", open: false });
bonePart.append(h("p.hint", {}, "Degrees from standing with the arms out."));
const fingers = ui.toggle(bonePart, { label: "With fingers" });
const cells = BONES.map(() => [0, 1, 2].map(() => h("td")));
const boneRows = BONES.map((name, i) => h("tr", {}, h("td", {}, name), cells[i]));
bonePart.append(h("table.bones", {}, h("tr", {}, h("th", {}, "Bone"), h("th", {}, "forw."), h("th", {}, "twist"), h("th", {}, "side")), boneRows));

const plots = dock.people.appendChild(h("div.plots"));
const speedPlot = ui.plot(plots, { label: "Speed", unit: "m/s", length: 600, digits: 2 });
const heightPlot = ui.plot(plots, { label: "Height above the floor", unit: "m", length: 600, digits: 2, color: "#6d9fd8" });

// ---- Movements ----

const movements = ui.list(left.movements, { search: "Find a movement", choose: (r) => openRecording(r) });
const playback = ui.section(right.movements, "Playback");
const spot = ui.slider(playback, { label: "Frame", min: 0, max: 100, step: 1, value: 0, change: (x) => scrub(x) });
const setPlayer = (change) => {
  Object.assign(player, change);
  const { speed, loop, ghosts, flight, follow } = player;
  memory.set("people/player", { speed, loop, ghosts, flight, follow });
};
ui.slider(playback, { label: "Speed", min: 0.05, max: 3, step: 0.05, value: player.speed, change: (x) => setPlayer({ speed: x }) });
ui.toggle(playback, { label: "Loop", value: player.loop, change: (x) => setPlayer({ loop: x }) });
ui.toggle(playback, { label: "Follow with the camera", value: player.follow, change: (x) => setPlayer({ follow: x }) });
ui.slider(playback, { label: "Ghost every … frames", min: 0, max: 30, step: 1, value: player.ghosts, change: (x) => (setPlayer({ ghosts: x }), tellFrame()) });
const studioSkeleton = ui.toggle(playback, { label: "Skeleton", value: false });
const flight = ui.toggle(playback, {
  label: "Add the flight", value: player.flight, change: (x) => {
    setPlayer({ flight: x });
    if (player.recording) lab.recording(player.recording, x);
  },
});
const flightHint = playback.appendChild(h("p.hint", {}, "Jumps are recorded without their height, because the engine moves the body. This adds what gravity would give."));
const moments = ui.section(right.movements, "Moments");
const momentButtons = ui.buttons(moments);
const facts = ui.section(right.movements, "Recording");
const fact = Object.fromEntries([["name", "Name"], ["take", "Take"], ["length", "Length"], ["frames", "Frames in the file"], ["now", "At"], ["touch", "Touching"]].map(([id, label]) => [id, ui.readout(facts, label)]));
const timeline = new Timeline(dock.movements, (f) => scrub(f));

// ---- Pose ----

const pose = new PoseTab({ left: left.pose, right: right.pose, lab, shell, joints: () => recordings?.joints });
const poseLook = ui.section(right.pose, "Picture");
const showHandles = ui.toggle(poseLook, { label: "Skeleton and handles", value: true });
dock.pose.append(h("div.empty", {}, "Drag a hand, a foot or the hips in the view. Saved poses are on the left."));

// ---- Doing things ----

/** Recorded climbs go towards +z, so they are seen best from the side. */
const firstCamera = {
  people: { target: [0, 0.95, 0], yaw: 0.45, pitch: 0.4, distance: 8 },
  movements: { target: [0, 0.95, 0], yaw: 2.1, pitch: 0.16, distance: 5 },
  pose: { target: [0, 0.95, 0], yaw: 0.6, pitch: 0.15, distance: 3.6 },
};

function setMode(next) {
  if (playing) stopPlaying();
  setPlacing(false);
  if (mode !== next) memory.set(`people/camera-${mode}`, camera());
  mode = next;
  tabs.set(mode);
  for (const side of [left, right, dock]) for (const [name, el] of Object.entries(side)) el.hidden = name !== mode;
  followButton.el.hidden = playButton.el.hidden = mode !== "people";
  speeds.el.hidden = mode === "movements";
  lab.show(mode);
  if (view) {
    // Movements have a speed of their own.
    view.speed = mode === "movements" ? 1 : speeds.get();
    setCamera(memory.get(`people/camera-${mode}`, firstCamera[mode]));
    if (mode === "movements" && !player.recording && recordings) openRecording(recordings.all[0]);
  }
  paintStudio();
  remember();
}

const camera = () => view && { target: view.orbit.target, yaw: view.orbit.yaw, pitch: view.orbit.pitch, distance: view.orbit.distance };
function setCamera(c) {
  Object.assign(view.orbit, c);
  sendCamera();
}
function sendCamera() {
  // Never from below the floor.
  if (view.orbit.eye[1] < 0.05) view.orbit.pitch = Math.max(view.orbit.pitch, Math.asin(Math.min((0.05 - view.orbit.target[1]) / view.orbit.distance, 1)));
  lab.camera(view.orbit.eye, view.orbit.target, view.orbit.fov);
}

/** Tells the lab everything again: after it was built, after a restart, or when another setup is opened. */
function sync() {
  lab.all(setup);
  trails.length = 0;
  speedPlot.clear();
  heightPlot.clear();
  lab.show(mode);
  paintStudio();
  if (player.recording) {
    lab.recording(player.recording, player.flight);
    tellFrame();
  }
  pose.sync();
  if (view) sendCamera();
}

function load(next) {
  if (playing) stopPlaying();
  setPlacing(false);
  setup = tidy(structuredClone(next));
  chosen = Math.min(Math.max(chosen, 0), setup.people.length - 1);
  if (setup.player >= 0) chosen = setup.player;
  sync();
  showSetup();
  save();
}
function openScene(id) {
  if (mode !== "people") setMode("people");
  load(ready(id));
  const { target, distance } = SCENES[id];
  if (view) setCamera({ target: [...target], distance, yaw: 0.45, pitch: 0.4 });
}

function showSetup() {
  scenes.set(setup.scene);
  fillCast();
  showPerson();
}
function fillCast() {
  cast.fill(setup.people.map((p, id) => ({ id, label: p.name, about: RULES[p.plan.rule].label, note: id === setup.player ? "player" : "" })));
  cast.set(chosen);
  target.fill([[-1, "Nobody"], ...setup.people.map((p, i) => [i, p.name]).filter(([i]) => i !== chosen)]);
  if (me()) target.set(me().plan.target);
}
function choose(k) {
  if (k !== chosen) {
    setPlacing(false);
    speedPlot.clear();
    heightPlot.clear();
  }
  chosen = k;
  fillCast();
  showPerson();
  remember();
}

function showPerson() {
  nobody.hidden = Boolean(me());
  own.hidden = !me();
  if (!me()) return;
  const { name, plan: p } = me();
  nameField.set(name);
  isPlayer.set(chosen === setup.player);
  body.set(me().body);
  joints.set(me().joints);
  const r = RULES[p.rule];
  rule.set(p.rule);
  about.textContent = r.points ? `${r.about} ${p.points.length} points.` : r.about;
  target.set(p.target);
  for (const [control, title, value] of [[near, r.near, p.near], [far, r.far, p.far]]) {
    control.el.hidden = !title;
    if (title) control.el.querySelector("label").textContent = `${title}, m`;
    control.set(value);
  }
  target.el.hidden = !r.target;
  reaction.el.hidden = !r.target;
  pace.el.hidden = climbs.el.hidden = !r.pace;
  points.hidden = !r.points;
  seed.el.hidden = ![2, 7].includes(p.rule);
  pace.set(p.pace);
  reaction.set(p.reaction);
  seed.set(p.seed);
  climbs.set(p.climbs);
}

/** A rule about someone needs someone: the player, or whoever is first. */
function aim() {
  const p = me().plan;
  if (RULES[p.rule].target && p.target < 0 && setup.people.length > 1) {
    plan({ target: setup.player >= 0 && setup.player !== chosen ? setup.player : chosen === 0 ? 1 : 0 });
  }
  fillCast();
}

function look(change) {
  Object.assign(me(), change);
  lab.plan(chosen, me());
  if (change.body) body.set(change.body);
  if (change.joints) joints.set(change.joints);
  paintStudio();
  save();
}
const paintStudio = () => lab.paint(me()?.body ?? LOOKS[0][1], me()?.joints ?? LOOKS[0][2]);

function join(p) {
  if (setup.people.length >= PEOPLE_AT_MOST) return shell.toast(`${PEOPLE_AT_MOST} people is the most.`, "bad");
  setup.people.push(p);
  lab.add(p);
  choose(setup.people.length - 1);
  save();
}
function addPerson() {
  // A free place near the middle of the picture.
  const middle = view?.orbit.target ?? [0, 0, 0];
  const n = setup.people.length;
  const at = [middle[0] + Math.sin(n * 2.4) * (1 + n * 0.12), 0, middle[2] + Math.cos(n * 2.4) * (1 + n * 0.12)];
  const seed = n + 1;
  join(person({ ...randomLook(seed), name: `Person ${n + 1}`, at, yaw: n * 2.4 + Math.PI, plan: { seed } }));
}
function duplicate(k) {
  const p = structuredClone(setup.people[k]);
  if (!p) return;
  const at = states[k]?.at ?? p.at;
  join(person({ ...p, name: `${p.name} copy`, at: [at[0] + 0.8, at[1], at[2]], plan: { ...p.plan, seed: p.plan.seed + 1 } }));
}
function removePerson(k) {
  if (!setup.people[k]) return;
  lab.remove(k);
  setup.people.splice(k, 1);
  trails.splice(k, 1);
  const moved = (i) => i === k ? -1 : i > k ? i - 1 : i;
  setup.player = moved(setup.player);
  lab.player(setup.player);
  setup.people.forEach((p, i) => {
    const target = moved(p.plan.target);
    if (target === p.plan.target) return;
    p.plan.target = target;
    lab.plan(i, p);
  });
  chosen = Math.min(chosen > k ? chosen - 1 : chosen, setup.people.length - 1);
  states = lab.states();
  showSetup();
  save();
}
function makePlayer(k) {
  setup.player = k;
  lab.player(k);
  fillCast();
  showPerson();
  save();
}

function doAct(name) {
  if (!me() || mode !== "people") return;
  if (name === "knock") lab.act(chosen, ACT.knock, Number(knockWay.get()), knockPower.get());
  else if (name === "fall") lab.act(chosen, ACT.knock, Number(knockWay.get()), 2.4);
  else if (name === "sit" && states[chosen]?.doing === 11) lab.act(chosen, ACT.stand);
  else {
    if (name === "sit" && states[chosen]?.speed > 0.3) return shell.toast("They have to stand still to sit down.");
    if (name === "toss" && !states[chosen]?.carries) return shell.toast("There is nothing in their hands to throw.");
    if (name === "take" && !states[chosen]?.carries && !states[chosen]?.takes) return shell.toast("There is nothing in reach that they can take.");
    lab.act(chosen, ACT[name]);
  }
  if (view && !view.playing) shell.toast("Time is paused. This happens when it goes on.");
}

function personMenu(e, k) {
  choose(k);
  shell.menuAt(e, [
    { label: "Play as this person", run: () => play(k) }, { label: "Is the player", checked: () => k === setup.player, run: () => makePlayer(k === setup.player ? -1 : k) },
    { label: "Follow with the camera", checked: () => following, run: () => follow(!following) }, "-",
    { label: "Duplicate", run: () => duplicate(k) }, { label: "Take this pose to the Pose tab", run: () => takePose() }, { label: "Remove", run: () => removePerson(k) },
  ]);
}
function takePose() {
  const k = chosen;
  setMode("pose");
  pose.take(k);
}

function switchOverlay(id, x) {
  on[id] = x;
  switches[id].set(x);
  memory.set("people/overlays", on);
}
function follow(x) {
  following = x;
  followButton.on(x);
}
function setPlacing(x) {
  placing = x;
  placeButton.on(x);
  shell.view.classList.toggle("placing", x);
  shell.status(x ? "Click the floor to add a point. Press Escape when done." : "");
}

function pause(x) {
  if (!view) return;
  view.playing = !x;
  pauseButton.icon(x ? "play" : "pause");
}
function step(by) {
  if (!view?.demo || mode === "pose") return;
  pause(true);
  if (mode === "people") view.step();
  else if (player.recording) scrub(Math.round(player.frame) + by);
}
function restart() {
  if (mode === "movements") return scrub(0);
  if (mode === "pose") return pose.reset();
  if (playing) stopPlaying();
  sync();
}

// ---- Playing someone ----

const exit = h("button.button.exit", { hidden: true, onclick: () => stopPlaying() }, "Stop playing (Esc)");
const keys = h("div.keys", { hidden: true }, [["WASD", "move"], ["Space", "jump, climb"], ["Shift", "sprint"], ["X", "walk"], ["C", "crouch"], ["E", "take, put down"], ["Click", "throw"], ["Right click", "shove, let go"], ["R", "start again"]]
  .map(([key, does]) => h("span", {}, h("kbd", {}, key), does)));
shell.view.append(exit, keys);
function play(k) {
  if (!lab.ready || !setup.people[k]) return;
  setPlacing(false);
  choose(k);
  makePlayer(k);
  pause(false);
  playing = true;
  shell.view.dataset.keys = "demo";
  view.input.release();
  view.input.live = view.input.capture = true;
  lab.drive(true);
  exit.hidden = keys.hidden = false;
  view.canvas.focus();
  view.canvas.requestPointerLock()?.catch?.(() => {});
  shell.status("You are playing. Escape gives the mouse back.");
}
function stopPlaying() {
  if (!playing) return;
  playing = false;
  delete shell.view.dataset.keys;
  view.input.live = view.input.capture = false;
  view.input.release();
  lab.drive(false);
  exit.hidden = keys.hidden = true;
  if (document.pointerLockElement) document.exitPointerLock();
  // Look at the same person from where the game camera was.
  const at = states[chosen]?.at;
  if (at) setCamera({ target: [at[0], at[1] + 1, at[2]], distance: 6, pitch: 0.25, yaw: (states[chosen].look ?? 0) + Math.PI });
  shell.status("");
}
let locked = false;
document.addEventListener("pointerlockchange", () => {
  const is = Boolean(document.pointerLockElement);
  if (locked && !is && playing) stopPlaying();
  locked = is;
});
addEventListener("keydown", (e) => {
  if (playing && e.code === "KeyR" && !e.metaKey && !e.ctrlKey) {
    // Demos start again by themselves, but here the page knows who is in the scene.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    sync();
    return lab.drive(true);
  }
  if (e.key !== "Escape" || (!playing && !placing)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  playing ? stopPlaying() : setPlacing(false);
}, { capture: true });

// ---- Movements ----

function openRecording(r, frame = 0) {
  player.recording = r;
  player.frame = Math.min(Math.max(frame, 0), r.count - 1);
  movements.set(r.id);
  lab.recording(r, player.flight);
  timeline.open(r, (f) => recordings.touch(f));
  // The slider has a fixed range, so its ends are set by hand.
  for (const input of spot.el.querySelectorAll("input")) input.max = r.count - 1;
  spot.set = spotSetter(r.count - 1);
  flight.el.hidden = flightHint.hidden = !(r.list === 2 && r.kind < 5);
  momentButtons.replaceChildren();
  moments.parentElement.hidden = !r.marks.length;
  for (const [f, name] of r.marks) ui.button(momentButtons, { label: `${name}, ${f}`, run: () => (pause(true), scrub(f)) });
  fact.name.set(r.label);
  fact.take.set(r.list ? r.about.split(", ").pop() : "walking and running");
  fact.length.set(`${r.note}, ${r.count} frames`);
  fact.frames.set(`${r.first} to ${r.first + r.count - 1}`);
  tellFrame();
  remember();
}
/** ui.slider keeps the largest value it was made with; recordings differ in length. */
function spotSetter(last) {
  const [range, number] = spot.el.querySelectorAll("input");
  range.oninput = () => scrub(Number(range.value));
  number.onchange = () => scrub(Number(number.value));
  range.ondblclick = () => scrub(0);
  return (x) => {
    range.value = x;
    if (document.activeElement !== number) number.value = Math.round(x);
    range.style.setProperty("--part", `${x / last * 100}%`);
  };
}
function scrub(f) {
  if (!player.recording) return;
  player.frame = Math.min(Math.max(Number(f) || 0, 0), player.recording.count - 1);
  tellFrame();
  remember();
}
function tellFrame() {
  const { recording: r, frame, ghosts } = player;
  if (!r) return;
  lab.frame(frame, ghosts);
  timeline.show(frame);
  spot.set(frame);
  fact.now.set(`${(frame / RATE).toFixed(2)} s`);
  const touch = recordings.touch(r.first + Math.round(frame));
  fact.touch.set(["left foot", "right foot", "left hand", "right hand"].filter((_, i) => touch & (1 << i)).join(", ") || "nothing");
}
function advance() {
  const r = player.recording;
  if (!r) return;
  let next = player.frame + player.speed * RATE / 60;
  if (next > r.count - 1) {
    if (!player.loop) {
      next = r.count - 1;
      pause(true);
    } else next = 0;
  }
  player.frame = next;
  tellFrame();
}

// ---- Files ----

const blobOf = (data) => new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
function exportSetup() {
  download(blobOf({ kind: "slop-theft-auto people", ...setup, poses: pose.saved }), "people.json");
}
file.onchange = async () => {
  const [picked] = file.files;
  file.value = "";
  if (!picked) return;
  try {
    const data = JSON.parse(await picked.text());
    load(tidy(data));
    const poses = (Array.isArray(data.poses) ? data.poses : []).filter((p) =>
      p?.pose?.hips?.length === 3 && p.pose.turns?.length === BONES.length && [...p.pose.hips, ...p.pose.turns.flat()].every(Number.isFinite));
    for (const p of poses) if (!pose.saved.some((s) => s.name === String(p.name))) pose.saved.push({ name: String(p.name).slice(0, 40), pose: { hips: p.pose.hips, turns: p.pose.turns } });
    pose.keep();
    setMode("people");
    shell.toast(`Opened ${picked.name}.`);
  } catch (error) {
    shell.toast(`${picked.name} could not be opened: ${error.message}`, "bad");
  }
};
async function picture(drawings) {
  if (!lab.ready || !view.packet) return;
  let blob = await view.picture();
  if (drawings) {
    const image = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(image.width, image.height);
    const c = canvas.getContext("2d");
    c.drawImage(image, 0, 0);
    c.drawImage(view.top, 0, 0, image.width, image.height);
    blob = await canvas.convertToBlob();
  }
  download(blob, `people-${mode}.png`);
}

// ---- The view ----

/** Which of [id, place] is nearest to a point on the screen, within some pixels. */
const nearest = (x, y) => (places, within) => {
  let found;
  for (const [id, place] of places) {
    const s = view.project(place);
    const far = s ? Math.hypot(s[0] - x, s[1] - y) : Infinity;
    if (far < within) [found, within] = [id, far];
  }
  return found;
};
function personAt(x, y) {
  let [found, best] = [undefined, 26];
  setup.people.forEach((_, k) => {
    const b = lab.bones(k);
    if (!b) return;
    // The middles of the long bones too, or thighs and shins would have holes.
    const spots = b.places.filter((_, j) => !isFinger(j));
    for (const [a, c] of [[7, 8], [8, 9], [26, 27], [27, 28], [44, 45], [45, 46], [48, 49], [49, 50], [0, 3]]) spots.push(b.places[a].map((v, i) => (v + b.places[c][i]) / 2));
    for (const p of spots) {
      const s = view.project(p);
      const far = s ? Math.hypot(s[0] - x, s[1] - y) : Infinity;
      if (far < best) [found, best] = [k, far];
    }
  });
  return found;
}
function floorAt(x, y, height = 0) {
  const { from, way } = rayAt(view.orbit, view.canvas, x, y);
  const t = (height - from[1]) / way[1];
  return t > 0 && t < 200 ? [from[0] + way[0] * t, from[2] + way[2] * t] : undefined;
}

function listen(canvas) {
  let held;
  canvas.addEventListener("pointerdown", (e) => {
    if (playing || !lab.ready || e.button !== 0 || e.shiftKey) return;
    const [x, y] = [e.offsetX, e.offsetY];
    if (mode === "people") {
      if (placing) {
        const spot = floorAt(x, y);
        if (spot && me().plan.points.length < 64) {
          plan({ points: [...me().plan.points, spot] });
          showPerson();
        }
        return e.preventDefault();
      }
      const k = personAt(x, y);
      if (k === undefined) return;
      e.preventDefault();
      choose(k);
      const s = states[k];
      // They hang from the spot that was pressed, so that the pointer stays on it.
      const { from, way } = rayAt(view.orbit, canvas, x, y);
      const t = ((s.at[0] - from[0]) * way[0] + (s.at[2] - from[2]) * way[2]) / (way[0] ** 2 + way[2] ** 2 || 1);
      const height = Math.min(Math.max(from[1] + way[1] * t, s.at[1]), s.at[1] + 1.8);
      const under = floorAt(x, y, height);
      held = { k, x, y, yaw: s.yaw, height, gap: under ? [s.at[0] - under[0], s.at[2] - under[1]] : [0, 0], moved: false };
    } else if (mode === "pose") {
      const b = lab.studioBones();
      if (!b || !showHandles.get() || !pose.press([x, y], nearest(x, y), b)) return;
      e.preventDefault();
      held = { pose: true };
    }
    if (held) canvas.setPointerCapture(e.pointerId);
  }, { capture: true });
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = [e.offsetX, e.offsetY];
    if (!held) return;
    if (held.pose) return pose.drag(rayAt(view.orbit, canvas, x, y), view.orbit.target);
    if (!held.moved && Math.hypot(x - held.x, y - held.y) < 5) return;
    held.moved = true;
    shell.view.classList.add("dragging");
    const to = floorAt(x, y, held.height);
    if (!to) return;
    held.to = [to[0] + held.gap[0], to[1] + held.gap[1]];
    lab.move(held.k, ...held.to, held.yaw);
  });
  const drop = () => {
    if (held?.pose) pose.release();
    if (held?.to) {
      // From now on they start here.
      states = lab.states();
      Object.assign(setup.people[held.k], { at: states[held.k].at, yaw: held.yaw });
      if (trails[held.k]) trails[held.k] = [];
      save();
    }
    held = undefined;
    shell.view.classList.remove("dragging");
  };
  canvas.addEventListener("pointerup", drop);
  canvas.addEventListener("pointercancel", drop);
  canvas.addEventListener("contextmenu", (e) => {
    if (mode !== "people" || playing || !lab.ready) return;
    const k = personAt(e.offsetX, e.offsetY);
    if (k !== undefined) personMenu(e, k);
  });
}

let beat = 0;
const inspect = () => {
  const s = states[chosen];
  if (!s || own.hidden) return;
  read.doing.set(DOING[s.doing]);
  read.speed.set(`${s.speed.toFixed(2)} m/s`);
  read.height.set(`${s.at[1].toFixed(2)} m`);
  read.landing.set(s.landed < 9.9 ? `${s.impact.toFixed(1)} m/s, ${s.landed.toFixed(1)} s ago` : "none lately");
  read.edge.set(s.edge ? `${s.edge.height.toFixed(2)} m` : "none");
  read.hands.set(s.carries ? "hold something" : s.takes ? "could take something" : "empty");
  read.shaken.set(`${s.shaken.toFixed(2)} m/s`);
  const r = s.list < 4 ? recordings?.at(Math.floor(s.frame)) : undefined;
  read.recording.set(s.list === 4 ? "none: falling body" : s.list === 5 ? "none: seat" : r ? `${r.label}, ${Math.floor(s.frame) - r.first}` : "none");
  const fit = s.list === 0 && now.parentElement.open ? lab.fit(chosen) : undefined;
  read.fit.set(fit ? fit.cost.toFixed(2) : "–");
  read.best.set(fit ? `${fit.least.toFixed(2)} (${recordings?.at(fit.best)?.label ?? ""})` : "–");
  if (!bonePart.parentElement.open || !recordings) return;
  const b = lab.bones(chosen);
  if (!b) return;
  BONES.forEach((_, j) => {
    boneRows[j].hidden = isFinger(j) && !fingers.get();
    if (!boneRows[j].hidden) angles(bendOf(recordings.joints, b.turns, j)).forEach((x, i) => cells[j][i].textContent = Math.round(x) || 0);
  });
};

function eachTick() {
  if (mode === "movements") return advance();
  if (mode !== "people") return;
  states = lab.states();
  const s = states[chosen];
  if (s) {
    speedPlot.push(s.speed);
    heightPlot.push(s.at[1]);
  }
  states.forEach((one, k) => {
    const trail = trails[k] ??= [];
    const last = trail.at(-1);
    const at = [one.at[0], one.at[1] + 0.015, one.at[2]];
    if (!last || Math.hypot(at[0] - last[0], at[1] - last[1], at[2] - last[2]) > 0.1) trail.push(at);
    if (trail.length > 160) trail.shift();
  });
}

/** The camera goes with whom it follows. It is told before the picture is drawn. */
function eachPicture() {
  if (mode === "people") {
    if (!states.length || !view.playing) states = lab.states();
    // Something else restarted the lab, such as the engine's own menu.
    if (states.length !== setup.people.length) {
      if (playing) stopPlaying();
      sync();
      states = lab.states();
    }
    if (following && !playing && states[chosen]) glide([states[chosen].at[0], states[chosen].at[1] + 0.95, states[chosen].at[2]]);
  } else if (mode === "movements" && player.follow) {
    const b = lab.studioBones();
    if (b) glide(b.places[0]);
  }
  if (++beat % 6 === 0) {
    if (mode === "people") inspect();
    shell.numbers(`${view.stats.fps.toFixed(0)} fps   ${(view.stats.tick + view.stats.draw).toFixed(1)} ms   ${setup.people.length} people`);
  }
}
function glide(to) {
  const t = view.orbit.target;
  const far = Math.hypot(...to.map((x, i) => x - t[i]));
  if (far < 0.0005) return;
  const share = far > 4 ? 1 : 0.18;
  view.orbit.target = t.map((x, i) => x + (to[i] - x) * share);
  sendCamera();
}

function overlay(c) {
  const pen = new Pen(c, (p) => view.project(p));
  if (mode === "people") {
    drawPeople(pen, { setup, states, chosen, on, everyone, joints: recordings?.joints, bones: (k) => lab.bones(k), trails, playing });
  } else if (recordings) {
    const b = lab.studioBones();
    if (!b) return;
    if (mode === "pose" && showHandles.get()) pose.draw(pen, b);
    if (mode === "movements") {
      if (studioSkeleton.get()) pen.skeleton(recordings.joints, b, { names: on.names });
      const touch = player.recording ? recordings.touch(player.recording.first + Math.round(player.frame)) : 0;
      [47, 51, 9, 28].forEach((bone, i) => touch & (1 << i) && pen.dot(b.places[bone], 5, ["#7fb685", "#e0705c", "#6d9fd8", "#c79be0"][i], "#17181c"));
    }
  }
}

// ---- Start ----

setMode(mode);
showSetup();
shell.busy("Loading the recordings");
fetch("/people.motion", { cache: "no-store" }).then((r) => r.arrayBuffer()).then((bytes) => {
  recordings = new Recordings(bytes);
  movements.fill(recordings.all);
  const wanted = recordings.all.find((r) => r.id === hash.get("recording"));
  if (wanted || mode === "movements") openRecording(wanted ?? recordings.all[0], Number(hash.get("frame")) || 0);
  pose.showBone();
}).catch((error) => shell.trouble(error));

async function build(words) {
  shell.busy(words);
  try {
    if (await view.open("people_lab")) {
      shell.trouble();
      lab.standing = lab.readPose();
      sync();
    }
  } catch (error) {
    // The one that ran before still runs.
    shell.trouble(error);
  }
  shell.busy();
}

/** Everyone starts from where they are now, so that a rebuild goes on instead of starting over. */
function holdPlaces() {
  if (mode === "people") states = lab.states();
  states.forEach((s, k) => setup.people[k] && Object.assign(setup.people[k], { at: s.at, yaw: s.yaw }));
}

try {
  view = await Viewport.create(shell.view);
  lab.view = view;
  view.onerror = (error) => {
    if (playing) stopPlaying();
    shell.trouble(error);
  };
  view.ontick = eachTick;
  view.onpacket = undefined;
  view.onbefore = undefined;
  view.onoverlay = overlay;
  view.orbit.onchange = sendCamera;
  view.orbit.nearest = 0.4;
  view.orbit.farthest = 60;
  // Before each picture, not after: Viewport has no call for that, so this goes in front of its draw.
  const draw = view.draw.bind(view);
  view.draw = () => {
    if (lab.ready) eachPicture();
    draw();
  };
  listen(view.canvas);
  await build("Building the people lab");
  setCamera(memory.get(`people/camera-${mode}`, firstCamera[mode]));
  globalThis.people = { view, lab, get setup() { return setup; }, get states() { return states; } };
} catch (error) {
  shell.busy();
  shell.trouble(error);
}

addEventListener("beforeunload", () => {
  memory.set("people/now", setup);
  if (view) memory.set(`people/camera-${mode}`, camera());
  remember();
});

onChanges((kind, where) => {
  if (!["people", "shell", "engine"].includes(where)) return;
  if (kind === "page") return location.reload();
  if (!view) return;
  if (playing) stopPlaying();
  holdPlaces();
  build(kind === "code" ? "Building the change" : "Loading the new look");
});
