import { h } from "/bench/shell/dom.js";

let count = 0;
/** A line of text. `change` is called when someone is done with it. */
export function textField(parent, label, value, change) {
  const id = `text-${++count}`;
  const input = h("input", { type: "text", id, value, maxLength: 40, onchange: () => change(input.value) });
  // With braces: a handler that returns false stops the letter from being typed.
  input.onkeydown = (e) => {
    if (e.key === "Enter") input.blur();
  };
  parent.append(h("div.row", {}, h("label", { for: id }, label), input));
  return { get: () => input.value, set: (x) => document.activeElement !== input && (input.value = x), el: input };
}
