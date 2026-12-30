// The Pose tab: bend one bone with sliders, or drag hands, feet and hips in the view.
import { h, memory } from "/bench/shell/dom.js";
import { add, cross, dot, scale, sub, unit } from "/bench/shell/math.js";
import * as ui from "/bench/shell/controls.js";
import { angles, bendFromLocal, BONES, fromAngles, isFinger, LIMBS, localFromBend, TWIN } from "./motion.js";
import { textField } from "./fields.js";

const HANDLES = [...LIMBS.map(([bone]) => bone + 2), 0];

export class PoseTab {
  chosen = 7;
  #undo = [];

  constructor({ left, right, lab, shell, joints }) {
    Object.assign(this, { lab, shell, joints });
    this.pose = memory.get("people/pose");
    this.saved = memory.get("people/poses", []);

    const kept = ui.section(left, "Saved poses", { key: "people/poses" });
    const name = textField(kept, "Name", "", () => {});
    ui.button(ui.buttons(kept), { label: "Save pose", main: true, run: () => this.save(name.get()) });
    this.poses = ui.list(kept, {
      choose: (item) => this.change(structuredClone(this.saved[item.id].pose)),
      context: (e, item) => shell.menuAt(e, [{ label: "Delete", run: () => (this.saved.splice(item.id, 1), this.keep()) }]),
    });
    this.keep();
    const bones = ui.section(left, "Bones", { key: "people/pose-bones" });
    this.list = ui.list(bones, { choose: (item) => this.choose(item.id) });
    const group = (i) => i < 6 ? "Body" : isFinger(i) ? (i < 25 ? "Left fingers" : "Right fingers") : i < 25 ? "Left arm" : i < 44 ? "Right arm" : i < 48 ? "Left leg" : "Right leg";
    const order = ["Body", "Left arm", "Right arm", "Left leg", "Right leg", "Left fingers", "Right fingers"];
    this.list.fill(BONES.map((label, id) => ({ id, label, heading: group(id) })).sort((a, b) => order.indexOf(a.heading) - order.indexOf(b.heading) || a.id - b.id));

    this.bend = ui.section(right, "Bone");
    this.sliders = ["Forwards", "Twist", "Sideways"].map((label, i) =>
      ui.slider(this.bend, { label, min: i ? -180 : -90, max: i ? 180 : 90, step: 1, value: 0, change: (x) => this.turnBone(i, x) }));
    const row = ui.buttons(this.bend);
    ui.button(row, { label: "Straighten", run: () => (this.euler = [0, 0, 0], this.apply()) });
    ui.button(row, { label: "Copy to other side", run: () => this.copyAcross() });
    const whole = ui.section(right, "Whole pose");
    whole.append(h("p.hint", {}, "Drag the round handles to move hands, feet and hips. Click a joint to pick its bone."));
    const all = ui.buttons(whole);
    ui.button(all, { label: "Mirror", run: () => this.mirror() });
    ui.button(all, { label: "Undo", run: () => this.undo() });
    ui.button(all, { label: "Start again", run: () => this.reset() });
    this.choose(this.chosen);
  }

  /** The lab started or changed: give it the pose, or take its first one. */
  sync() {
    if (this.pose) this.lab.pose(this.pose);
    else this.pose = this.lab.readPose();
    this.first ??= this.pose && structuredClone(this.pose);
    this.showBone();
  }

