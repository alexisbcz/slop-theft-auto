// Measures how far apart two pictures are.

export interface Difference {
  /** Largest step between two colour channels, out of 255. */
  worst: number;
  /** Share of pixels, 0..1, with a channel more than `VISIBLE` steps apart. */
  visible: number;
  /** Share of pixels that are not exactly equal. */
  unequal: number;
}

/** Steps out of 255 that nobody notices, even side by side. */
export const VISIBLE = 4;
/** Two renderers match when fewer pixels than this differ visibly: edges round differently. */
export const ALLOWED = 0.0005;

export function difference(a: Uint8Array, b: Uint8Array): Difference {
  if (a.length !== b.length) return { worst: 255, visible: 1, unequal: 1 };
  let [worst, visible, unequal] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > worst) worst = d;
    if (d > 0) unequal++;
    if (d > VISIBLE) visible++;
  }
  const pixels = a.length / 4;
  return { worst, visible: visible / pixels, unequal: unequal / pixels };
}

/** The difference made visible: black where equal, 32 times brighter elsewhere. */
export function differencePicture(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = i % 4 === 3 ? 255 : Math.min(255, Math.abs(a[i] - b[i]) * 32);
  return out;
}

export const describe = (d: Difference) =>
  `${(d.unequal * 100).toFixed(3)}% of pixels differ, ${(d.visible * 100).toFixed(4)}% visibly, worst step ${d.worst}/255`;
