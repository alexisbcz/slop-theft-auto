// The window around every workbench app: menus, sidebars, dock, status line, command palette and messages.
import { h, memory } from "./dom.js";

const APPS = { demos: "Demos", models: "Models", people: "People" };
const MAC = /Mac/.test(navigator.platform);
const clamp = (x, low, high) => Math.min(Math.max(x, low), high);

/**
 * menus: [{ label, items: [{ label, keys, run, checked, disabled } or "-"] }]. `keys` looks like "mod+shift+s", "space" or
 * "f"; `checked` and `disabled` are functions. Every item is also in the command palette (mod+K) and works by its keys.
 */
export function createShell({ app, menus = [], dock = false }) {
  const root = h("div.shell");
  document.title = `${APPS[app]} · Workbench`;
  const extra = [];
  const panel = (side) => {
    const scroll = h("div.scroll");
    const grip = h("div.grip");
    const box = h(`aside.side.${side}`, {}, scroll, grip);
    resizable(grip, side, (e) => side === "left" ? e.clientX : innerWidth - e.clientX, 180, 560);
    return { box, scroll };
  };
  const resizable = (grip, name, measure, low, high) => {
    const put = (size) => root.style.setProperty(`--${name}`, `${size}px`);
    const saved = memory.get(`${app}/${name}`);
    if (saved) put(saved);
    grip.onpointerdown = (e) => {
      grip.setPointerCapture(e.pointerId);
      grip.classList.add("on");
      grip.onpointermove = (m) => {
        const size = clamp(measure(m), low, high);
        put(size);
        memory.set(`${app}/${name}`, size);
      };
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = null;
        grip.classList.remove("on");
      };
    };
  };
  const [left, right] = [panel("left"), panel("right")];
  const view = h("main.view");
  const toolbar = h("div.toolbar");
  const dockScroll = h("div.scroll");
  const dockGrip = h("div.grip");
  const dockBox = h("section.dock", { hidden: !dock || !memory.get(`${app}/dock-open`, true) }, dockScroll, dockGrip);
  resizable(dockGrip, "dock", (e) => dockBox.getBoundingClientRect().bottom - e.clientY, 80, 600);
  const [said, numbers] = [h("span"), h("span.numbers")];
  const toasts = h("div.toasts", { role: "status" });

  const flip = (name) => () => {
    memory.set(`${app}/${name}`, root.classList.toggle(name));
  };
  for (const name of ["no-left", "no-right"]) root.classList.toggle(name, memory.get(`${app}/${name}`, false));
  const windowMenu = {
    label: "Window",
    items: [
      { label: "Left sidebar", keys: "mod+b", run: flip("no-left"), checked: () => !root.classList.contains("no-left") },
      { label: "Right sidebar", keys: "mod+alt+b", run: flip("no-right"), checked: () => !root.classList.contains("no-right") },
      dock && {
        label: "Bottom panel", keys: "mod+j", checked: () => !dockBox.hidden,
        run: () => memory.set(`${app}/dock-open`, !(dockBox.hidden = !dockBox.hidden)),
      },
      "-",
      { label: "Every command", keys: "mod+k", run: () => palette() },
      { label: "Full screen", run: () => document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen() },
      "-",
      ...Object.entries(APPS).map(([name, label]) => ({
        label: `Go to ${label}`, checked: () => name === app, run: () => location.href = `/bench/${name}/`,
      })),
    ].filter(Boolean),
  };
  const all = [...menus, windowMenu];
  const items = () => [...all.flatMap((m) => m.items.filter((i) => i !== "-").map((i) => ({ ...i, from: m.label }))), ...extra];

  let popup;
  const closeMenu = () => {
    popup?.remove();
    popup = undefined;
    for (const b of bar.querySelectorAll("[aria-expanded]")) b.setAttribute("aria-expanded", "false");
  };
  const openMenu = (menu, button) => {
    closeMenu();
    const { left: x, bottom: y } = button.getBoundingClientRect();
    popup = popupFor(menu.items, x, y + 4, closeMenu);
    button.setAttribute("aria-expanded", "true");
  };
  const bar = h(
    "header.bar", {},
    h("a.home", { href: "/" }, "Workbench"),
    all.map((menu) => {
      const button = h("button.menu-button", { "aria-expanded": "false", "aria-haspopup": "menu" }, menu.label);
      button.onclick = () => button.getAttribute("aria-expanded") === "true" ? closeMenu() : openMenu(menu, button);
      button.onpointerenter = () => popup && openMenu(menu, button);
      return button;
    }),
    h("nav.apps", { "aria-label": "Apps" }, Object.entries(APPS).map(([name, label]) =>
      h("a", { href: `/bench/${name}/`, "aria-current": name === app ? "page" : undefined }, label))),
  );
  addEventListener("pointerdown", (e) => popup && !popup.contains(e.target) && !bar.contains(e.target) && closeMenu());

  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && popup) return closeMenu();
    if (document.querySelector("dialog[open]") || document.pointerLockElement) return;
    const typing = e.target.matches?.("input:not([type=range], [type=checkbox]), select, textarea, [contenteditable]");
    for (const item of items()) {
      if (!item.keys || !pressed(e, item.keys)) continue;
      // Plain keys belong to whoever is typing, and to a demo that is being played.
      if (!/mod\+/.test(item.keys) && (typing || view.dataset.keys === "demo")) continue;
      e.preventDefault();
      if (!e.repeat && !item.disabled?.()) item.run();
      return;
    }
  });

  function palette() {
    closeMenu();
    const input = h("input", { type: "text", placeholder: "Type a command", "aria-label": "Type a command" });
    const list = h("ul", { role: "listbox" });
    const dialog = h("dialog.palette", {}, input, list);
    let [found, at] = [[], 0];
    const choose = (item) => {
      dialog.close();
      item?.run();
    };
    const show = () => {
      const words = input.value.toLowerCase().split(/\s+/);
      found = items().filter((i) => !i.disabled?.() && words.every((w) => `${i.from ?? ""} ${i.label}`.toLowerCase().includes(w)));
      at = clamp(at, 0, Math.max(found.length - 1, 0));
      list.replaceChildren(...found.map((item, i) =>
        h("li", { role: "option", "aria-selected": String(i === at), onclick: () => choose(item) },
          h("small", {}, item.from ?? ""), item.label, item.keys && h("kbd", {}, keyLabel(item.keys)))));
      list.children[at]?.scrollIntoView({ block: "nearest" });
    };
    input.oninput = () => (at = 0, show());
    dialog.onkeydown = (e) => {
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (move) (at += move, show(), e.preventDefault());
      if (e.key === "Enter") (e.preventDefault(), choose(found[at]));
    };
    dialog.onclick = (e) => e.target === dialog && dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    show();
  }

  root.append(bar, left.box, h("div.middle", {}, toolbar, view, dockBox), right.box, h("footer.status", {}, said, numbers));
  document.body.append(root, toasts);

  let [busy, trouble] = [undefined, undefined];
  const shell = {
    root, view, toolbar, left: left.scroll, right: right.scroll, dock: dockScroll,
    /** Bottom line: words on the left, numbers on the right. */
    status: (text) => said.textContent = text,
    numbers: (text) => numbers.textContent = text,
    toast(text, kind = "") {
      const note = h("div", { class: kind }, text);
      toasts.append(note);
      setTimeout(() => note.remove(), kind === "bad" ? 9000 : 3500);
    },
    /** Covers the view while something is prepared. Without a text it goes away. */
    busy(text) {
      busy?.remove();
      busy = text ? h("div.busy", { role: "status" }, text) : undefined;
      if (busy) view.append(busy);
    },
    /** Shows an error over the view until the next call without one. */
    trouble(error) {
      trouble?.remove();
      trouble = error ? h("pre.trouble", { role: "alert" }, String(error.message ?? error)) : undefined;
      if (trouble) view.append(trouble);
      if (error) console.error(error);
    },
    /** Adds something to the command palette that is in no menu. Returns a function that takes it out again. */
    command(item) {
      extra.push(item);
      return () => extra.splice(extra.indexOf(item), 1);
    },
    /** Right-click menu. */
    menuAt(e, entries) {
      e.preventDefault();
      closeMenu();
      popup = popupFor(entries, e.clientX, e.clientY, closeMenu);
    },
    palette,
  };
  return shell;
}

