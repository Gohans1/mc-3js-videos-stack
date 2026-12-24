// The preview page: one scene at a time, its passes, clock and controls.
const CATALOG = JSON.parse(document.getElementById('catalog').textContent);
const element = id => document.getElementById(id);
const canvas = element('view'), menu = element('scene'), modes = element('mode'), quality = element('quality'), paths = element('path');
const params = new URLSearchParams(location.search);
const title = name => name.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
const showError = error => { element('error').textContent = String(error?.message ?? error); };

let gpu, scene, runner, playing = params.get('paused') !== '1', previous = 0, nextFrame = 0;
let mouse = [0, 0, 0, 0], knobs = {}, seed = 1337;

// Changes to the scene run one after another: a second click waits for the first compile.
let queue = Promise.resolve();
const run = job => { const result = queue.then(job); queue = result.catch(showError); return result; };

const presets = code => setConst(setConst(code, 'DEBUG_MODE', Number(modes.value)), 'QUALITY', Number(quality.value));
const complete = code => `${withKnobs(code, scene.knobs)}\n${CATALOG.host}`;

class Runner {
    constructor() {
        Object.assign(this, { gpu, scene, programs: {}, targets: {}, index: 0, time: 0, delta: scene.clock?.dt ?? 1 / 60, rest: 0, pose: null, cut: true });
        this.resize();
    }

    // `x` is the last written texture of a pair, `x.prev` the one before.
    texture(ref) {
        const [name, prev] = ref.split('.'), t = this.targets[name];
        return prev ? t[1] : t[0];
    }

    async build() {
        const format = ref => scene.targets[ref.split('.')[0]].format;
        const custom = scene.renderer && await renderers[scene.name]({ gpu, compile: (...a) => this.compile(...a), module: name => gpu.module(name, scene.modules[name]) });
        this.custom = custom || {};
        for (const use of [...scene.setup, ...scene.step]) {
            this.programs[use.pass] ??= await this.compile(use.pass, format(use.to), (use.reads ?? []).map(format));
        }
        await this.compileImage();
    }

    compile(pass, format, reads) { return gpu.program(pass, complete(scene.passes[pass]), format, reads); }

    async compileImage() {
        if (this.custom.draw) return;
        const reads = this.custom.reads ? this.custom.reads() : scene.reads.map(ref => this.texture(ref));
        this.image = await gpu.program('image', complete(presets(scene.image)), 'rgba8unorm', reads.map(t => t.format));
    }

    resize() {
        if (this.screen) gpu.release(this.screen);
        this.screen = gpu.target(canvas.width, canvas.height, 'rgba8unorm');
        for (const [name, { size, format, pair }] of Object.entries(scene.targets)) {
            if (this.targets[name] && size !== 'screen') continue;
            this.targets[name]?.forEach(t => gpu.release(t));
            const [w, h] = size === 'screen' ? [canvas.width, canvas.height] : size;
            this.targets[name] = Array.from({ length: pair ? 2 : 1 }, () => gpu.target(w, h, format));
        }
    }

    state() {
        const state = { time: this.time, delta: this.delta, index: this.index, mouse };
        if (scene.cameraRig) Object.assign(state, this.motion());
        return state;
    }

    motion() {
        const { now, before } = this.pose, words = new Float32Array(36);
        const matrix = (at, m) => { for (let c = 0; c < 3; c++) words.set(m.slice(c * 3, c * 3 + 3), at + c * 4); };
        matrix(0, now.camera.cam); matrix(12, before.camera.cam);
        words.set([...now.camera.ro, now.camera.focal, ...before.camera.ro, before.camera.focal, this.cut ? 1 : 0, now.animTime, before.animTime], 24);
        new Int32Array(words.buffer)[35] = frameSeed(seed, this.index) & 0x7fffffff;
        return { rig: words.buffer, now, before, cut: this.cut, seed: frameSeed(seed, this.index) };
    }

    advancePose(cut) {
        const now = cameraOnPath(paths.value, scene.cameraRig, this.time, canvas.width / canvas.height);
        this.cut = cut || !this.pose || now.shotId !== this.pose.now.shotId;
        this.pose = { now, before: this.cut ? now : this.pose.now };
    }

