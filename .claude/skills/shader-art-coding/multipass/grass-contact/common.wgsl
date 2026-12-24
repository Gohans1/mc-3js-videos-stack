// Shared constants, art controls, terrain heightfield, and probe path for the grass-contact simulation.
// iChannel0 = the contact field in both passes (32-bit float, nearest).
// @knob PROBE_MODE 0 1 1 Probe mode (0=path 1=manual)
// @knob PROBE_X -100 100 0.1 Probe X (m)
// @knob PROBE_Z -100 100 0.1 Probe Z (m)
// @knob WIND_STRENGTH 0 1.8 0.05 Wind strength
// @knob SUN_AZIMUTH -3.14 3.14 0.05 Sun azimuth
// @knob SUN_ELEVATION 0.06 1.3 0.02 Sun elevation
// @knob CAM_YAW -3.14 3.14 0.05 Camera yaw
// @knob CAM_PITCH 0.05 0.85 0.02 Camera pitch
// @knob CAM_DIST 2 18 0.2 Camera distance
// @knob LOD_BOUNDARY 3 18 0.25 LOD boundary (m)

const PROBE_MODE: f32 = 0.0;      // 0 = scripted LOD-crossing path, 1 = manual (PROBE_X, PROBE_Z)
const PROBE_X: f32 = 0.0;
const PROBE_Z: f32 = 6.0;
const WIND_STRENGTH: f32 = 0.65;
const SUN_AZIMUTH: f32 = 0.75;
const SUN_ELEVATION: f32 = 0.42;
const CAM_YAW: f32 = 0.0;
const CAM_PITCH: f32 = 0.24;
const CAM_DIST: f32 = 6.0;
const LOD_BOUNDARY: f32 = 9.5;

const CONTACT_RES: i32 = 128;
const CONTACT_CELL_SIZE: f32 = 0.25;
const CONTACT_FIXED_DT: f32 = 1.0 / 60.0;
const CONTACT_OMEGA: f32 = 2.5;
const CONTACT_WEIGHT_DECAY: f32 = 0.85;
const CONTACT_MAX_DISP: f32 = 0.62;
const CONTACT_MAX_SPEED: f32 = 6.0;
const PROBE_RADIUS: f32 = 0.42;
const CONTACT_RADIUS: f32 = 0.96;

fn grassTerrainHeight(xz: vec2f) -> f32 {
    let hill = 0.24 * sin(0.17 * xz.x + 0.30) * cos(0.15 * xz.y - 0.20);
    let undulation = 0.16 * (valueNoise2d(xz * 0.14) - 0.5);
    return hill + undulation;
}

fn grassTerrainNormal(xz: vec2f) -> vec3f {
    let e = 0.06;
    let hx = grassTerrainHeight(xz + vec2f(e, 0.0)) - grassTerrainHeight(xz - vec2f(e, 0.0));
    let hz = grassTerrainHeight(xz + vec2f(0.0, e)) - grassTerrainHeight(xz - vec2f(0.0, e));
    return normalize(vec3f(-hx, 2.0 * e, -hz));
}

fn grassScriptedProbe(simTime: f32) -> vec2f {
    let angle = TAU * simTime / 7.0;
    return vec2f(3.2 * sin(angle), 9.5 - 5.5 * cos(angle));
}

fn grassProbeXZ(simTime: f32) -> vec2f {
    let scripted = grassScriptedProbe(simTime);
    let manual = vec2f(PROBE_X, PROBE_Z);
    return mix(scripted, manual, step(0.5, PROBE_MODE));
}

fn grassGridOrigin(focusXZ: vec2f, gridDim: vec2i) -> vec2i {
    return vec2i(floor(focusXZ / CONTACT_CELL_SIZE)) - gridDim / 2;
}
