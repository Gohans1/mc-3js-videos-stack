// The duct's solver: a multigrid V-cycle has more passes than a list in scene.json can say.
renderers['duct-smoke'] = async ({ gpu, compile }) => {
    const FORMAT = 'rgba32float', FOUR = Array(4).fill(FORMAT);
    const names = Object.keys(scene.passes);
    const programs = Object.fromEntries(await Promise.all(names.map(async name => [name, await compile(name, FORMAT, FOUR)])));
    let N = 0, vel, dye, diag, mask, pressure, rhs, residual;

    const draw = (name, to, reads, index = 0, state = { time: 0, delta: 1 / 60 }) => gpu.draw(programs[name], to, reads, { ...state, index });
    // A pair holds its latest texture first.
    const drawPair = (name, pair, reads, index, state) => { draw(name, pair[1], reads, index, state); pair.reverse(); };
    const all = () => [vel, dye, diag, mask, pressure, rhs, residual].flat(3);

    function allocate() {
        if (N) all().forEach(t => gpu.release(t));
        N = knobs.GRID_SIZE;
        const make = size => gpu.target(size, size, FORMAT), pair = size => [make(size), make(size)];
        const levels = [];
        for (let n = N; n >= 16; n /= 2) levels.push(n);
        vel = pair(N); dye = pair(N); diag = make(N);
        mask = levels.map(make); pressure = levels.map(pair); rhs = levels.map(make); residual = levels.map(make);
    }
    function bakeMask() {
        draw('mask', mask[0], []);
        for (let l = 1; l < mask.length; l++) draw('mg-coarsen', mask[l], [mask[l - 1]]);
    }

    const smooth = (l, kind) => drawPair('smooth', pressure[l], [pressure[l][0], rhs[l], mask[l]], kind);
    const JACOBI = 0, RED = 1, BLACK = 2;
    function vCycle(l) {
        const coarsest = l === mask.length - 1, p = pressure[l];
        for (let s = 0; s < (coarsest ? 48 : 2); s++) { smooth(l, RED); smooth(l, BLACK); }
        if (coarsest) return;
        draw('residual', residual[l], [p[0], rhs[l], mask[l]]);
        draw('restrict', rhs[l + 1], [residual[l], mask[l + 1], mask[l]]);
        gpu.clear(pressure[l + 1][0]);
        vCycle(l + 1);
        drawPair('prolongate', p, [p[0], pressure[l + 1][0], mask[l], mask[l + 1]], 0);
        for (let s = 0; s < 2; s++) { smooth(l, BLACK); smooth(l, RED); }
    }

    allocate();
    return {
        setup: bakeMask,
        reset: () => all().forEach(t => gpu.clear(t)),
        step(state) {
            drawPair('advect-vel', vel, [vel[0], dye[0], mask[0]], state.index, state);
            drawPair('advect-dye', dye, [dye[0], vel[0], mask[0]], state.index, state);
            draw('divergence', rhs[0], [vel[0], mask[0]], 0);
            gpu.clear(pressure[0][0]);
            if (knobs.SOLVER_MODE === 1) for (let c = 0; c < 4; c++) vCycle(0);
            else for (let i = 0; i < 28; i++) smooth(0, JACOBI);
            drawPair('project', vel, [vel[0], pressure[0][0], mask[0]], 0);
            draw('divergence', diag, [vel[0], mask[0], pressure[0][0], rhs[0]], 1);
        },
        reads: () => [dye[0], vel[0], diag, mask[0]],
        changed(name) {
            if (name === 'GRID_SIZE' && knobs.GRID_SIZE !== N) { allocate(); runner.reset(); }
            if (name === 'BAFFLE_LEN') bakeMask();
        },
        dispose: () => all().forEach(t => gpu.release(t)),
    };
};
