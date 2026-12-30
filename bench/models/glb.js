// Writes what is on show as a GLB file, for Blender and other tools. Materials are flat colours: the average of each texture.

/** Average colour, roughness and shine of every material, from its row in the shaders and the smallest picture of its texture. */
export function plainMaterials(shaders, pack) {
  const text = Object.values(shaders).join("\n");
  const [size, layers] = new Uint32Array(pack.buffer, pack.byteOffset, 2);
  let at = 16;
  for (let side = size; side > 1; side >>= 1) at += side * side * 4 * layers;
  const linear = (s) => s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  const out = new Map();
  for (const row of text.matchAll(/case (\d+)u: \{ return \w+\(vec3f\(([^)]*)\), ([\d.]+), vec2f\([^)]*\), vec2f\(([^)]*)\), ([\d.]+)/g)) {
    const i = Number(row[1]);
    const color = row[2].split(",").map(Number);
    const rough = row[4].split(",").map(Number);
    out.set(i, {
      color: [0, 1, 2].map((c) => Math.min(1, color[c % color.length] * (Number(row[3]) > 0 && i < layers ? linear(pack[at + i * 4 + c] / 255) : 1))),
      rough: (rough[0] + rough.at(-1)) / 2,
      metal: Number(row[5]),
    });
  }
  return out;
}

/** The colour a corner carries in the upper half of its paint, packed by `stage.shade`. Nothing there means white. */
const shadeOf = (own) => own ? [(own & 31) / 31, (own >> 5 & 63) / 63, (own >> 11 & 31) / 31].map((x) => x * x) : [1, 1, 1];

/** `scene` as in app.js, `names` gives a word for each material number. */
export function glb(scene, title, names, plain) {
  const v = new Float32Array(scene.vertices.buffer, scene.vertices.byteOffset, scene.vertices.length);
  const chunks = [];
  let long = 0;
  const json = {
    asset: { version: "2.0", generator: "slop-theft-auto workbench" }, scene: 0, scenes: [{ name: title, nodes: [] }],
    nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [],
  };
  const store = (array, type, target, extra = {}) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: long, byteLength: bytes.length, target });
    chunks.push(bytes);
    long += bytes.length;
    const width = { VEC3: 3, VEC2: 2, SCALAR: 1 }[type];
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: array instanceof Uint32Array ? 5125 : 5126, count: array.length / width, type, ...extra });
    return json.accessors.length - 1;
  };

  const materials = new Map();
  const material = (id, tint, layer) => {
    const key = `${id} ${tint.join(" ")} ${layer}`;
    if (!materials.has(key)) {
      const p = plain.get(id) ?? { color: [0.8, 0.8, 0.8], rough: 0.8, metal: 0 };
      const glass = layer === 1;
      const color = p.color.map((c, i) => Math.min(1, Math.max(0, c * tint[i])));
      materials.set(key, json.materials.push({
        name: names[id] ?? `material ${id}`,
        pbrMetallicRoughness: {
          baseColorFactor: [...color, glass ? 0.25 : 1], metallicFactor: layer === 2 ? 1 : p.metal, roughnessFactor: layer === 2 ? 0 : p.rough,
        },
        ...(glass ? { alphaMode: "BLEND" } : {}),
        ...(names[id] === "GLOW" ? { emissiveFactor: color } : {}),
      }) - 1);
    }
    return materials.get(key);
  };

  // The corners of a part are written once, however many colours it comes in.
  const shapes = new Map();
  const shape = (n) => {
    if (shapes.has(n)) return shapes.get(n);
    const p = scene.parts[n];
    const [place, normal, uv] = [new Float32Array(p.vertices * 3), new Float32Array(p.vertices * 3), new Float32Array(p.vertices * 2)];
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < p.vertices; i++) {
      const at = (p.from + i) * 8;
      for (let k = 0; k < 3; k++) {
        const x = place[i * 3 + k] = v[at + k];
        low[k] = Math.min(low[k], x);
        high[k] = Math.max(high[k], x);
      }
      const packed = scene.vertices[at + 3];
      const [x, y] = [packed << 16 >> 16, packed >> 16].map((s) => Math.max(s / 32767, -1));
      const z = 1 - Math.abs(x) - Math.abs(y);
      const fold = Math.max(-z, 0);
      const d = [x + (x >= 0 ? -fold : fold), y + (y >= 0 ? -fold : fold), z];
      const size = Math.hypot(...d);
      normal.set(d.map((c) => c / size), i * 3);
      uv.set([v[at + 4], v[at + 5]], i * 2);
    }
    const attributes = {
      POSITION: store(place, "VEC3", 34962, { min: low, max: high }), NORMAL: store(normal, "VEC3", 34962), TEXCOORD_0: store(uv, "VEC2", 34962),
    };
    const byMaterial = new Map();
    for (let i = p.first; i < p.first + p.count; i += 3) {
      const paint = scene.vertices[scene.indices[i] * 8 + 6];
      const look = (paint & 0xffff00ff) >>> 0;
      if (!byMaterial.has(look)) byMaterial.set(look, []);
      byMaterial.get(look).push(scene.indices[i] - p.from, scene.indices[i + 1] - p.from, scene.indices[i + 2] - p.from);
    }
    const primitives = [...byMaterial].map(([look, list]) => ({ id: look & 255, shade: shadeOf(look >>> 16), attributes, indices: store(new Uint32Array(list), "SCALAR", 34963) }));
    shapes.set(n, primitives);
    return primitives;
  };

  const meshes = new Map();
  for (const c of scene.copies) {
    const p = scene.parts[c.part];
    if (!p.count) continue;
    const key = `${c.part} ${c.tint.join(" ")}`;
    if (!meshes.has(key)) {
      meshes.set(key, json.meshes.push({
        name: p.name, primitives: shape(c.part).map(({ id, shade, attributes, indices }) => ({ attributes, indices, material: material(id, c.tint.map((x, i) => x * shade[i]), p.layer) })),
      }) - 1);
    }
    json.scenes[0].nodes.push(json.nodes.push({ name: p.name, mesh: meshes.get(key), translation: c.position, rotation: c.rotation }) - 1);
  }
  json.buffers.push({ byteLength: long });

  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(32);
  padded.set(text);
  const head = (...n) => new Uint32Array(n);
  return new Blob([
    head(0x46546c67, 2, 12 + 8 + padded.length + 8 + long), head(padded.length, 0x4e4f534a), padded, head(long, 0x004e4942), ...chunks,
  ], { type: "model/gltf-binary" });
}
