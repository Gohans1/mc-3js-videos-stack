// Shared domain, canonical tidal-inlet bed geometry, erodibility, and boundary helpers.
// Domain: world XZ in metres, X in [-24, 24], Z in [-16, 16].
// @knob GATE_OPEN 0 1 0.05 Gate opening
// @knob TIDE_LEVEL -0.1 1.1 0.05 Tide level (m)
// @knob BOUNDARY_MODE 0 2 1 Boundary mode
// @knob SEDIMENT_RATE 0 2 0.05 Sediment rate
// @knob INIT_MODE 0 3 1 Init mode
// @knob CAM_VIEW 0 1 1 Camera view

const GATE_OPEN: f32 = 1.0;
const TIDE_LEVEL: f32 = 0.52;
const BOUNDARY_MODE: f32 = 2.0;
const SEDIMENT_RATE: f32 = 0.35;
const INIT_MODE: f32 = 0.0;
const CAM_VIEW: f32 = 0.0;

const INLET_GRAVITY: f32 = 9.81;
const INLET_X_MIN: f32 = -24.0;
const INLET_X_MAX: f32 = 24.0;
const INLET_Z_MIN: f32 = -16.0;
const INLET_Z_MAX: f32 = 16.0;

fn inletHash(p: vec2f) -> f32 {
    let q = vec2u(vec2i(floor(p)) + 4096) * vec2u(1597334677u, 3812015801u);
    var n = (q.x ^ q.y) * 1597334677u;
    n ^= n >> 16u;
    return f32(n) * (1.0 / 4294967295.0);
}

fn inletNoise(p: vec2f) -> f32 {
    let i = floor(p);
    var f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(inletHash(i), inletHash(i + vec2f(1.0, 0.0)), f.x),
               mix(inletHash(i + vec2f(0.0, 1.0)), inletHash(i + vec2f(1.0, 1.0)), f.x), f.y);
}

fn inletFbm(p: vec2f) -> f32 {
    const R = mat2x2f(0.8, 0.6, -0.6, 0.8);
    return 0.54 * inletNoise(p) + 0.27 * inletNoise(R * p * 2.03 + 17.0)
         + 0.13 * inletNoise(p * 4.19 - 8.0) + 0.06 * inletNoise(R * p * 8.37);
}

fn inletCenterZ(x: f32) -> f32 {
    let s = smoothstep(2.0, 10.0, abs(x));
    return s * (2.6 * sin(0.14 * x) + 1.15 * sin(0.27 * x + 0.7));
}

fn inletBed(p: vec2f) -> f32 {
    let zc = inletCenterZ(p.x);
    let distC = abs(p.y - zc);
    let halfW = mix(3.2, 4.1 + 0.65 * sin(0.12 * p.x), smoothstep(1.8, 7.0, abs(p.x)));
    let bank = smoothstep(halfW * 0.55, halfW * 1.45, distC);
    let levee = smoothstep(8.2, 13.8, abs(p.y));
    let slope = mix(-0.68, 0.18, saturate((p.x + 24.0) / 48.0));
    let channelFloor = slope - 0.34 * (1.0 - bank);
    let marshFlat = 0.24 + 0.42 * bank + 0.78 * levee;
    let micro = (inletFbm(p * 0.22) - 0.5) * 0.18 * (0.35 + 0.65 * bank);
    let bed = mix(channelFloor, marshFlat, bank) + micro;
    let weirX = 1.0 - smoothstep(1.2, 2.3, abs(p.x));
    let opening = 1.0 - smoothstep(2.6, 3.5, abs(p.y));
    let sill = -0.36;
    let abutment = 1.65;
    let structure = mix(abutment, sill, opening);
    return mix(bed, structure, weirX);
}

fn inletBankMask(p: vec2f) -> f32 {
    let zc = inletCenterZ(p.x);
    let distC = abs(p.y - zc);
    let halfW = mix(3.2, 4.1 + 0.65 * sin(0.12 * p.x), smoothstep(1.8, 7.0, abs(p.x)));
    return smoothstep(halfW * 0.55, halfW * 1.45, distC);
}

fn inletErodibility(p: vec2f) -> f32 {
    if (abs(p.x) < 2.2) { return 0.0; }
    let weirGuard = smoothstep(2.2, 2.7, abs(p.x));
    let bank = inletBankMask(p);
    let erod = mix(0.85, 0.15, smoothstep(0.45, 0.75, bank));
    return erod * weirGuard;
}

fn simCellSize(res: vec2f) -> vec2f {
    return vec2f(INLET_X_MAX - INLET_X_MIN, INLET_Z_MAX - INLET_Z_MIN) / res;
}

fn simCellToWorld(id: vec2i, res: vec2f) -> vec2f {
    return vec2f(INLET_X_MIN, INLET_Z_MIN) + (vec2f(id) + 0.5) * simCellSize(res);
}

fn worldToSimUv(xz: vec2f) -> vec2f {
    return (xz - vec2f(INLET_X_MIN, INLET_Z_MIN)) / vec2f(INLET_X_MAX - INLET_X_MIN, INLET_Z_MAX - INLET_Z_MIN);
}

fn initialWaterDepth(xz: vec2f, bed: f32, initM: i32) -> f32 {
    if (initM == 1) {
        return max(0.0, 0.55 - bed);
    }
    if (initM == 2) {
        let d = xz - vec2f(-8.0, 0.0);
        let eta = 0.45 + 0.35 * exp(-dot(d, d) / 18.0) - 0.012 * xz.x;
        return max(0.0, eta - bed);
    }
    let headEta = max(0.55, TIDE_LEVEL);
    return select(0.0, max(0.0, headEta - bed), xz.x < -1.0);
}

fn tidalElevation(time: f32) -> f32 {
    return TIDE_LEVEL + 0.06 * sin(0.55 * time);
}

// Shared deterministic West tidal boundary inflow (m^3/s), evaluated identically in state.glsl and diag.glsl.
fn westInletInflow(bedSelf: f32, hSelf: f32, time: f32, dt: f32, cellSize: vec2f) -> f32 {
    let bMode = i32(floor(BOUNDARY_MODE + 0.5));
    if (bMode != 2) { return 0.0; }
    let etaTide = tidalElevation(time);
    let etaSelf = bedSelf + hSelf;
    let dEta = etaTide - etaSelf;
    if (dEta <= 0.0) { return 0.0; }
    let hExt = max(0.0, etaTide - bedSelf);
    let hFace = max(hExt, hSelf);
    let cEff = min(sqrt(INLET_GRAVITY * hFace), 0.35 * cellSize.x / max(dt, 1e-5));
    return cellSize.y * cEff * dEta;
}

fn gateLeafBottomY(gateOpen: f32) -> f32 {
    return -0.36 + 2.1 * saturate(gateOpen);
}