    run({ pass, to, reads = [], times = 1 }) {
        for (let i = 0; i < times; i++) {
            const pair = this.targets[to], state = this.state();
            gpu.draw(this.programs[pass], pair.at(-1), reads.map(ref => this.texture(ref)), times > 1 ? { ...state, index: i } : state);
            pair.reverse();
        }
    }

    setup() {
        this.custom.setup?.();
        scene.setup.forEach(use => this.run(use));
    }

    advance() {
        this.custom.step?.(this.state());
        scene.step.forEach(use => this.run(use));
    }

    reset() {
        this.index = 0; this.time = scene.time; this.rest = 0; this.pose = null;
        if (scene.cameraRig) this.advancePose(true);
        for (const pair of Object.values(this.targets)) pair.forEach(t => gpu.clear(t));
        this.custom.reset?.();
        this.setup();
        this.advance();
    }

    step(delta) {
        this.delta = scene.clock?.dt ?? delta;
        this.index++; this.time += this.delta;
        if (scene.cameraRig) this.advancePose(false);
        this.advance();
    }

    play(elapsed) {
        if (!scene.step.length && !this.custom.step) return this.step(Math.min(elapsed, 0.1));
        const { dt, stepsPerFrame = 4, maxFrame = 0.1 } = scene.clock ?? {};
        if (!dt) { for (let i = 0; i < stepsPerFrame; i++) this.step(1 / 60); return; }
        this.rest += Math.min(elapsed, maxFrame);
        for (let i = 0; i < stepsPerFrame && this.rest >= dt; i++) { this.step(dt); this.rest -= dt; }
        this.rest = Math.min(this.rest, dt);
    }

    draw() {
        if (this.custom.draw) return this.custom.draw(this.screen, this.state());
        const reads = this.custom.reads ? this.custom.reads() : scene.reads.map(ref => this.texture(ref));
        gpu.draw(this.image, this.screen, reads, this.state());
    }

    dispose() {
        this.custom?.dispose?.();
        Object.values(this.targets).flat().concat(this.screen).forEach(t => gpu.release(t));
    }
}

async function show() {
    runner.draw();
    await gpu.present(runner.screen);
    element('clock').value = scene.step.length || runner.custom.step ? `Step ${runner.index} · ${runner.time.toFixed(2)} s` : `${runner.time.toFixed(1)} s`;
}

// A labelled control. The address of the page and scripts set it by its name; `changed` gets the new value.
function control(input, { name, label, value }, read, changed, ...beside) {
    const holder = document.createElement('label');
    input.dataset.param = name;
    input.value = params.get(name) ?? value;
    input.oninput = () => run(async () => { await changed(read()); await show(); });
    holder.append(label, input, ...beside);
    if (params.has(name)) changed(read());
    return holder;
}
function slider(knob, changed) {
    const input = document.createElement('input'), output = document.createElement('output');
    Object.assign(input, { type: 'range', min: knob.min, max: knob.max, step: knob.step });
    output.value = params.get(knob.name) ?? knob.value;
    return control(input, knob, () => Number(output.value = input.value), changed, output);
}
function choice(knob, changed) {
    const input = document.createElement('select');
    input.append(...knob.options.map(o => new Option(title(o), o)));
    return control(input, knob, () => input.value, changed);
}
function addControls(...made) { element('controls').append(...made); element('controls').hidden = false; }

function buildControls() {
    knobs = Object.fromEntries(scene.knobs.map(k => [k.name, k.value]));
    element('controls').replaceChildren();
    element('controls').hidden = true;
    if (scene.knobs.length) addControls(...scene.knobs.map(knob => slider(knob, async value => {
        knobs[knob.name] = value;
        sendKnobs();
        await runner?.custom.changed?.(knob.name);
        if (runner && scene.setupOn.includes(knob.name)) runner.setup();
    })));
    sendKnobs();
}
function sendKnobs() { if (scene.knobs.length) gpu.setKnobs(scene.knobs.map(k => knobs[k.name])); }

