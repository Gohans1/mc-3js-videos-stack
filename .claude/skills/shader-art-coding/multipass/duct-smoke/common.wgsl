// Shared canonical 90-degree elbow-duct geometry, grid transforms, and inflow profile.
// Canonical geometry shared with glsl-studies (vfx_realistic/11_bent_duct_smoke.glsl):
//   Bend center C = (-0.15, 0.15), channel width W = 0.60 (half-width 0.30),
//   extruded Z-depth D = 0.60 (|z| <= 0.30), glass wall thickness t_wall = 0.045,
//   bend centerline R_bend = 0.70 (R_in = 0.40, R_out = 1.00), theta in [-PI/2, 0],
//   inlet leg x in [-0.85, -0.15] at y = -0.55, outlet leg y in [0.15, 0.85] at x = 0.55.
//   Interior baffle at theta = -PI/4 from r = 1.00 inward by BAFFLE_LEN (default 0.30), thickness 0.05.
//   2D [0,1]^2 simulation mapping: x = -0.85 + 1.80 * u, y = -0.95 + 1.80 * v.
// @knob INLET_SPEED 0.4 2 0.05 Inlet jet speed
// @knob BAFFLE_LEN 0 0.45 0.02 Baffle reach

const BAFFLE_LEN: f32 = 0.30;
const INLET_SPEED: f32 = 1.15;
const SOLVER_DT: f32 = 0.012;

const DUCT_BEND_CENTER = vec2f(-0.15, 0.15);
const DUCT_HALF_WIDTH: f32 = 0.30;
const DUCT_BEND_R: f32 = 0.70;
const DUCT_WALL_T: f32 = 0.045;
const DUCT_HALF_DEPTH: f32 = 0.30;
const DUCT_DOMAIN_SIZE: f32 = 1.80;
const DUCT_DOMAIN_ORIGIN = vec2f(-0.85, -0.95);

fn uvToDuct(uv: vec2f) -> vec2f {
    return DUCT_DOMAIN_ORIGIN + DUCT_DOMAIN_SIZE * uv;
}

fn ductToUv(p: vec2f) -> vec2f {
    return (p - DUCT_DOMAIN_ORIGIN) / DUCT_DOMAIN_SIZE;
}

fn ductChannelSDF(p: vec2f) -> f32 {
    let dIn = sdSegment(p, vec2f(-2.0, -0.55), vec2f(-0.15, -0.55));
    let dOut = sdSegment(p, vec2f(0.55, 0.15), vec2f(0.55, 2.0));
    let q = p - DUCT_BEND_CENTER;
    let dArc = select(min(length(q - vec2f(0.0, -DUCT_BEND_R)), length(q - vec2f(DUCT_BEND_R, 0.0))), abs(length(q) - DUCT_BEND_R), q.x >= 0.0 && q.y <= 0.0);
    return min(min(dIn, dOut), dArc) - DUCT_HALF_WIDTH;
}

fn ductBaffleSDF(p: vec2f) -> f32 {
    if (BAFFLE_LEN <= 0.005) { return 1e5; }
    const dir = vec2f(0.70710678, -0.70710678);
    let rTip = clamp(1.0 - BAFFLE_LEN, 0.44, 0.99);
    let a = DUCT_BEND_CENTER + rTip * dir;
    let b = DUCT_BEND_CENTER + 1.02 * dir;
    return sdSegment(p, a, b) - 0.025;
}

// Negative inside open fluid domain, positive inside solid duct walls or baffle.
fn ductFluidSDF(p: vec2f) -> f32 {
    return max(ductChannelSDF(p), -ductBaffleSDF(p));
}

fn ductInletVelocity(uv: vec2f, time: f32) -> f32 {
    let p = uvToDuct(uv);
    let s = (p.y + 0.55) / DUCT_HALF_WIDTH;
    let prof = max(0.0, 1.0 - s * s * s * s);
    let pulse = 1.0 + 0.12 * sin(5.4 * time + 3.4 * s);
    return (INLET_SPEED / DUCT_DOMAIN_SIZE) * prof * pulse;
}
