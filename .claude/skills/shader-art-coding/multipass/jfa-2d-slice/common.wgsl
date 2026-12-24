// Shared exact 2D slice geometry for the 2D Jump Flooding Algorithm (JFA) slice experiment.
// Evaluates exact 2D Euclidean cross-sections of the closed torus (2D annulus slice at z = SLICE_Z) and
// the hollow thin-walled seed capsule (2D U-shaped meridian shell), so 2D JFA nearest-seed propagation
// error is measured directly against true 2D Euclidean distance with zero off-plane 3D bias.
// @knob SLICE_Z -0.12 0.12 0.01 Slice Z
// @knob WALL_THICKNESS 0.015 0.12 0.002 Wall thickness
// @knob CUTAWAY 0 1 0.05 Lip cutaway

const SLICE_Z: f32 = 0.0;           // Z cross-section offset in world units (-0.12..0.12)
const WALL_THICKNESS: f32 = 0.068;  // hollow capsule wall thickness in world units
const CUTAWAY: f32 = 0.0;           // 0 symmetric U-shell | >0 clips upper right lip to test corners

// Square isotropic 2D domain so pixel spacing dx == dy == SLICE_SPAN / 256.
const SLICE_ORIGIN = vec2f(-1.35, -0.75);
const SLICE_SPAN: f32 = 2.70;

const TORUS_CENTER_2D = vec2f(-0.62, 0.56);
const TORUS_RAD_2D = vec2f(0.40, 0.145);
const CAPSULE_CENTER_2D = vec2f(0.58, 0.62);
const CAPSULE_HALF_H: f32 = 0.22;
const CAPSULE_MID_R: f32 = 0.36;
const CAPSULE_CUT_Y: f32 = 0.18;

// Exact 2D Euclidean SDF of the hollow seed-capsule cross-section in the slice plane z = zPos.
fn sdHollowCapsuleSlice2D(p: vec2f, zPos: f32, halfH: f32, midR: f32, cutY: f32, wallThick: f32) -> f32 {
    let az = abs(zPos);
    let rEff = sqrt(max(midR * midR - az * az, 0.0004));
    let q = vec2f(abs(p.x), p.y);
    let dRim = length(q - vec2f(rEff, cutY));
    let dSide = abs(q.x - rEff);
    let dBot = abs(length(vec2f(q.x, q.y + halfH)) - rEff);
    let dCenter = select(select(dBot, dSide, q.y >= -halfH), dRim, q.y >= cutY);
    return dCenter - 0.5 * wallThick;
}

// Exact 2D Euclidean SDF of the torus (in the XY plane) + hollow seed capsule cross-section at z = zPos.
fn exactSlice2D(xy: vec2f, zPos: f32) -> f32 {
    let tubeR = sqrt(max(TORUS_RAD_2D.y * TORUS_RAD_2D.y - zPos * zPos, 0.0004));
    let dt = abs(length(xy - TORUS_CENTER_2D) - TORUS_RAD_2D.x) - tubeR;

    let pc = xy - CAPSULE_CENTER_2D;
    var dc = sdHollowCapsuleSlice2D(pc, zPos, CAPSULE_HALF_H, CAPSULE_MID_R, CAPSULE_CUT_Y, WALL_THICKNESS);
    if (CUTAWAY > 0.01) {
        let cutX = mix(0.42, 0.05, saturate(CUTAWAY));
        let cutBox = max(pc.x - cutX, pc.y - 0.05);
        dc = max(dc, cutBox);
    }
    return min(dt, dc);
}

fn slicePixelToWorld(pixelCenter: vec2f, texSize: vec2f) -> vec2f {
    return SLICE_ORIGIN + (pixelCenter / max(texSize, vec2f(1.0))) * SLICE_SPAN;
}
