// Saves in this browser: one localStorage entry for each slot of each demo, as base64. Unlike a database it is written
// before the call returns, so a save made while the page closes is not lost.
const SLOTS = 16;
const place = (name, slot) => `stage/${name}/saves/${slot}`;

/** Hands all saves to the demo. */
export function fillSaves(demo, name) {
  const files = [];
  for (let slot = 1; slot <= SLOTS; slot++) {
    const text = localStorage.getItem(place(name, slot));
    if (text) files.push([slot, unpack(text)]);
  }
  demo.tellSaves(files);
}

/** Keeps what the demo saved since the last call, and tells it how that went. */
export function storeSaves(demo, name) {
  // At most one round for each slot, whatever the demo says.
  for (let i = 0; i < SLOTS; i++) {
    const fresh = demo.fresh();
    if (!fresh) return;
    let stored = true;
    try {
      localStorage.setItem(place(name, fresh.slot), pack(fresh.file));
    } catch (error) {
      // No room left, or a browser that keeps nothing.
      console.error(`save ${fresh.slot} was not written:`, error);
      stored = false;
    }
    demo.answer(fresh.slot, stored);
  }
}

function pack(bytes) {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}

/** An entry that is no base64 gives an empty file, which the demo shows as damaged. */
function unpack(text) {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}
