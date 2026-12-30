// What the sidebars are made of. Each maker adds itself to `parent` and returns { el, get, set }. `set` never calls `change`.
import { h, icon, memory } from "./dom.js";

let count = 0;
const row = (parent, label, control, wide = false) => {
  const id = control.id ||= `control-${++count}`;
  const el = h(wide ? "div.row.whole" : "div.row", {}, label && h("label", { for: id, title: label }, label), control);
  parent.append(el);
  return el;
};

/** A part that folds. Returns its body. Remembers whether it was open when given a `key`. */
export function section(parent, title, { open = true, key } = {}) {
  const body = h("div.body");
  const el = h("details.section", { open: key ? memory.get(`open/${key}`, open) : open }, h("summary", {}, title), body);
  if (key) el.ontoggle = () => memory.set(`open/${key}`, el.open);
  parent.append(el);
  return body;
}

/** Slider with a number beside it. Double-click the slider to go back to the first value. */
export function slider(parent, { label, min, max, step = 0.01, value, change = () => {} }) {
  const first = value;
  const range = h("input", { type: "range", min: String(min), max: String(max), step: String(step), "aria-label": label });
  const number = h("input", { type: "number", min: String(min), max: String(max), step: String(step) });
  const digits = Math.max(0, (String(step).split(".")[1] ?? "").length);
  const set = (x) => {
    value = Math.min(Math.max(Number(x) || 0, min), max);
    range.value = value;
    if (document.activeElement !== number) number.value = value.toFixed(digits);
    range.style.setProperty("--part", `${(value - min) / (max - min) * 100}%`);
  };
  const take = (x) => (set(x), change(value));
  range.oninput = () => take(range.value);
  range.ondblclick = () => take(first);
  number.onchange = () => {
    take(number.value);
    number.value = value.toFixed(digits);
  };
  const both = h("div.slide", {}, range, number);
  const el = row(parent, label, both);
  number.id = `control-${++count}`;
  el.querySelector("label").htmlFor = number.id;
  set(value);
  return { el, get: () => value, set };
}

export function toggle(parent, { label, value = false, change = () => {} }) {
  const input = h("input", { type: "checkbox", checked: value, onchange: () => change(input.checked) });
  return { el: row(parent, label, input), get: () => input.checked, set: (x) => input.checked = Boolean(x) };
}

/** `options` are strings or [value, label]. */
export function select(parent, { label, options, value, change = () => {} }) {
  const input = h("select", { onchange: () => change(input.value) });
  const fill = (list) => input.replaceChildren(...list.map((o) => {
    const [v, text] = Array.isArray(o) ? o : [o, o];
    return h("option", { value: String(v) }, text);
  }));
  fill(options);
  if (value !== undefined) input.value = value;
  return { el: row(parent, label, input), get: () => input.value, set: (x) => input.value = x, fill };
}

/** A few choices side by side. */
export function choice(parent, { label, options, value, change = () => {} }) {
  const group = h("div.group", { role: "group", "aria-label": label ?? "" });
  const buttons = options.map((o) => {
    const [v, text] = Array.isArray(o) ? o : [o, o];
    const b = h("button.button", { onclick: () => (set(v), change(v)) }, text);
    return [v, b];
  });
  const set = (x) => {
    value = x;
    for (const [v, b] of buttons) {
      b.classList.toggle("on", v === x);
      b.setAttribute("aria-pressed", String(v === x));
    }
  };
  group.append(...buttons.map(([, b]) => b));
  set(value);
  return { el: label ? row(parent, label, group) : (parent.append(group), group), get: () => value, set };
}

/** `value` is "#rrggbb". */
export function color(parent, { label, value, change = () => {} }) {
  const input = h("input", { type: "color", value, oninput: () => change(input.value) });
  return { el: row(parent, label, input), get: () => input.value, set: (x) => input.value = x };
}

