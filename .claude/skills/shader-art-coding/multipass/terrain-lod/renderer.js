// A quadtree of patches around the camera, on a cube-sphere or a flat map. The tree and the meshes come
// from blood/shader_shapes/terrain.blood; this file keeps the meshes and draws the patches in view.
renderers['terrain-lod'] = async ({ gpu, module }) => {
    const { device } = gpu;
    const POINTS = 33 * 33, MOST_PATCHES = 1024, NUMBERS = 18, DEPTH = 'depth24plus';
    const SHOTS = ['orbit', 'cube-edge', 'cube-corner', 'mid-altitude', 'sweep', 'ground-ridge'];
    const LIGHTS = ['sliders', 'grazing', 'sweep'];
    const options = { ground: 'ball', shot: 'orbit', light: 'sliders', levels: 'follow-camera',
        SUN_ELEVATION: 0.28, SUN_AZIMUTH: 0.85, SNOW_LINE: 4.2, EXPOSURE: 1.15 };
    const hand = { yaw: 0, pitch: 0, away: 1 };

    const { VERTEX, INDEX, UNIFORM, COPY_DST } = GPUBufferUsage;
    const view = device.createBuffer({ size: 160, usage: UNIFORM | COPY_DST });
    const placed = device.createBuffer({ size: MOST_PATCHES * 36, usage: VERTEX | COPY_DST });
    // One list of triangles for each set of sides with a coarser neighbour.
    const triangles = Array.from({ length: 16 }, (_, stitch) => {
        const list = new Uint16Array(32 * 32 * 6), count = geometry('terrain_triangles', stitch, list);
        const buffer = device.createBuffer({ size: list.byteLength, usage: INDEX | COPY_DST });
        device.queue.writeBuffer(buffer, 0, list);
        return { buffer, count };
    });

    const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
    const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: view } }] });
    const attributes = (first, ...formats) => formats.map((format, i) => ({ shaderLocation: first + i, offset: i * 12, format }));
    async function pipeline(name, vertex, buffers, depthCompare, cullMode) {
        const code = await module(name);
        return device.createRenderPipelineAsync({
            label: name, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
            vertex: { module: code, entryPoint: vertex + 'Vertex', buffers },
            primitive: { cullMode, frontFace: 'cw' },
            depthStencil: { format: DEPTH, depthCompare, depthWriteEnabled: depthCompare === 'less-equal' },
            fragment: { module: code, entryPoint: name + 'Fragment', targets: [{ format: 'rgba8unorm' }] },
        });
    }
    const [sky, terrain] = await Promise.all([
        pipeline('sky', 'fill', [], 'always', 'none'),
        pipeline('terrain', 'terrain', [
            { arrayStride: 32, attributes: attributes(0, 'float32x3', 'float32x3', 'float32x2') },
            { arrayStride: 36, stepMode: 'instance', attributes: attributes(3, 'float32x3', 'float32x3', 'uint32x3') },
        ], 'less-equal', 'back'),
    ]);

    let depth;
    function resize(width, height) {
        depth?.destroy();
        depth = device.createTexture({ size: [width, height], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }

    // Meshes by everything they depend on. Ones not drawn for a while go.
    const meshes = new Map();
    let frame = 0;
    function mesh(ball, patch) {
        const key = [ball, ...patch.subarray(0, 14)].join();
        let made = meshes.get(key);
        if (!made) {
            const points = new Float32Array(POINTS * 8), origin = new Float64Array(3);
            geometry('terrain_mesh', ball, patch, points, origin);
            made = { origin, buffer: device.createBuffer({ size: points.byteLength, usage: VERTEX | COPY_DST }) };
            device.queue.writeBuffer(made.buffer, 0, points);
            meshes.set(key, made);
        }
        made.used = frame;
        return made;
    }
    function forget() {
        if (meshes.size <= 700) return;
        for (const [key, { used, buffer }] of meshes) if (frame - used > 40) { buffer.destroy(); meshes.delete(key); }
    }

    function sun(ball, time) {
        if (options.light === 'grazing') return norm3(ball ? [-0.55, 0.82, -0.14] : [0.88, 0.18, 0.44]);
        const a = time * 0.75, up = options.SUN_ELEVATION, around = options.SUN_AZIMUTH;
        if (options.light === 'sweep') return norm3(ball
            ? [Math.cos(a) * 0.85, 0.42 + 0.25 * Math.sin(a * 0.5), Math.sin(a) * 0.85]
            : [Math.cos(a), 0.22 + 0.14 * Math.sin(a), Math.sin(a)]);
        return [Math.cos(up) * Math.cos(around), Math.sin(up), Math.cos(up) * Math.sin(around)];
    }

    // The six sides of the view, facing in, for places measured from the camera.
    function sides(m) {
        const row = r => [m[r], m[4 + r], m[8 + r], m[12 + r]], [x, y, z, w] = [0, 1, 2, 3].map(row);
        const sum = (a, b, k) => a.map((v, i) => v + k * b[i]);
        return [sum(w, x, 1), sum(w, x, -1), sum(w, y, 1), sum(w, y, -1), z, sum(w, z, -1)].map(p => {
            const length = Math.hypot(p[0], p[1], p[2]);
            return p.map(v => v / length);
        });
    }

    let patches = new Float64Array(MOST_PATCHES * NUMBERS), count = 0, laidOut = null, stats = null;
    function draw(target, state) {
        frame++;
        const ball = options.ground === 'ball' ? 1 : 0, shot = new Float64Array(9);
        geometry('terrain_camera', ball, SHOTS.indexOf(options.shot), state.time, hand.yaw, hand.pitch, hand.away, shot);
        const eye = [...shot.subarray(0, 3)], ahead = sub3(shot.subarray(3, 6), eye);
        if (options.levels !== 'freeze' || laidOut !== ball) {
            count = geometry('terrain_patches', ball, options.levels === 'every-seam' ? 1 : 0, ...eye, patches);
            laidOut = ball;
        }
        const above = Math.max(ball ? Math.hypot(...eye) - 200 : eye[1], 1);
        const near = Math.max(0.25, Math.min(above * 0.02, 2)), far = ball ? 1600 : 800;
        const camera = cameraPose([0, 0, 0], ahead, shot.subarray(6, 9), 46, target.width / target.height, near, far);

        const data = new ArrayBuffer(160), f = new Float32Array(data), n = new Int32Array(data);
        f.set(camera.viewProj, 0);
        f.set(camera.rays, 16);
        f.set([...eye, options.EXPOSURE, ...sun(ball, state.time), options.SNOW_LINE], 28);
        n.set([ball, Number(modes.value), LIGHTS.indexOf(options.light)], 36);

        const shown = [], bounds = sides(camera.viewProj), places = new ArrayBuffer(count * 36);
        let least = 99, most = 0;
        for (let i = 0; i < count; i++) {
            const patch = patches.subarray(i * NUMBERS, (i + 1) * NUMBERS), [, level, , , stitch, cube] = patch;
            least = Math.min(least, level); most = Math.max(most, level);
            const middle = sub3(patch.subarray(14, 17), eye), radius = patch[17] * 1.15;
            if (bounds.some(p => dot3(p, middle) + p[3] < -radius)) continue;
            const { origin, buffer } = mesh(ball, patch), at = shown.length * 36;
            new Float32Array(places, at, 6).set([origin[0] - eye[0], origin[1] - eye[1], origin[2] - eye[2], ...origin]);
            new Uint32Array(places, at + 24, 3).set([level, stitch, cube]);
            shown.push({ buffer, triangles: triangles[stitch] });
        }
        gpu.flush();
        device.queue.writeBuffer(view, 0, data);
        device.queue.writeBuffer(placed, 0, places);

        const pass = gpu.commands.beginRenderPass({
            colorAttachments: [{ view: target.view, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
        });
        pass.setBindGroup(0, group);
        pass.setPipeline(sky);
        pass.draw(3);
        pass.setPipeline(terrain);
        pass.setVertexBuffer(1, placed);
        shown.forEach(({ buffer, triangles }, i) => {
            pass.setVertexBuffer(0, buffer);
            pass.setIndexBuffer(triangles.buffer, 'uint16');
            pass.drawIndexed(triangles.count, 1, 0, 0, i);
        });
        pass.end();
        gpu.flush();
        forget();
        stats = { patches: count, shown: shown.length, triangles: shown.reduce((sum, s) => sum + s.triangles.count / 3, 0), least, most };
        element('hint').textContent = `${stats.shown} of ${count} patches in view, levels ${least} to ${most}, `
            + `${stats.triangles.toLocaleString('en')} triangles. Drag to turn, scroll to move closer. Freeze the levels, then turn, to look at their seams.`;
    }

    const set = name => value => { options[name] = value; };
    const move = name => value => { options[name] = value; Object.assign(hand, { yaw: 0, pitch: 0, away: 1 }); };
    addControls(
        choice({ name: 'ground', label: 'Ground', options: ['ball', 'flat'], value: options.ground }, move('ground')),
        choice({ name: 'shot', label: 'Camera', options: SHOTS, value: options.shot }, move('shot')),
        choice({ name: 'light', label: 'Light', options: LIGHTS, value: options.light }, set('light')),
        choice({ name: 'levels', label: 'Levels', options: ['follow-camera', 'freeze', 'every-seam'], value: options.levels }, set('levels')),
        slider({ name: 'SUN_ELEVATION', label: 'Sun elevation', min: 0.04, max: 1.25, step: 0.02, value: options.SUN_ELEVATION }, set('SUN_ELEVATION')),
        slider({ name: 'SUN_AZIMUTH', label: 'Sun azimuth', min: -3.14, max: 3.14, step: 0.04, value: options.SUN_AZIMUTH }, set('SUN_AZIMUTH')),
        slider({ name: 'SNOW_LINE', label: 'Snow line', min: -2, max: 8, step: 0.1, value: options.SNOW_LINE }, set('SNOW_LINE')),
        slider({ name: 'EXPOSURE', label: 'Exposure', min: 0.4, max: 2.4, step: 0.05, value: options.EXPOSURE }, set('EXPOSURE')));
    resize(canvas.width, canvas.height);

    let held = null;
    return {
        resize,
        draw,
        press(p) { held = { p, ...hand }; },
        drag(p) {
            if (!held) return;
            hand.yaw = held.yaw + (p[0] - held.p[0]) * 3;
            hand.pitch = Math.max(-1, Math.min(1, held.pitch - (p[1] - held.p[1]) * 2));
        },
        release() { held = null; },
        wheel(way) { hand.away = Math.max(0.15, Math.min(2.5, hand.away * (1 + way * 0.1))); },
        stats: () => ({ ...options, ...hand, ...stats }),
        dispose() {
            depth.destroy();
            for (const { buffer } of [...meshes.values(), ...triangles]) buffer.destroy();
            view.destroy(); placed.destroy();
        },
    };
};
