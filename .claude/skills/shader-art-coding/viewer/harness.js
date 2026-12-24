// Runs a job from `shader check` or `shader shoot` and answers over the loopback server.
const post = (path, body) => fetch(path, { method: 'POST', body });
const tell = line => post('/line', line);
addEventListener('error', event => tell(`error: ${event.message} (${event.lineno})`));

// Every mode at every quality, with the sliders as constants and as uniforms.
async function check({ units, host }) {
    const card = await Gpu.open(new OffscreenCanvas(1, 1), message => tell('error: ' + message));
    let built = 0, bad = 0;
    for (const { at, code, whole, modes, qualities, knobs } of units) {
        const failures = new Map();
        for (const mode of modes) for (const level of qualities.length ? qualities : [null]) for (const live of knobs.length ? [false, true] : [false]) {
            let made = setConst(code, 'DEBUG_MODE', mode);
            if (level !== null) made = setConst(made, 'QUALITY', level);
            if (live) made = withKnobs(made, knobs);
            built++;
            const settings = [mode && `DEBUG_MODE=${mode}`, level !== null && `QUALITY=${level}`, live && 'live knobs'].filter(Boolean).join(', ');
            await card.module(at, whole ? made : `${made}\n${host}`).catch(error => failures.has(error.message) || failures.set(error.message, settings));
        }
        for (const [message, settings] of failures) { bad++; await tell(`error: ${message}${settings ? ` (${settings})` : ''}`); }
    }
    await tell(`compiled ${built} shader(s) from ${units.length} source(s), ${bad} failed`);
    return bad === 0;
}

async function shoot({ scenes, width, height, mode, quality, time, steps, path, set, bench }) {
    const api = window.VIEWER_API, problem = () => element('error').textContent;
    await api.ready.catch(() => {});
    api.setPlaying(false);
    let ok = !problem();
    if (!ok) await tell('error: ' + problem());
    for (const name of scenes) {
        const begun = performance.now();
        try {
            if (api.getState?.().scene !== name) await api.setScene(name);
            await api.setResolution(width, height);
            if (quality !== null) await api.setQuality(quality);
            for (const [knob, value] of Object.entries(set)) await api.setKnob(knob, value);
            if (path) await api.setPath(path);
            const modes = mode === 'all' ? scene.modes.map(m => m.value) : [mode ?? 0];
            for (const m of modes) {
                await api.setMode(m);
                await api.reset();
                for (let i = 0; i < steps; i++) await api.step();
                if (time !== null) await api.setTime(time);
                await api.idle();
                if (problem()) throw Error(problem());
                const file = `${name}${m ? `.m${m}` : ''}.png`;
                await post('/file/' + file, await api.savePicture());
                let speed = '';
                if (bench) {
                    const times = [];
                    for (let i = 0; i < bench + 2; i++) { const from = performance.now(); await api.draw(); await api.idle(); times.push(performance.now() - from); }
                    speed = `, ${times.slice(2).sort((a, b) => a - b)[bench >> 1].toFixed(1)} ms a frame`;
                }
                await tell(`${file}${speed}`);
            }
        } catch (error) { ok = false; await tell(`error: ${name}: ${error.message}`); element('error').textContent = ''; }
    }
    return ok;
}

const job = JSON.parse(document.getElementById('job').textContent);
const passed = await (job.units ? check(job) : shoot(job)).catch(async error => { await tell('error: ' + error.message); return false; });
await post('/end', passed ? 'ok' : 'failed');
