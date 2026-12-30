// Chrome refuses a shader that asks how a value changes across the screen after a branch, because the neighbouring
// pixels may have gone the other way. Deno's WebGPU does not look, so this does. It is stricter than Chrome: such calls
// must come before the first branch of their function, and so must calls to functions that make them.

const RULED = ["dpdx", "dpdy", "fwidth", "dpdxCoarse", "dpdyCoarse", "fwidthCoarse", "dpdxFine", "dpdyFine", "fwidthFine",
  "textureSample", "textureSampleBias", "textureSampleCompare"];

/** One line for each call that Chrome may refuse. */
export function lateDerivatives(name: string, source: string): string[] {
  const text = source.replace(/\/\/[^\n]*/g, "");
  const functions: { name: string; body: string }[] = [];
  for (const start of text.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const open = text.indexOf("{", start.index);
    let end = open + 1;
    for (let depth = 1; depth > 0 && end < text.length; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
    functions.push({ name: start[1], body: text.slice(open + 1, end - 1) });
  }
  const ruled = new Set(RULED);
  const problems = new Set<string>();
  // Again until nothing new is found, since a caller may stand above what it calls.
  for (let before = -1; before !== ruled.size;) {
    before = ruled.size;
    for (const f of functions) {

      for (const call of f.body.matchAll(/\b(\w+)\s*\(/g)) {
        if (!ruled.has(call[1])) continue;
        ruled.add(f.name);
        // `return f(x)` with nothing before it is not a branch.
        const first = f.body.slice(0, call.index).search(/\b(if|for|while|loop|switch|discard)\b|&&|\|\||\breturn\b[^;]*;/);
        if (first >= 0) problems.add(`${name}.wgsl: ${f.name} calls ${call[1]} after a branch; browsers refuse this`);
      }
    }
  }
  return [...problems];
}