  remember() {
    this.#undo.push(structuredClone(this.pose));
    if (this.#undo.length > 100) this.#undo.shift();
  }

  undo() {
    if (!this.#undo.length) return this.shell.toast("Nothing to undo.");
    this.put(this.#undo.pop());
  }

  put(pose) {
    this.pose = pose;
    this.lab.pose(pose);
    this.showBone();
    memory.set("people/pose", pose);
  }

  change(pose) {
    if (this.pose) this.remember();
    this.put(pose);
  }

  reset() {
    // The engine's own standing pose, from the first recorded frame of walking.
    if (this.lab.standing) this.change(structuredClone(this.lab.standing));
  }

  /** Takes over how someone in the world stands right now. */
  take(k) {
    this.lab.copyPose(k);
    const pose = this.lab.readPose();
    if (pose) this.change(pose);
  }

  save(name) {
    if (!this.pose) return;
    this.saved.push({ name: name.trim() || `Pose ${this.saved.length + 1}`, pose: structuredClone(this.pose) });
    this.keep();
    this.shell.toast("Pose saved in this browser.");
  }

  keep() {
    memory.set("people/poses", this.saved);
    this.poses.fill(this.saved.map((p, id) => ({ id, label: p.name })));
  }

  choose(bone) {
    this.chosen = bone;
    this.list.set(bone);
    this.bend.parentElement.querySelector("summary").textContent = BONES[bone][0].toUpperCase() + BONES[bone].slice(1);
    this.showBone();
  }

  showBone() {
    if (!this.pose || !this.joints()) return;
    this.euler = angles(bendFromLocal(this.joints(), this.pose.turns[this.chosen], this.chosen));
    this.sliders.forEach((s, i) => s.set(this.euler[i]));
  }

  turnBone(i, x) {
    if (!this.euler) return;
    this.euler[i] = x;
    this.apply(true);
  }

  apply(sliding = false) {
    if (!this.pose) return;
    // One step back undoes a whole drag of a slider.
    if (!sliding || performance.now() - (this.slid ?? -1e9) > 600) this.remember();
    if (sliding) this.slid = performance.now();
    this.pose.turns[this.chosen] = localFromBend(this.joints(), fromAngles(this.euler), this.chosen);
    this.lab.pose(this.pose);
    this.sliders.forEach((s, n) => s.set(this.euler[n]));
    memory.set("people/pose", this.pose);
  }

  #mirrored(j) {
    const [x, y, z, w] = bendFromLocal(this.joints(), this.pose.turns[TWIN[j]], TWIN[j]);
    return localFromBend(this.joints(), [x, -y, -z, w], j);
  }

  mirror() {
    if (!this.pose) return;
    const [x, y, z] = this.pose.hips;
    this.change({ hips: [-x, y, z], turns: BONES.map((_, j) => this.#mirrored(j)) });
  }

  copyAcross() {
    const other = TWIN[this.chosen];
    if (!this.pose || other === this.chosen) return this.shell.toast("This bone has no other side.");
    const pose = structuredClone(this.pose);
    const [x, y, z, w] = bendFromLocal(this.joints(), pose.turns[this.chosen], this.chosen);
    pose.turns[other] = localFromBend(this.joints(), [x, -y, -z, w], other);
    this.change(pose);
  }

  draw(pen, body) {
    pen.skeleton(this.joints(), body, { chosen: this.chosen });
    pen.words(body.places[this.chosen], [BONES[this.chosen]], "#f2f2f0", { up: 10 });
    for (const bone of HANDLES) pen.dot(body.places[bone], 9, bone === this.held?.bone ? "#e0a52e" : "#e0a52e66", "#e0a52e");
  }

  /** A press in the view. True when it took hold of something. */
  press(at, near, body) {
    const handle = near(HANDLES.map((bone) => [bone, body.places[bone]]), 14);
    if (handle !== undefined) {
      this.remember();
      this.held = { bone: handle, from: body.places[handle], feet: [46, 50].map((b) => body.places[b]) };
      return true;
    }
    const bone = near(BONES.map((_, j) => [j, body.places[j]]).filter(([j]) => !isFinger(j)), 10);
    if (bone === undefined) return false;
    this.choose(bone);
    return true;
  }

  /** Moves what is held, in the plane that faces the camera. */
  drag(ray, target) {
    if (!this.held) return;
    const facing = unit(sub(target, ray.from));
    const along = dot(ray.way, facing);
    if (along < 0.01) return;
    const goal = add(ray.from, scale(ray.way, dot(sub(this.held.from, ray.from), facing) / along));
    if (this.held.bone === 0) {
      this.pose.hips = [goal[0], Math.max(goal[1], 0.1), goal[2]];
      this.lab.pose(this.pose);
      // The feet stay where they were.
      [44, 48].forEach((leg, i) => this.lab.reach(leg, this.held.feet[i]));
    } else {
      this.lab.reach(this.held.bone - 2, goal);
    }
    this.pose = this.lab.readPose();
    this.showBone();
  }

  release() {
    if (this.held) memory.set("people/pose", this.pose);
    this.held = undefined;
  }
}

/** The ray through a pixel of a view that looks through an orbit camera. */
export function rayAt(orbit, canvas, x, y) {
  const [w, t] = [canvas.clientWidth, canvas.clientHeight];
  const high = Math.tan(orbit.fov * Math.PI / 360);
  const eye = orbit.eye;
  const ahead = unit(sub(orbit.target, eye));
  const right = unit(cross(ahead, [0, 1, 0]));
  const up = cross(right, ahead);
  return { from: eye, way: unit(add(ahead, add(scale(right, (x / w * 2 - 1) * high * w / t), scale(up, (1 - y / t * 2) * high)))) };
}