async function load() {
    cancelAnimationFrame(nextFrame); nextFrame = 0;
    runner?.dispose(); runner = null;
    resetCadence();
    scene = { name: menu.value, time: 0, reads: [], passes: {}, targets: {}, setup: [], step: [], setupOn: [], ...CATALOG.scenes[menu.value] };
    element('error').textContent = '';
    element('hint').textContent = scene.hint ?? '';
    modes.replaceChildren(...scene.modes.map(({ value, label }) => new Option(label, value)));
    element('modeLabel').hidden = scene.modes.length < 2;
    if (scene.modes.some(m => m.value === Number(params.get('mode') ?? NaN))) modes.value = params.get('mode');
    quality.replaceChildren(...scene.qualities.map(n => new Option({ 1: 'Interactive', 2: 'Balanced', 3: 'Still' }[n] ?? 'Level ' + n, n)));
    element('qualityLabel').hidden = scene.qualities.length < 2;
    quality.value = scene.qualities.includes(Number(params.get('quality'))) ? params.get('quality') : scene.quality;
    paths.replaceChildren(...(scene.paths ?? []).map(p => new Option(title(p), p)));
    element('pathLabel').hidden = !scene.paths;
    element('source').hidden = Boolean(scene.reads.length || scene.renderer);
    element('step').hidden = playing;
    element('play').textContent = playing ? 'Pause' : 'Play';
    mouse = [0, 0, 0, 0];
    buildControls();
    const next = new Runner();
    await next.build();
    runner = next;
    runner.reset();
    await show();
    schedule();
}

const WIDTHS = [320, 480, 640, 800, 960, 1280];
let cadence = [], fast = 0, patience = 2, shown = 0, shownFor = 0;
function resetCadence() { cadence = []; fast = 0; patience = 2; shown = shownFor = 0; element('fps').value = ''; }

async function resize(width, height = Math.round(width * 9 / 16)) {
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width; canvas.height = height;
    element('scale').value = `${width} × ${height}`;
    if (!runner) return;
    runner.resize();
    runner.custom.resize?.(width, height);
    if (Object.values(scene.targets).some(t => t.size === 'screen')) scene.step.length ? runner.reset() : runner.setup();
}

async function trackCadence(interval) {
    if (document.hidden || interval <= 0 || interval >= 1000) return resetCadence();
    shown++; shownFor += interval;
    if (shownFor >= 750) { element('fps').value = Math.round(1000 * shown / shownFor) + ' fps'; shown = shownFor = 0; }
    const size = element('size').value;
    if (!size.startsWith('auto') || cadence.push(interval) < 45) return;
    const median = cadence.sort((a, b) => a - b)[22], level = WIDTHS.indexOf(canvas.width);
    const [slow, quick] = size === 'auto60' ? [19, 17.2] : [39, 21];
    cadence = [];
    if (median > slow && level > 0) { await resize(WIDTHS[level - 1]); fast = 0; patience = Math.min(8, patience * 2); }
    else if (median < quick && level < WIDTHS.length - 1) { if (++fast >= patience) { await resize(WIDTHS[level + 1]); fast = 0; } }
    else fast = 0;
}

function schedule() { if (playing && runner && !nextFrame) nextFrame = requestAnimationFrame(now => run(() => tick(now))); }
async function tick(now) {
    nextFrame = 0;
    if (!playing || !runner) return;
    if (previous) { await trackCadence(now - previous); runner.play((now - previous) / 1000); }
    previous = now;
    await show();
    schedule();
}
function setPlaying(flag) {
    playing = Boolean(flag);
    element('step').hidden = playing;
    element('play').textContent = playing ? 'Pause' : 'Play';
    if (!playing) { cancelAnimationFrame(nextFrame); nextFrame = 0; previous = 0; resetCadence(); }
    schedule();
}