/** `icon` is a name from dom.js. An icon alone still needs a label, for its tooltip. */
export function button(parent, { label, icon: name, main = false, run, words = !name }) {
  const el = h("button.button", { title: label, "aria-label": label, onclick: run }, name && icon(name), words && label);
  if (!words) el.classList.add("icon");
  if (main) el.classList.add("main");
  parent.append(el);
  return { el, on: (x) => el.classList.toggle("on", x), icon: (n) => el.querySelector("svg").replaceWith(icon(n)) };
}

export const buttons = (parent) => parent.appendChild(h("div.buttons"));

/** A number or a word that the app keeps up to date. */
export function readout(parent, label) {
  const output = h("output");
  const el = h("div.row", {}, h("span.name", {}, label), output);
  parent.append(el);
  let last;
  return { el, set: (text) => text !== last && (output.textContent = last = text) };
}

/** Search field and list. Items are { id, label, about, note, picture, heading }; `heading` starts a group. */
export function list(parent, { search, choose = () => {}, context }) {
  const input = search && h("input", { type: "search", placeholder: search, "aria-label": search, oninput: () => show() });
  const ul = h("ul.list", { role: "listbox", tabIndex: 0 });
  const empty = h("div.empty", { hidden: true });
  if (input) parent.append(h("div.find", {}, input));
  parent.append(ul, empty);
  let [items, chosen, shown] = [[], undefined, []];
  const show = () => {
    const words = (input?.value ?? "").toLowerCase().split(/\s+/);
    shown = items.filter((i) => words.every((w) => `${i.heading ?? ""} ${i.label} ${i.about ?? ""}`.toLowerCase().includes(w)));
    let heading;
    ul.replaceChildren(...shown.flatMap((item) => {
      const li = h(
        "li", { role: "option", "aria-selected": String(item.id === chosen), title: item.about, onclick: () => pick(item) },
        item.picture && h("img", { src: item.picture, alt: "", loading: "lazy" }),
        h("span.text", {}, item.label, item.about && h("small", {}, item.about)),
        item.note && h("span.note", {}, item.note),
      );
      if (context) li.oncontextmenu = (e) => context(e, item);
      const top = item.heading && item.heading !== heading ? h("li.heading", { role: "presentation" }, item.heading) : undefined;
      heading = item.heading;
      return top ? [top, li] : [li];
    }));
    empty.hidden = shown.length > 0;
    empty.textContent = items.length ? "Nothing matches." : "Nothing here yet.";
  };
  const pick = (item) => (set(item.id), choose(item));
  const set = (id) => {
    if (id === chosen) return;
    chosen = id;
    show();
    ul.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  };
  ul.onkeydown = (e) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!move || !shown.length) return;
    e.preventDefault();
    const at = shown.findIndex((i) => i.id === chosen);
    pick(shown[Math.min(Math.max(at + move, 0), shown.length - 1)]);
  };
  return { el: ul, get: () => chosen, set, fill: (next) => (items = next, show()) };
}

/** A line that moves to the left as values arrive. Give `max` for a fixed scale. */
export function plot(parent, { label, unit = "", max, min = 0, digits = 1, color: ink = "#e0a52e", length = 240 }) {
  const [canvas, output] = [h("canvas"), h("output")];
  parent.append(h("div.plot", {}, h("header", {}, h("span", {}, label), output), canvas));
  const values = [];
  return {
    clear: () => values.length = 0,
    push(value) {
      values.push(value);
      if (values.length > length) values.shift();
      if (!canvas.clientWidth) return;
      output.textContent = `${value.toFixed(digits)} ${unit}`;
      const [w, t] = [canvas.clientWidth * devicePixelRatio, canvas.clientHeight * devicePixelRatio];
      if (canvas.width !== w || canvas.height !== t) [canvas.width, canvas.height] = [w, t];
      const c = canvas.getContext("2d");
      const top = max ?? Math.max(...values, min + 1e-6) * 1.15;
      c.clearRect(0, 0, w, t);
      c.beginPath();
      values.forEach((v, i) => c.lineTo(i / (length - 1) * w, t - (v - min) / (top - min) * (t - 4) - 2));
      c.strokeStyle = ink;
      c.lineWidth = 1.5 * devicePixelRatio;
      c.stroke();
    },
  };
}
