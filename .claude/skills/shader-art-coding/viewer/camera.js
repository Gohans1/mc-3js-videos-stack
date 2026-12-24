// Camera paths for the scenes that test motion, and the matrices they need. Matrices are column-major.
const DEFAULT_RIG = {
    heroRo: [0, 0.85, 3.8], heroTa: [0, 0.42, 0], fov: 45, roll: 0,
    strafeAmp: [1.35, 0.06, 0.18], strafeFreq: 1.15,
    disoccludeStart: [-1.05, 0.82, 3.4], disoccludeEnd: [1.05, 0.82, 3.0], disoccludePeriod: 2.0,
    cutB: { ro: [2.2, 1.45, -1.6], ta: [0, 0.45, 0], fov: 50, roll: 0 }, cutPeriod: 0.5,
    near: 0.05, far: 400.0,
};
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const lerp3 = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
}

// WebGPU clip space: depth from 0 at `near` to 1 at `far`. `rays` is a mat3x3f from (clip x, clip y, 1)
// to a direction in the world.
function cameraPose(ro, ta, up, fov, aspect, near, far) {
    const w = norm3(sub3(ta, ro)), u = norm3(cross3(w, up)), v = cross3(u, w);
    const focal = 1 / Math.tan(fov * Math.PI / 360);
    const view = new Float32Array([
        u[0], v[0], -w[0], 0, u[1], v[1], -w[1], 0, u[2], v[2], -w[2], 0, -dot3(u, ro), -dot3(v, ro), dot3(w, ro), 1]);
    const proj = new Float32Array([
        focal / aspect, 0, 0, 0, 0, focal, 0, 0, 0, 0, far / (near - far), -1, 0, 0, near * far / (near - far), 0]);
    const rays = [...u.map(x => x * aspect / focal), 0, ...v.map(x => x / focal), 0, ...w, 0];
    return { ro, ta, fov, focal, near, far, cam: [...u, ...v, ...w], rays, viewProj: multiply(proj, view) };
}

function cameraOnPath(path, rig, t, aspect) {
    const r = { ...DEFAULT_RIG, ...rig };
    let { heroRo: ro, heroTa: ta, fov, roll } = r, windActive = 0, animTime = 0, shotId = 0;
    if (path === 'strafe') {
        const s = Math.sin(t * r.strafeFreq), c = Math.cos(t * r.strafeFreq), amp = r.strafeAmp;
        ro = [ro[0] + amp[0] * s, ro[1] + amp[1] * Math.sin(2 * t * r.strafeFreq), ro[2] + amp[2] * (1 - c)];
        ta = [ta[0] + 0.15 * amp[0] * s, ta[1], ta[2]];
    } else if (path === 'wind-only') {
        windActive = 1; animTime = t;
    } else if (path === 'disocclusion') {
        ro = lerp3(r.disoccludeStart, r.disoccludeEnd, 0.5 - 0.5 * Math.cos(2 * Math.PI * t / r.disoccludePeriod));
    } else if (path === 'cut') {
        shotId = Math.floor((t + 1e-6) / r.cutPeriod) % 2;
        if (shotId === 1) ({ ro, ta, fov, roll } = { ...r, ...r.cutB });
        windActive = 1; animTime = t;
    }
    return { camera: cameraPose(ro, ta, [Math.sin(roll), Math.cos(roll), 0], fov, aspect, r.near, r.far), windActive, animTime, shotId };
}

const frameSeed = (seed, index) => (seed ^ Math.imul(index + 1, 0x9E3779B9)) >>> 0;
