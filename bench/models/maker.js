// Makes models away from the page, in a copy of the lab of its own. A slow model does not hold up the view, and one
// that fails takes only this copy with it.
import { Demo } from "/engine/host_web/demo.js";
import { nothing, readTable, widen } from "./table.js";
import { add, turn } from "../shell/math.js";

const [MAKE, CATALOGUE, MODEL, TABLE, NAMES] = [102, 1, 2, 3, 4];
/** Above this many corners in all copies together, sizes are taken from boxes, which is a little too large for turned parts. */
const EXACT = 1.5e6;
let module, lab;

async function start() {
  const instance = await WebAssembly.instantiate(module, {});
  lab = new Demo(instance.exports, new Uint8Array(), 1);
}

function ask(what) {
  const { x, handle } = lab;
  for (let size = 1 << 20;;) {
    const at = x.blood_alloc(size, 16) >>> 0;
    if (!at) throw new Error("The lab ran out of memory.");
    const n = x.lab_ask(handle, what, at, size);
    const out = n < 0 ? undefined : new Uint8Array(x.memory.buffer, at, n).slice();
    x.blood_free(at, size);
    if (out) return out;
    size = -n;
  }
}
const words = (what) => JSON.parse(new TextDecoder().decode(ask(what)));

function request(id, values, texts) {
  const letters = (s) => {
    const raw = new TextEncoder().encode(s);
    const out = new Uint8Array(4 + Math.ceil(raw.length / 4) * 4);
    new DataView(out.buffer).setUint32(0, raw.length, true);
    out.set(raw, 4);
    return out;
  };
  const count = (n) => new Uint8Array(new Uint32Array([n]).buffer);
  const pieces = [letters(id), count(values.length), new Uint8Array(new Float32Array(values).buffer), count(texts.length), ...texts.map(letters)];
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) (out.set(p, at), at += p.length);
  return out;
}

function make({ id, values, texts }) {
  const start = performance.now();
  lab.tell(MAKE, request(id, values, texts));
  const [model, table, { names, code }] = [ask(MODEL), readTable(ask(TABLE).buffer), words(NAMES)];
  const took = performance.now() - start;
  const count = new DataView(model.buffer).getUint32(4, true);
  const vertices = new Uint32Array(model.buffer, 16, count * 8);
  const indices = new Uint32Array(model.buffer, 16 + count * 32);
  const v = new Float32Array(model.buffer, 16, count * 8);
  const seen = {};
  table.parts.forEach((p, n) => {
    const box = nothing();
    const materials = new Set();
    let [first, last] = [Infinity, -1];
    for (let i = p.first; i < p.first + p.count; i++) {
      first = Math.min(first, indices[i]);
      last = Math.max(last, indices[i]);
    }
    for (let i = first; i <= last; i++) {
      widen(box, [v[i * 8], v[i * 8 + 1], v[i * 8 + 2]]);
      materials.add(vertices[i * 8 + 6] & 255);
    }
    const name = names[n] ?? "part";
    seen[name] = (seen[name] ?? 0) + 1;
    Object.assign(p, box, { from: last < 0 ? 0 : first, vertices: Math.max(0, last - first + 1), materials: [...materials], name, key: `${name} ${seen[name]}`, copies: 0 });
  });
  const exact = table.copies.reduce((n, c) => n + table.parts[c.part].vertices, 0) < EXACT;
  for (const c of table.copies) {
    const p = table.parts[c.part];
    p.copies++;
    const box = Object.assign(c, nothing());
    const put = (at) => widen(box, add(turn(c.rotation, at), c.position));
    if (!p.count) continue;
    if (exact) for (let i = p.from; i < p.from + p.vertices; i++) put([v[i * 8], v[i * 8 + 1], v[i * 8 + 2]]);
    else for (let i = 0; i < 8; i++) put([0, 1, 2].map((k) => (i >> k & 1 ? p.high : p.low)[k]));
  }
  return { vertices, indices, ...table, code, took };
}

onmessage = async ({ data }) => {
  try {
    if (data.wasm) {
      module = await WebAssembly.compile(data.wasm);
      await start();
      postMessage({ catalogue: words(CATALOGUE) });
      return;
    }
    const made = make(data);
    postMessage({ ticket: data.ticket, made }, [made.vertices.buffer]);
  } catch (error) {
    // The copy may be broken halfway through, so the next request gets a new one.
    if (module) await start();
    postMessage({ ticket: data.ticket, error: String(error.message ?? error) });
  }
};