function download(blob, extension) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    Object.assign(link, { href: url, download: `${menu.value}-${runner.index}.${extension}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function savePicture() {
    const { width, height } = canvas, rows = await gpu.read(runner.screen), picture = new ImageData(width, height);
    for (let y = 0; y < height; y++) picture.data.set(rows.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    for (let i = 3; i < picture.data.length; i += 4) picture.data[i] = 255;
    const page = new OffscreenCanvas(width, height);
    page.getContext('2d').putImageData(picture, 0, 0);
    return page.convertToBlob({ type: 'image/png' });
}

menu.onchange = () => run(() => { location.hash = menu.value; return load(); });
modes.onchange = () => run(async () => { resetCadence(); runner.custom.setMode ? await runner.custom.setMode(Number(modes.value)) : await runner.compileImage(); await show(); });
quality.onchange = () => run(async () => { resetCadence(); await runner.compileImage(); await show(); });
paths.onchange = () => run(() => { runner.reset(); return show(); });
element('size').onchange = () => run(async () => {
    const size = element('size').value, auto = size.startsWith('auto');
    resetCadence();
    element('scale').hidden = !auto;
    await resize(auto ? 640 : Number(size));
    await show();
});
element('play').onclick = () => setPlaying(!playing);
element('step').onclick = () => run(() => { runner.step(1 / 60); return show(); });
element('reset').onclick = () => run(() => { runner.reset(); return show(); });
element('save').onclick = () => run(async () => download(await savePicture(), 'png'));
element('source').onclick = () => {
    let code = presets(scene.image);
    for (const { name } of scene.knobs) code = setConst(code, name, knobs[name]);
    download(new Blob([`${code}\n${CATALOG.host}`], { type: 'text/plain' }), 'wgsl');
};
const point = event => {
    const box = canvas.getBoundingClientRect();
    return [(event.clientX - box.left) / box.width, 1 - (event.clientY - box.top) / box.height];
};
const redraw = () => { if (!playing) run(show); };
canvas.onpointerdown = event => { const p = point(event); mouse = [...p, Math.max(p[0], 1e-5), p[1]]; runner?.custom.press?.(p); canvas.setPointerCapture(event.pointerId); redraw(); };
canvas.onpointermove = event => { const p = point(event); mouse = [...p, mouse[2], mouse[3]]; runner?.custom.drag?.(p); if (mouse[2] > 0) redraw(); };
canvas.onpointerup = canvas.onpointercancel = () => { runner?.custom.release?.(); mouse = [mouse[0], mouse[1], -Math.abs(mouse[2]), -Math.abs(mouse[3])]; redraw(); };
canvas.addEventListener('wheel', event => { if (runner?.custom.wheel) { event.preventDefault(); runner.custom.wheel(Math.sign(event.deltaY)); redraw(); } }, { passive: false });

// For scripts and tests: every call that touches the picture returns a promise.
window.VIEWER_API = {
    ready: null,
    idle: () => run(() => gpu.done()),
    setPlaying,
    setScene: name => { menu.value = name; if (menu.value !== name) throw Error('no scene ' + name); return menu.onchange(); },
    setTime: time => run(() => { runner.time = Number(time); return show(); }),
    setSeed: value => run(() => { seed = Number(value) >>> 0; runner.reset(); return show(); }),
    setPath: path => { paths.value = path; return paths.onchange(); },
    setMode: mode => { modes.value = String(mode); return modes.onchange(); },
    setQuality: level => { quality.value = String(level); return quality.onchange(); },
    setKnob: (name, value) => { const input = document.querySelector(`#controls [data-param="${name}"]`); input.value = value; return input.oninput(); },
    setResolution: (width, height) => run(async () => { await resize(Number(width), height && Number(height)); await show(); }),
    reset: () => run(() => { runner.reset(); return show(); }),
    step: (delta = 1 / 60) => run(() => { runner.step(delta); return show(); }),
    draw: () => run(show),
    getState: () => ({ scene: scene.name, index: runner.index, time: runner.time, delta: runner.delta, path: paths.value, mode: Number(modes.value),
        quality: Number(quality.value), width: canvas.width, height: canvas.height, seed, cut: runner.cut, camera: runner.pose?.now.camera ?? null, stats: runner.custom.stats?.() ?? null }),
    readCanvas: () => run(() => gpu.read(runner.screen)),
    readTarget: name => run(() => gpu.read(runner.texture(name))),
    savePicture: () => run(savePicture),
};

for (const name of Object.keys(CATALOG.scenes).sort()) menu.add(new Option(title(name), name));
const asked = location.hash.slice(1) || params.get('scene');
menu.value = asked in CATALOG.scenes ? asked : 'lensed-disk' in CATALOG.scenes ? 'lensed-disk' : menu.options[0].value;
if (menu.options.length === 1) { menu.parentElement.hidden = true; document.title = element('heading').textContent = menu.options[0].text; }
window.VIEWER_API.ready = run(async () => { gpu = await Gpu.open(canvas, showError); await load(); });
