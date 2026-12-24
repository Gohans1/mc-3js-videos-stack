// WebGPU host: textures, programs, and full-screen draws with their uniforms.
const SLOT = 512, SLOTS = 512, RIG_AT = 256;
const BYTES = { rgba8unorm: 4, rgba16float: 8, rgba32float: 16 };
const BLIT = `
@group(0) @binding(0) var picture: texture_2d<f32>;
@vertex fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn fragmentMain(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
    let size = textureDimensions(picture);
    return vec4f(textureLoad(picture, vec2u(u32(pixel.x), size.y - 1u - u32(pixel.y)), 0).rgb, 1.0);
}`;

class Gpu {
    static async open(canvas, onError) {
        if (!navigator.gpu) throw Error('This page needs WebGPU, and this browser does not offer it.');
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) throw Error('This page needs WebGPU, and the browser found no graphics adapter for it.');
        const requiredFeatures = ['timestamp-query'].filter(f => adapter.features.has(f));
        const device = await adapter.requestDevice({ requiredFeatures });
        return new Gpu(adapter, device, canvas, onError);
    }

    constructor(adapter, device, canvas, onError) {
        Object.assign(this, { adapter, device, canvas });
        device.onuncapturederror = event => onError(event.error.message);
        device.lost.then(info => onError('The graphics device was lost: ' + info.message));
        this.context = canvas.getContext('webgpu');
        this.canvasFormat = navigator.gpu.getPreferredCanvasFormat();
        this.context.configure({ device, format: this.canvasFormat, alphaMode: 'opaque' });
        this.slots = device.createBuffer({ size: SLOT * SLOTS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.staged = new ArrayBuffer(SLOT * SLOTS);
        this.used = 0;
        this.knobs = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.samplers = Object.fromEntries(['linear', 'nearest'].map(f =>
            [f, device.createSampler({ minFilter: f, magFilter: f })]));
        this.layouts = new Map();
        this.groups = new Map();
        this.ids = 0;
        this.empty = this.target(1, 1, 'rgba16float');
    }

    // Every pass has the same bindings; only what the four textures allow differs.
    layout(kinds) {
        const key = kinds.join();
        if (!this.layouts.has(key)) {
            const visibility = GPUShaderStage.FRAGMENT;
            const buffer = (binding, hasDynamicOffset) => ({ binding, visibility, buffer: { type: 'uniform', hasDynamicOffset } });
            this.layouts.set(key, this.device.createBindGroupLayout({ entries: [
                buffer(0, true),
                ...kinds.map((kind, i) => ({ binding: 1 + i, visibility,
                    texture: { sampleType: kind === 'linear' ? 'float' : 'unfilterable-float' } })),
                ...kinds.map((kind, i) => ({ binding: 5 + i, visibility,
                    sampler: { type: kind === 'linear' ? 'filtering' : 'non-filtering' } })),
                buffer(9, false),
                buffer(10, true),
            ] }));
        }
        return this.layouts.get(key);
    }

    async module(label, code) {
        this.device.pushErrorScope('validation');
        const module = this.device.createShaderModule({ label, code });
        const refused = await this.device.popErrorScope();
        const { messages } = await module.getCompilationInfo();
        const errors = messages.filter(m => m.type === 'error');
        if (errors.length) {
            const lines = code.split('\n');
            throw Error(errors.map(m => `${label}:${m.lineNum}:${m.linePos}: ${m.message}\n    ${lines[m.lineNum - 1] ?? ''}`).join('\n'));
        }
        if (refused) throw refused;
        return module;
    }

    // `reads` are the formats of the textures the pass samples, in channel order.
    async program(label, code, format, reads = []) {
        const module = await this.module(label, code);
        const kinds = [0, 1, 2, 3].map(i => reads[i] === 'rgba32float' ? 'nearest' : 'linear');
        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [this.layout(kinds)] });
        const pipeline = await this.device.createRenderPipelineAsync({ label, layout,
            vertex: { module }, fragment: { module, targets: [{ format }] } });
        return { label, kinds, pipeline };
    }

    target(width, height, format) {
        const texture = this.device.createTexture({ size: [width, height], format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
        return { id: this.ids++, texture, view: texture.createView(), width, height, format };
    }

    write(target, data) {
        this.device.queue.writeTexture({ texture: target.texture }, data,
            { bytesPerRow: target.width * BYTES[target.format] }, [target.width, target.height]);
    }

    release(target) {
        this.flush();
        for (const key of this.groups.keys()) if (key.split(/[:,]/).includes(String(target.id))) this.groups.delete(key);
        target.texture.destroy();
    }

    setKnobs(values) { this.flush(); this.device.queue.writeBuffer(this.knobs, 0, new Float32Array(values)); }

    get commands() { return this.encoder ??= this.device.createCommandEncoder(); }

    group(program, reads) {
        const textures = program.kinds.map((_, i) => reads[i] ?? this.empty);
        const key = program.kinds.map(k => k[0]).join('') + ':' + textures.map(t => t.id).join();
        if (!this.groups.has(key)) {
            this.groups.set(key, this.device.createBindGroup({ layout: this.layout(program.kinds), entries: [
                { binding: 0, resource: { buffer: this.slots, size: RIG_AT } },
                ...textures.map((t, i) => ({ binding: 1 + i, resource: t.view })),
                ...program.kinds.map((k, i) => ({ binding: 5 + i, resource: this.samplers[k] })),
                { binding: 9, resource: { buffer: this.knobs } },
                { binding: 10, resource: { buffer: this.slots, size: SLOT - RIG_AT } },
            ] }));
        }
        return this.groups.get(key);
    }

    // state: { time, delta, index, mouse (0..1), rig (Float32Array or nothing) }
    draw(program, to, reads, state) {
        if (this.used === SLOTS) this.flush();
        const at = SLOT * this.used++, f = new Float32Array(this.staged, at, SLOT / 4), mouse = state.mouse ?? [0, 0, 0, 0];
        const now = new Date();
        f.set([to.width, to.height, state.time, state.delta,
            mouse[0] * to.width, mouse[1] * to.height, mouse[2] * to.width, mouse[3] * to.height,
            now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds(),
            1 / state.delta]);
        new Int32Array(this.staged, at, 14)[13] = state.index;
        if (state.rig) new Uint8Array(this.staged, at + RIG_AT, state.rig.byteLength).set(new Uint8Array(state.rig));
        const pass = this.commands.beginRenderPass({ colorAttachments: [{ view: to.view, loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(program.pipeline);
        pass.setBindGroup(0, this.group(program, reads), [at, at + RIG_AT]);
        pass.draw(3);
        pass.end();
    }

    clear(target) {
        this.commands.beginRenderPass({ colorAttachments: [{ view: target.view, loadOp: 'clear', storeOp: 'store' }] }).end();
    }

    flush() {
        if (!this.encoder) return;
        if (this.used) this.device.queue.writeBuffer(this.slots, 0, this.staged, 0, SLOT * this.used);
        this.device.queue.submit([this.encoder.finish()]);
        this.encoder = null;
        this.used = 0;
    }

    async present(picture) {
        this.blit ??= this.module('present', BLIT).then(module => this.device.createRenderPipelineAsync({ layout: 'auto',
            vertex: { module }, fragment: { module, targets: [{ format: this.canvasFormat }] } }));
        const pipeline = await this.blit;
        const pass = this.commands.beginRenderPass({ colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: picture.view }] }));
        pass.draw(3);
        pass.end();
        this.flush();
    }

    // Rows from the bottom up: bytes for rgba8unorm, else floats.
    async read(target) {
        const row = target.width * BYTES[target.format], stride = Math.ceil(row / 256) * 256;
        const buffer = this.device.createBuffer({ size: stride * target.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        this.commands.copyTextureToBuffer({ texture: target.texture }, { buffer, bytesPerRow: stride }, [target.width, target.height]);
        this.flush();
        await buffer.mapAsync(GPUMapMode.READ);
        const from = new Uint8Array(buffer.getMappedRange()), out = new Uint8Array(row * target.height);
        for (let y = 0; y < target.height; y++) out.set(from.subarray(y * stride, y * stride + row), y * row);
        buffer.destroy();
        if (target.format === 'rgba8unorm') return out;
        return target.format === 'rgba16float' ? new Float32Array(new Float16Array(out.buffer)) : new Float32Array(out.buffer);
    }

    done() { this.flush(); return this.device.queue.onSubmittedWorkDone(); }
}
