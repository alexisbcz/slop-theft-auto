// A second picture over the first: edges of triangles, and colours that show normals, uv, pieces, parts or materials.
const SHADER = `
struct Look { matrix: mat4x4f, eye: vec3f, paint: u32, wire: u32, chosen: u32 }
struct Copy { position: vec3f, part: u32, rotation: vec4f, layer: u32 }
struct Out {
  @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) edge: vec3f,
  @location(4) @interpolate(flat) id: vec3u,
}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> vertices: array<u32>;
@group(0) @binding(2) var<storage, read> indices: array<u32>;
@group(0) @binding(3) var<storage, read> copies: array<Copy>;

fn rotate(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn number(i: u32) -> f32 { return bitcast<f32>(vertices[i]); }

@vertex fn corner(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Out {
  let v = indices[i] * 8u;
  let c = copies[n];
  let e = unpack2x16snorm(vertices[v + 3u]);
  var d = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let fold = max(-d.z, 0.0);
  d.x += select(fold, -fold, d.x >= 0.0);
  d.y += select(fold, -fold, d.y >= 0.0);
  var out: Out;
  out.world = rotate(c.rotation, vec3f(number(v), number(v + 1u), number(v + 2u))) + c.position;
  out.at = look.matrix * vec4f(out.world, 1.0);
  out.normal = rotate(c.rotation, normalize(d));
  out.uv = vec2f(number(v + 4u), number(v + 5u));
  out.edge = vec3f(vec3u(i % 3u) == vec3u(0u, 1u, 2u));
  out.id = vec3u(vertices[v + 6u] & 255u, vertices[v + 7u], c.part);
  return out;
}

/** A colour of its own for every number, never very dark or pale. */
fn own(n: u32) -> vec3f {
  let h = fract(f32(n) * 0.61803399 + 0.08) * 6.0;
  let c = clamp(vec3f(abs(h - 3.0) - 1.0, 2.0 - abs(h - 2.0), 2.0 - abs(h - 4.0)), vec3f(0.0), vec3f(1.0));
  return mix(vec3f(0.62), c, 0.55) * (0.75 + 0.25 * fract(f32(n) * 0.37));
}

@fragment fn paint(in: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  var color = vec3f(0.0);
  var alpha = 1.0;
  let away = normalize(look.eye - in.world);
  let shade = 0.45 + 0.55 * abs(dot(normalize(in.normal), away));
  switch look.paint {
    case 1u: { color = normalize(in.normal) * 0.5 + 0.5; }
    case 2u: {
      // Squares of 10 cm, with a stronger one every metre.
      let small = floor(in.uv * 10.0);
      let big = floor(in.uv);
      let odd = (small.x + small.y) - 2.0 * floor((small.x + small.y) * 0.5);
      color = mix(vec3f(fract(in.uv), 0.35), own(u32(i32(big.x) * 7 + i32(big.y) * 13 + 1000)), 0.4) * (0.65 + 0.35 * odd) * shade;
    }
    case 3u: { color = own(in.id.y * 5u + in.id.z) * shade; }
    case 4u: { color = own(in.id.z) * shade; }
    case 5u: { color = own(in.id.x) * shade; }
    case 6u: { color = select(vec3f(0.85, 0.15, 0.1), vec3f(0.55, 0.62, 0.68), front) * shade; }
    default: { alpha = 0.0; }
  }
  if look.chosen == in.id.z + 1u {
    color = mix(color * alpha, vec3f(0.88, 0.65, 0.18), 0.4);
    alpha = max(alpha, 0.4);
  }
  if look.wire != 0u {
    let near = in.edge / max(fwidth(in.edge), vec3f(1e-6));
    let line = (1.0 - smoothstep(0.5, 1.4, min(near.x, min(near.y, near.z)))) * 0.9;
    let ink = select(vec3f(1.0, 0.86, 0.5), vec3f(0.04), look.paint != 0u);
    color = mix(color, ink, line);
    alpha = max(alpha, line);
    if look.paint == 0u { color = min(color, vec3f(alpha)); }
  }
  return vec4f(color, alpha);
}`;

export const PAINTS = [["0", "Real materials"], ["1", "Normals"], ["2", "UV, squares of 10 cm"], ["3", "Pieces"], ["4", "Parts"], ["5", "Material numbers"], ["6", "Front and back faces"]];

export class Inspect {
  constructor(device, canvas) {
    Object.assign(this, { device, canvas });
    this.context = canvas.getContext("webgpu");
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: "premultiplied" });
    const module = device.createShaderModule({ code: SHADER });
    this.pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "corner" },
      fragment: { module, entryPoint: "paint", targets: [{ format: this.format }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: 4 },
    });
    this.look = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** `vertices` and `indices` are the buffers that the renderer draws from. */
  show(vertices, indices, scene) {
    const copies = scene.copies.map((c) => c).sort((a, b) => a.part - b.part);
    const n = new Uint32Array(Math.max(1, copies.length) * 12);
    const f = new Float32Array(n.buffer);
    this.draws = [];
    copies.forEach((c, i) => {
      f.set(c.position, i * 12);
      n[i * 12 + 3] = c.part;
      f.set(c.rotation, i * 12 + 4);
      const last = this.draws.at(-1);
      if (last?.part === c.part) last.copies++;
      else this.draws.push({ part: c.part, first: scene.parts[c.part].first, count: scene.parts[c.part].count, from: i, copies: 1 });
    });
    this.copies?.destroy();
    this.copies = this.device.createBuffer({ size: n.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.copies, 0, n);
    this.group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [this.look, vertices, indices, this.copies].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  /** `chosen` is the number of a part, or undefined. */
  draw({ matrix, eye, paint, wire, chosen }) {
    const on = Boolean(this.group && (paint || wire || chosen !== undefined));
    this.canvas.hidden = !on;
    if (!on) return;
    const [width, height] = [this.canvas.clientWidth, this.canvas.clientHeight].map((x) => Math.max(1, Math.round(x * devicePixelRatio)));
    if (this.width !== width || this.height !== height) {
      Object.assign(this, { width, height });
      Object.assign(this.canvas, { width, height });
      for (const t of [this.color, this.depth]) t?.destroy();
      const texture = (format) => this.device.createTexture({ size: [width, height], format, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      [this.color, this.depth] = [texture(this.format), texture("depth32float")];
    }
    const data = new Float32Array(24);
    data.set(matrix);
    data.set(eye, 16);
    new Uint32Array(data.buffer).set([paint, wire ? 1 : 0, chosen === undefined ? 0 : chosen + 1], 19);
    this.device.queue.writeBuffer(this.look, 0, data);
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.color.createView(), resolveTarget: this.context.getCurrentTexture().createView(),
        clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "discard",
      }],
      depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    for (const d of this.draws) pass.draw(d.count, d.copies, d.first, d.from);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