function popupFor(items, x, y, close) {
  const popup = h("div.popup", { role: "menu" }, items.map((item) => item === "-" ? h("hr") : h(
    "button",
    { role: "menuitem", disabled: Boolean(item.disabled?.()), onclick: () => (close(), item.run()) },
    h("span.tick", {}, item.checked?.() ? "✓" : ""), item.label, item.keys && h("kbd", {}, keyLabel(item.keys)),
  )));
  popup.onkeydown = (e) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!move) return;
    e.preventDefault();
    const buttons = [...popup.querySelectorAll("button:enabled")];
    buttons.at((buttons.indexOf(document.activeElement) + move) % buttons.length)?.focus();
  };
  document.body.append(popup);
  popup.style.left = `${Math.max(4, Math.min(x, innerWidth - popup.offsetWidth - 4))}px`;
  popup.style.top = `${Math.max(4, Math.min(y, innerHeight - popup.offsetHeight - 4))}px`;
  popup.querySelector("button:enabled")?.focus();
  return popup;
}

function pressed(e, keys) {
  const parts = keys.split("+");
  const key = parts.pop();
  const has = (name) => parts.includes(name);
  const mod = MAC ? e.metaKey : e.ctrlKey;
  if (has("mod") !== mod || has("alt") !== e.altKey || (has("shift") !== e.shiftKey && key.length > 1)) return false;
  if (key.length === 1 && has("shift") !== e.shiftKey && /[a-z]/.test(key)) return false;
  // With Option held, a Mac types another character, so fall back to the place of the key.
  return e.key.toLowerCase() === (key === "space" ? " " : key) || (e.altKey && e.code === `Key${key.toUpperCase()}`);
}

function keyLabel(keys) {
  const names = MAC ? { mod: "⌘", alt: "⌥", shift: "⇧" } : { mod: "Ctrl ", alt: "Alt ", shift: "Shift " };
  const more = { space: "Space", arrowleft: "←", arrowright: "→", arrowup: "↑", arrowdown: "↓", escape: "Esc" };
  return keys.split("+").map((k) => names[k] ?? more[k] ?? k.toUpperCase()).join("");
}
