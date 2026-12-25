// One tree mesh, an atlas of it from 64 directions, and a forest that uses the mesh near the camera
// and marches through the atlas farther away.
renderers['forest-lod'] = async ({ gpu, module }) => {
    const { device } = gpu;
    const ATLAS = 8 * 128; // ATLAS_GRID * ATLAS_TILE in common.wgsl
    const VERTICES = 6177, INDICES = 15195, STRIDE = 13, MOST_TREES = 124, GROUND = 128;
    const DEPTH = 'depth24plus', SURFACE = ['rgba16float', 'rgba16float', 'rgba32float'];
    const KINDS = ['lod-2band', 'all-mesh', 'parallax-impostors', 'upright-cards'];
    const CLOSEUP = { ro: [-1.4, 3.3, -14.2], ta: [0.6, 5.1, 16], fov: 36 };
    const options = { representation: 'lod-2band', lodThresholdPx: 2, windStrength: 0.7, viewPreset: 'hero' };

    const buffer = (usage, data) => {
        const made = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(made, 0, data);
        return made;
    };
    const { VERTEX, INDEX, UNIFORM } = GPUBufferUsage;

    const groundVertices = new Float32Array((GROUND + 1) ** 2 * 3), groundIndices = new Uint32Array(GROUND ** 2 * 6);
    geometry('forest_ground', groundVertices, groundIndices);
    const ground = { vertices: buffer(VERTEX, groundVertices), indices: buffer(INDEX, groundIndices), count: groundIndices.length };
    const card = { vertices: buffer(VERTEX, new Float32Array([-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1])), count: 6 };
    const box = {
        vertices: buffer(VERTEX, new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1])),
        indices: buffer(INDEX, new Uint32Array([0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,4,7, 0,7,3, 1,2,6, 1,6,5, 0,1,5, 0,5,4, 3,7,6, 3,6,2])),
        count: 36,
    };
    const tree = { vertices: device.createBuffer({ size: VERTICES * STRIDE * 4, usage: VERTEX | GPUBufferUsage.COPY_DST }),
        indices: device.createBuffer({ size: INDICES * 4, usage: INDEX | GPUBufferUsage.COPY_DST }), count: INDICES };
    const placed = device.createBuffer({ size: MOST_TREES * 32, usage: VERTEX | GPUBufferUsage.COPY_DST });
    const view = device.createBuffer({ size: 272, usage: UNIFORM | GPUBufferUsage.COPY_DST });

    // Vertex layouts: [shader location, format] in order.
    const FLOATS = { float32x2: 2, float32x3: 3, float32x4: 4 };
    const layout = (stepMode, ...parts) => {
        let floats = 0;
        const attributes = parts.map(([shaderLocation, format]) => { const offset = floats * 4; floats += FLOATS[format]; return { shaderLocation, offset, format }; });
        return { stepMode, arrayStride: floats * 4, attributes };
    };
    const POINT = layout('vertex', [0, 'float32x3']), CORNER = layout('vertex', [0, 'float32x2']);
    const LEAF = layout('vertex', [0, 'float32x3'], [1, 'float32x3'], [2, 'float32x3'], [3, 'float32x4']);
    const TREE = layout('instance', [4, 'float32x4'], [5, 'float32x4']);

    const viewLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
    const pictures = [3, 4].map(count => device.createBindGroupLayout({ entries: Array.from({ length: count }, (_, binding) =>
        ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } })) }));
    const viewGroup = device.createBindGroup({ layout: viewLayout, entries: [{ binding: 0, resource: { buffer: view } }] });
    const group = targets => device.createBindGroup({ layout: pictures[targets.length - 3],
        entries: targets.map((t, binding) => ({ binding, resource: t.view })) });

    // `reads` counts the pictures a pass samples; `cull` is the side it leaves out.
    async function pipeline(name, targets, { vertex = name, buffers = [], reads = 0, cull = 'none', depth = null } = {}) {
        const code = await module(name);
        return device.createRenderPipelineAsync({
            label: name,
            layout: device.createPipelineLayout({ bindGroupLayouts: reads ? [viewLayout, pictures[reads - 3]] : [viewLayout] }),
            vertex: { module: code, entryPoint: vertex + 'Vertex', buffers },
            primitive: { cullMode: cull, frontFace: 'cw' },
            depthStencil: depth ? { format: DEPTH, depthCompare: depth, depthWriteEnabled: depth === 'less' } : undefined,
            fragment: { module: code, entryPoint: name + 'Fragment', targets: targets.map(format => ({ format })) },
        });
    }
    const ATLAS_FORMATS = ['rgba8unorm', 'rgba8unorm', 'rgba16float'];
    const [bake, sky, terrain, mesh, cards, impostors, metric, display] = await Promise.all([
        pipeline('bake', ATLAS_FORMATS, { buffers: [LEAF], depth: 'less' }),
        pipeline('sky', SURFACE, { vertex: 'fill', depth: 'always' }),
        pipeline('terrain', SURFACE, { buffers: [POINT], cull: 'back', depth: 'less' }),
        pipeline('mesh', SURFACE, { buffers: [LEAF, TREE], depth: 'less' }),
        pipeline('card', SURFACE, { buffers: [CORNER, TREE], reads: 3, depth: 'less' }),
        pipeline('impostor', SURFACE, { buffers: [POINT, TREE], reads: 3, cull: 'front', depth: 'less' }),
        pipeline('metric', ['rgba16float', 'rgba16float'], { vertex: 'fill', reads: 4 }),
        pipeline('display', ['rgba8unorm'], { vertex: 'fill', reads: 4 }),
    ]);

    const depthTexture = (w, h) => device.createTexture({ size: [w, h], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const begin = (targets, depth, clears = []) => gpu.commands.beginRenderPass({
        colorAttachments: targets.map((t, i) => ({ view: t.view, loadOp: 'clear', storeOp: 'store', clearValue: clears[i] })),
        depthStencilAttachment: depth ? { view: depth.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' } : undefined,
    });
    function draw(pass, pipeline, shape, { reads, instances = 1, first = 0 } = {}) {
        if (!instances) return;
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, viewGroup);
        if (reads) pass.setBindGroup(1, reads);
        if (!shape) return pass.draw(3);
        pass.setVertexBuffer(0, shape.vertices);
        if (shape.indices) { pass.setIndexBuffer(shape.indices, 'uint32'); pass.drawIndexed(shape.count, instances, 0, 0, first); }
        else pass.draw(shape.count, instances, 0, first);
    }

    // ---- the tree, its atlas and the places of the forest, all from the seed
    const atlas = ATLAS_FORMATS.map(format => gpu.target(ATLAS, ATLAS, format)), atlasGroup = group(atlas);
    const constants = new Float32Array(68), trees = new Float32Array(MOST_TREES * 8);
    let grown = null, treeCount = 0;

    function grow() {
        const vertices = new Float32Array(VERTICES * STRIDE), indices = new Uint32Array(INDICES), shape = new Float32Array(10);
        geometry('forest_tree', seed, vertices, indices, shape);
        treeCount = geometry('forest_trees', seed, trees);
        gpu.flush();
        device.queue.writeBuffer(tree.vertices, 0, vertices);
        device.queue.writeBuffer(tree.indices, 0, indices);
        constants.set(shape.subarray(6, 10), 52); // treeCenter, treeRadius
        constants.set(shape.subarray(0, 3), 56);  // boxMin
        constants.set(shape.subarray(3, 6), 60);  // boxMax
        device.queue.writeBuffer(view, 0, constants);
        const depth = depthTexture(ATLAS, ATLAS), pass = begin(atlas, depth, [[0, 0, 0, 0], [0.5, 0.5, 1, 1], [-2, 0, 0.5, 0]]);
        draw(pass, bake, tree, { instances: 64 });
        pass.end();
        gpu.flush();
        depth.destroy();
        grown = seed;
    }

    // ---- targets the size of the picture
    let surface = [], history = [], diag, depth, shown = null;
    const release = () => { [...surface, ...history, diag].forEach(t => t && gpu.release(t)); depth?.destroy(); };
    function resize(width, height) {
        release();
        surface = SURFACE.map(format => gpu.target(width, height, format));
        history = [0, 1].map(() => gpu.target(width, height, 'rgba16float'));
        diag = gpu.target(width, height, 'rgba16float');
        depth = depthTexture(width, height);
        shown = null;
    }

    // Trees whose detail is large on screen come first in `placed`: they get the mesh.
    let near = 0, far = 0;
    function sort(camera, height) {
        const list = new Float32Array(MOST_TREES * 8), { representation } = options;
        near = far = 0;
        for (let i = 0; i < treeCount; i++) {
            const one = trees.subarray(i * 8, i * 8 + 8), scale = one[3];
            const away = dot3(sub3([one[0], one[1] + 0.5 * scale, one[2]], camera.ro), camera.cam.slice(6));
            if (away < -1.5 * scale) continue;
            const pixels = 0.024 * scale * camera.focal * height / (2 * Math.max(away, 1e-4));
            const isNear = representation === 'all-mesh' || representation === 'lod-2band' && pixels >= options.lodThresholdPx;
            list.set(one, 8 * (isNear ? near++ : MOST_TREES - ++far));
        }
        device.queue.writeBuffer(placed, 0, list);
    }

    function render(state) {
        const { width, height } = surface[0], close = options.viewPreset === 'closeup';
        const pose = p => close ? cameraPose(CLOSEUP.ro, CLOSEUP.ta, [0, 1, 0], CLOSEUP.fov, width / height, p.near, p.far) : p;
        const camera = pose(state.now.camera), before = pose(state.before.camera);
        gpu.flush();
        constants.set(camera.viewProj, 0);
        constants.set(camera.rays, 16);
        constants.set(before.viewProj, 28);
        constants.set([...camera.ro, options.windStrength, ...before.ro, state.now.animTime * 1.45], 44);
        constants[59] = state.before.animTime * 1.45;
        constants[63] = shown !== null && !state.cut ? 1 : 0;
        sort(camera, height);
        device.queue.writeBuffer(view, 0, constants);

        const pass = begin(surface, depth);
        draw(pass, sky);
        draw(pass, terrain, ground);
        pass.setVertexBuffer(1, placed);
        draw(pass, mesh, tree, { instances: near });
        const flat = options.representation === 'upright-cards';
        draw(pass, flat ? cards : impostors, flat ? card : box, { reads: atlasGroup, instances: far, first: MOST_TREES - far });
        pass.end();

        const compare = begin([history[1], diag]);
        draw(compare, metric, null, { reads: group([...surface, history[0]]) });
        compare.end();
        history.reverse();
        shown = state.index;
        element('hint').textContent = `${treeCount} trees: ${near} as meshes of ${INDICES / 3} triangles, ${far} as ${flat ? 'cards' : 'impostors'}. `
            + `The atlas holds 64 directions in ${ATLAS} × ${ATLAS} pixels (16 MiB).`;
    }

    // Every control starts the comparison with the frame before over.
    const change = name => value => { options[name] = value; shown = null; };
    addControls(
        choice({ name: 'representation', label: 'Trees', options: KINDS, value: options.representation }, change('representation')),
        choice({ name: 'viewPreset', label: 'Camera', options: ['hero', 'closeup'], value: options.viewPreset }, change('viewPreset')),
        slider({ name: 'lodThresholdPx', label: 'LOD error (px)', min: 0.4, max: 6, step: 0.1, value: options.lodThresholdPx }, change('lodThresholdPx')),
        slider({ name: 'windStrength', label: 'Wind', min: 0, max: 1.8, step: 0.05, value: options.windStrength }, change('windStrength')));
    resize(canvas.width, canvas.height);

    return {
        resize,
        reset() { shown = null; if (grown !== seed) grow(); },
        draw(target, state) {
            if (shown !== state.index) render(state);
            gpu.flush();
            device.queue.writeBuffer(view, 64 * 4, new Float32Array([Number(modes.value)]));
            const pass = begin([target]);
            draw(pass, display, null, { reads: group([...surface, diag]) });
            pass.end();
        },
        stats: () => ({ ...options, trees: treeCount, near, far }),
        dispose() {
            release();
            atlas.forEach(t => gpu.release(t));
            for (const b of [ground.vertices, ground.indices, card.vertices, box.vertices, box.indices, tree.vertices, tree.indices, placed, view]) b.destroy();
        },
    };
};
