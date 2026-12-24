// Lays out the marsh when its seed changes; the shader reads the ground and the cells as textures.
renderers['salt-marsh'] = async ({ gpu }) => {
    const FIELD = 384, COLS = 9, ROWS = 7, FAILING_SEED = 664;
    const field = gpu.target(FIELD, FIELD, 'rgba16float'), cells = gpu.target(COLS, ROWS, 'rgba32float');

    function solve() {
        const ground = new Float32Array(FIELD * FIELD * 4), kinds = new Float32Array(COLS * ROWS * 4), text = new Uint8Array(1024);
        const length = geometry('solve_marsh', knobs.FAILED_SEED >= 0.5 ? FAILING_SEED : knobs.SEED, ground, kinds, text);
        gpu.write(field, new Float16Array(ground));
        gpu.write(cells, kinds);
        element('hint').textContent = new TextDecoder().decode(text.subarray(0, length));
    }

    solve();
    return {
        reads: () => [field, cells],
        changed(name) { if (name === 'SEED' || name === 'FAILED_SEED') solve(); },
        dispose() { gpu.release(field); gpu.release(cells); },
    };
};
