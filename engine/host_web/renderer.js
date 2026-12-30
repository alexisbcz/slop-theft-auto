// Draws packets with WebGPU by following graph.json. It knows nothing about any demo.
// The same file runs in the browser and, without a window, in Deno.

const MAGIC = 0x46415453;

export class Renderer {
  /** Size the scene is drawn at. Smaller than the output when `resize` is given a scale. */
  renderWidth = 0;
  renderHeight = 0;
  /** Measures every pass while it is set, see tools.js. */
  meter;

  /** `assets` is { graph, shaders: {name: wgsl} } and the bytes { font, mesh, body, materials } and maybe { model, light }. */
  static async create(device, assets) {
    const r = new Renderer(device, assets);
    await r.loadShaders(assets.graph, assets.shaders);
    return r;
  }

  constructor(device, { graph, font, mesh, body, model, materials, light }) {
    this.device = device;
    this.graph = graph;
    this.textures = {};
    this.buffers = {};
    this.samplers = {};
    const U = GPUBufferUsage;
    // Both meshes are: vertex count, index count, 32 bytes per vertex, then the indices.
    const load = (bytes, name) => {
      const head = new DataView(bytes.buffer, bytes.byteOffset);
      const end = 8 + head.getUint32(0, true) * 32;
      this.buffers[name] = this.#buffer(bytes.subarray(8, end), U.STORAGE);
      return { count: head.getUint32(4, true), indices: this.#buffer(bytes.subarray(end), U.INDEX) };
    };
    this.meshes = { shapes: load(mesh, "vertices"), people: load(body, "skin") };

    if (model) {
      const head = new DataView(model.buffer, model.byteOffset);
      const end = 16 + head.getUint32(4, true) * 32;
      this.buffers.model = this.#buffer(model.subarray(16, end), U.STORAGE);
      this.modelIndices = this.#buffer(model.subarray(end), U.INDEX);
    }
    this.#loadMaterials(graph.materials, materials);
    this.#loadLight(graph.light, light);

    const f = graph.font;
    if (font.length !== f.width * f.height) throw new Error("the font atlas has the wrong size");
    const atlas = device.createTexture({
      size: [f.width, f.height],
      format: f.format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: atlas }, font, { bytesPerRow: f.width }, [f.width, f.height]);
    this.textures[f.name] = atlas;
    for (const [name, s] of Object.entries(graph.samplers)) {
      this.samplers[name] = device.createSampler({
        minFilter: s.filter,
        magFilter: s.filter,
        mipmapFilter: s.mip,
        addressModeU: s.address,
        addressModeV: s.address,
        compare: s.compare,
      });
    }
  }

  /** Size, layers, mips and a spare word, then for colour and for detail: every mip, largest first, all layers in each. */
  #loadMaterials(names, bytes) {
    const [size, layers, mips] = new Uint32Array(bytes.buffer, bytes.byteOffset, 3);
    let at = 16;
    for (const kind of ["color", "detail"]) {
      const texture = this.textures[names[kind]] = this.device.createTexture({
        label: names[kind],
        size: [size, size, layers],
        mipLevelCount: mips,
        format: kind === "color" ? "rgba8unorm-srgb" : "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      for (let mip = 0; mip < mips; mip++) {
        const side = Math.max(1, size >> mip);
        const length = side * side * 4 * layers;
        this.device.queue.writeTexture(
          { texture, mipLevel: mip },
          bytes.subarray(at, at + length),
          { bytesPerRow: side * 4, rowsPerImage: side },
          [side, side, layers],
        );
        at += length;
      }
    }
  }

  /** What tools/light wrote: magic, version, width, height, layers, sight width and height, bytes of the description;
   * then the description, the layers and the sight picture. Without it, everything is one empty texel. */
  #loadLight(names, bytes) {
    const head = bytes ? new Uint32Array(bytes.buffer, bytes.byteOffset, 8) : [0x4554494c, 1, 1, 1, 1, 1, 1, names.info_bytes];
    const [magic, version, width, height, layers, sightWidth, sightHeight, about] = head;
    if (magic !== 0x4554494c || version !== 1 || about !== names.info_bytes) throw new Error("damaged light file");
    this.lightSize = [width, height];
    this.hasLight = Boolean(bytes);
    let at = 32;
    const take = (length) => bytes ? bytes.subarray(at, at += length) : new Uint8Array(length);
    this.buffers[names.info] = this.#buffer(take(about), GPUBufferUsage.UNIFORM);
    const picture = (name, format, size, texel) => {
      const texture = this.textures[name] = this.device.createTexture({
        label: name,
        size,
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const row = size[0] * texel;
      this.device.queue.writeTexture({ texture }, take(row * size[1] * size[2]), { bytesPerRow: row, rowsPerImage: size[1] }, size);
    };
    picture(names.parts, "rgba16float", [width, height, layers], 8);
    picture(names.sight, "rg16float", [sightWidth, sightHeight, 1], 4);
  }

  #buffer(bytes, usage) {
    const buffer = this.device.createBuffer({ size: bytes.length, usage: usage | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buffer, 0, bytes);
    return buffer;
  }

  /** Builds every pipeline, or throws and leaves the old ones in place. */
  async loadShaders(graph, shaders) {
    this.device.pushErrorScope("validation");
    const modules = {};
    const pipelines = new Map();
    for (const pass of graph.passes) {
      const color = pass.color && (graph.textures[pass.color.texture] ?? { format: "rgba8unorm" });
      const depth = pass.depth && graph.textures[pass.depth.texture];
      for (const draw of pass.draws) {
        const module = modules[draw.shader] ??= this.device.createShaderModule({
          label: draw.shader,
          code: shaders[draw.shader],
        });
        const one = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
        pipelines.set(
          draw,
          this.device.createRenderPipeline({
            label: draw.vertex,
            layout: "auto",
            vertex: { module, entryPoint: draw.vertex },
            fragment: draw.fragment && {
              module,
              entryPoint: draw.fragment,
              targets: [{
                format: color.format,
                blend: draw.blend ? { color: one, alpha: one } : undefined,
                writeMask: draw.paint === false ? 0 : GPUColorWrite.ALL,
              }],
            },
            primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: draw.cull ?? "none" },
            depthStencil: depth && {
              format: depth.format,
              depthCompare: draw.depth,
              depthWriteEnabled: draw.depth !== "always" && draw.write !== false,
            },
            multisample: { count: (color ?? depth).samples ?? 1 },
          }),
        );
      }
    }
    const error = await this.device.popErrorScope();
    if (error) throw new Error(error.message);
    this.graph = graph;
    this.pipelines = pipelines;
    this.groups = new Map();
  }

  /** `scale` below 1 draws fewer pixels and rebuilds the full size before the text goes on. */
  resize(width, height, scale = 1) {
    if (this.width === width && this.height === height && this.scale === scale) return;
    [this.width, this.height, this.scale] = [width, height, scale];
    [this.renderWidth, this.renderHeight] = [width, height].map((x) => Math.max(1, Math.round(x * scale)));
    for (const [name, t] of Object.entries(this.graph.textures)) {
      const size = t.size === "light" ? this.lightSize : t.size;
      const fixed = Array.isArray(size);
      if (fixed && this.textures[name]) continue;
      this.textures[name]?.destroy();
      const samples = t.samples ?? 1;
      const G = GPUTextureUsage;
      this.textures[name] = this.device.createTexture({
        label: name,
        size: fixed ? size : [this.renderWidth, this.renderHeight],
        format: t.format,
        sampleCount: samples,
        usage: G.RENDER_ATTACHMENT | (samples === 1 ? G.TEXTURE_BINDING : 0) | (name === "image" ? G.COPY_SRC : 0),
      });
    }
    if (this.enlarged) this.enlarged.destroy();
    this.enlarged = scale === 1 ? undefined : this.device.createTexture({
      label: "output",
      size: [width, height],
      format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.textures.output = this.enlarged ?? this.textures.image;
    this.groups = new Map();
  }

  #fill(name, bytes, usage) {
    let buffer = this.buffers[name];
    if (!buffer || buffer.size < bytes.length) {
      buffer?.destroy();
      buffer = this.buffers[name] = this.device.createBuffer({
        label: name,
        size: Math.max(bytes.length * (name === "globals" ? 1 : 2), 256),
        usage: usage | GPUBufferUsage.COPY_DST,
      });
      this.groups = new Map();
    }
    if (bytes.length) this.device.queue.writeBuffer(buffer, 0, bytes);
  }

  #group(draw) {
    let group = this.groups.get(draw);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.pipelines.get(draw).getBindGroupLayout(0),
        entries: draw.bind.map((name) => ({
          binding: this.graph.bindings[name],
          resource: this.buffers[name]
            ? { buffer: this.buffers[name] }
            : this.textures[name]?.createView() ?? this.samplers[name],
        })),
      });
      this.groups.set(draw, group);
    }
    return group;
  }

  /** Records one image into `encoder` and returns the texture that will hold it. */
  draw(packet, encoder) {
    const layout = this.graph.packet;
    const head = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    if (packet.length < layout.header || head.getUint32(0, true) !== MAGIC) {
      throw new Error("the demo did not return a frame packet");
    }
    const version = head.getUint32(4, true);
    if (version !== layout.version) throw new Error(`packet version ${version}, graph.json has ${layout.version}`);
    const shapes = head.getUint32(8, true);
    const glyphs = head.getUint32(12, true);
    const people = head.getUint32(24, true);
    const signs = head.getUint32(28, true);
    const placements = head.getUint32(32, true);
    // Every view has its own list of draws, one after another.
    const layers = {};
    const firsts = {};
    let listed = 0;
    [
      "solid", "solid_sun", "solid_far", "glass", "mirrors", "solid_in_first",
      "mirrors_in_first", "glass_in_first", "solid_in_second", "mirrors_in_second", "glass_in_second",
    ].forEach((name, i) => {
      firsts[name] = listed;
      listed += layers[name] = head.getUint32(36 + i * 4, true);
    });
    const lamps = head.getUint32(80, true);
    const lit = head.getUint32(84, true);
    // Where on the screen each mirror is: left, top, width, height.
    const windows = [88, 104].map((at) => [0, 4, 8, 12].map((o) => head.getUint32(at + o, true)));
    if (lit && !this.hasLight) throw new Error("the demo shows light, but nobody worked it out: is stage_light missing?");
    let at = layout.header;
    const take = (bytes) => packet.subarray(at, at += bytes);
    this.#fill("globals", take(layout.globals), GPUBufferUsage.UNIFORM);
    this.#fill("shapes", take(shapes * layout.shape), GPUBufferUsage.STORAGE);
    this.#fill("glyphs", take(glyphs * layout.glyph), GPUBufferUsage.STORAGE);
    this.#fill("people", take(people * layout.person), GPUBufferUsage.STORAGE);
    this.#fill("bones", take(people * layout.bones * layout.bone), GPUBufferUsage.STORAGE);
    this.#fill("signs", take(signs * layout.sign), GPUBufferUsage.STORAGE);
    this.#fill("placements", take(placements * layout.placement), GPUBufferUsage.STORAGE);
    const list = take(listed * layout.draw);
    const draws = new DataView(list.buffer, list.byteOffset, list.byteLength);
    this.#fill("lamps", take(lamps * layout.lamp), GPUBufferUsage.STORAGE);
    const amounts = { shapes, glyphs, people, signs };
    if (at !== packet.length) throw new Error("the frame packet has the wrong length");

    this.meter?.begin({ shapes, glyphs, people, signs, lamps, copies: placements, width: this.renderWidth, height: this.renderHeight });
    for (const pass of this.graph.passes) {
      if (pass.view !== undefined && head.getUint32(124, true) !== pass.view) continue;
      if (pass.name === "enlarge" && !this.enlarged) continue;
      if (pass.mirror !== undefined && !windows[pass.mirror][2]) continue;
      if (pass.when === "lit" && !lit) continue;
      const { color, depth } = pass;
      const view = (name) => this.textures[name].createView();
      const { cost, clocks } = this.meter?.pass(pass.name) ?? {};
      const count = (indices, copies) => {
        if (!cost) return;
        cost.triangles += indices / 3 * copies;
        cost.copies += copies;
        cost.draws++;
      };
      const encoded = encoder.beginRenderPass({
        label: pass.name,
        timestampWrites: clocks,
        colorAttachments: color
          ? [{
            view: view(color.texture),
            resolveTarget: color.resolve && view(color.resolve),
            clearValue: color.clear,
            loadOp: color.clear ? "clear" : "load",
            storeOp: color.resolve ? "discard" : "store",
          }]
          : [],
        depthStencilAttachment: depth && {
          view: view(depth.texture),
          depthClearValue: depth.clear,
          depthLoadOp: "clear",
          depthStoreOp: this.graph.textures[depth.texture].samples ? "discard" : "store",
        },
      });
      // Only the part of the screen that the mirror covers.
      if (pass.mirror !== undefined) encoded.setScissorRect(...windows[pass.mirror]);
      for (const draw of pass.draws) {
        if (layers[draw.draw] === 0) continue;
        encoded.setPipeline(this.pipelines.get(draw));
        encoded.setBindGroup(0, this.#group(draw));
        if (layers[draw.draw]) {
          encoded.setIndexBuffer(this.modelIndices, "uint32");
          const first = firsts[draw.draw];
          for (let i = first; i < first + layers[draw.draw]; i++) {
            const [from, indices, instance, copies] = [0, 4, 8, 12].map((o) => draws.getUint32(i * layout.draw + o, true));
            count(indices, copies);
            encoded.drawIndexed(indices, copies, from, 0, instance);
          }
        } else if (draw.draw === "fullscreen") {
          count(3, 1);
          encoded.draw(3);
        } else if (amounts[draw.draw]) {
          const mesh = this.meshes[draw.draw];
          if (mesh) {
            encoded.setIndexBuffer(mesh.indices, "uint32");
            count(mesh.count, amounts[draw.draw]);
            encoded.drawIndexed(mesh.count, amounts[draw.draw]);
          } else {
            count(6, amounts[draw.draw]);
            encoded.draw(6, amounts[draw.draw]);
          }
        }
      }
      encoded.end();
    }
    this.meter?.end(encoder);
    return this.textures.output;
  }

  /** Draws and reads the pixels back as RGBA bytes. */
  async read(packet) {
    const [width, height] = [this.width, this.height];
    const row = Math.ceil(width * 4 / 256) * 256;
    this.staging ??= {};
    const staging = this.staging[row * height] ??= this.device.createBuffer({
      size: row * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    const texture = this.draw(packet, encoder);
    encoder.copyTextureToBuffer({ texture }, { buffer: staging, bytesPerRow: row }, [width, height]);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(staging.getMappedRange());
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) pixels.set(mapped.subarray(y * row, y * row + width * 4), y * width * 4);
    staging.unmap();
    return pixels;
  }
}
