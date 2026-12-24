// Shared world bounds, grid metadata, mesh evaluators, and analytic references for the 2-pass 3D SDF atlas study.
// @knob WALL_THICKNESS 0.015 0.12 0.002 Wall thickness
// @knob CUTAWAY 0 1 0.05 Shell cutaway

const WALL_THICKNESS: f32 = 0.068;  // hollow seed-capsule wall thickness in world units
const CUTAWAY: f32 = 0.35;          // 0 closed capsule | >0 split-shell cutaway revealing inner wall

const VOL_MIN = vec3f(-1.22, -0.02, -0.66);
const VOL_MAX = vec3f(1.22, 1.26, 0.66);
const VOL_DIMS = vec3f(128.0, 64.0, 64.0);
const VOL_TILES_PER_ROW: f32 = 8.0; // 8 x 8 tiles of 128 x 64 slices = 1024 x 512 isotropic atlas (~0.020 voxel)

const TORUS_POS = vec3f(-0.62, 0.56, 0.04);
const TORUS_RAD = vec2f(0.40, 0.145);
const CAPSULE_POS = vec3f(0.58, 0.66, -0.02);
const CAPSULE_HALF_H: f32 = 0.22;
const CAPSULE_MID_R: f32 = 0.36;
const CAPSULE_CUT_Y: f32 = 0.18;

const MAT_FLOOR: f32 = 1.0;
const MAT_PLINTH: f32 = 2.0;
const MAT_TORUS: f32 = 3.0;
const MAT_CAPSULE: f32 = 4.0;

fn sdfVoxelSpacing() -> f32 {
    let spacing = (VOL_MAX - VOL_MIN) / max(VOL_DIMS - 1.0, vec3f(1.0));
    return max(spacing.x, max(spacing.y, spacing.z));
}

fn torusMeshVertex(iu: f32, iv: f32, nu: f32, nv: f32) -> vec3f {
    let u = TAU * iu / nu;
    let v = TAU * iv / nv;
    let rr = TORUS_RAD.x + TORUS_RAD.y * cos(v);
    return vec3f(rr * cos(u), TORUS_RAD.y * sin(v), rr * sin(u));
}

// Local-patch closest-triangle query on a closed 72 x 36 oriented torus mesh (5,184 tris, matching bake_mesh_sdf.py).
// Returns vec2f(signedMeshDist, signDisagreementFlag).
fn meshTorusSigned(p: vec3f) -> vec2f {
    const NU: f32 = 72.0;
    const NV: f32 = 36.0;
    let rXZ = length(p.xz);
    var angU = select(0.0, atan2(p.z, p.x), rXZ > 1e-6);
    if (angU < 0.0) { angU += TAU; }
    var angV = atan2(p.y, rXZ - TORUS_RAD.x);
    if (angV < 0.0) { angV += TAU; }

    let uCenter = floor(angU / TAU * NU + 0.5);
    let vCenter = floor(angV / TAU * NV + 0.5);

    var bestD = 1e9;
    var bestQ = vec3f(0.0);
    var bestN = vec3f(0.0, 1.0, 0.0);

    for (var du = -1; du <= 0; du++) {
        for (var dv = -1; dv <= 0; dv++) {
            let iu0 = floorMod(uCenter + f32(du), NU);
            let iu1 = floorMod(iu0 + 1.0, NU);
            let iv0 = floorMod(vCenter + f32(dv), NV);
            let iv1 = floorMod(iv0 + 1.0, NV);

            let v00 = torusMeshVertex(iu0, iv0, NU, NV);
            let v01 = torusMeshVertex(iu0, iv1, NU, NV);
            let v11 = torusMeshVertex(iu1, iv1, NU, NV);
            let v10 = torusMeshVertex(iu1, iv0, NU, NV);

            let q1 = closestPointOnTriangle(p, v00, v01, v11);
            let d1 = length(p - q1);
            if (d1 < bestD) {
                bestD = d1;
                bestQ = q1;
                bestN = normalize(cross(v01 - v00, v11 - v00));
            }

            let q2 = closestPointOnTriangle(p, v00, v11, v10);
            let d2 = length(p - q2);
            if (d2 < bestD) {
                bestD = d2;
                bestQ = q2;
                bestN = normalize(cross(v11 - v00, v10 - v00));
            }
        }
    }

    // Independent sign check: compare closest-triangle normal sign against torus tube-center radial sign.
    let tubeCenter = select(vec3f(TORUS_RAD.x, 0.0, 0.0), vec3f(p.xz / rXZ * TORUS_RAD.x, 0.0).xzy, rXZ > 1e-6);
    let smoothOut = normalize(bestQ - tubeCenter);
    let signSmooth = select(-1.0, 1.0, dot(p - bestQ, smoothOut) >= 0.0);
    let signFace = select(-1.0, 1.0, dot(p - bestQ, bestN) >= 0.0);
    let disagree = select(0.0, 1.0, bestD > 0.004 && signSmooth != signFace);
    return vec2f(signSmooth * bestD, disagree);
}

fn sdHollowCapsuleExact(p: vec3f, halfH: f32, midR: f32, cutY: f32, wallThick: f32) -> f32 {
    let q = vec2f(length(p.xz), p.y);
    let dRim = length(q - vec2f(midR, cutY));
    let dSide = abs(q.x - midR);
    let dBot = abs(length(vec2f(q.x, q.y + halfH)) - midR);
    let dCenter = select(select(dBot, dSide, q.y >= -halfH), dRim, q.y >= cutY);
    return dCenter - 0.5 * wallThick;
}

fn smaxCut(a: f32, b: f32, k: f32) -> f32 {
    let h = max(k - abs(a - b), 0.0) / max(k, 1e-5);
    return max(a, b) + h * h * k * 0.25;
}

fn analyticCapsuleWithCutaway(p: vec3f) -> f32 {
    var pc = p - CAPSULE_POS;
    let lanes1 = rot2(-0.38) * pc.xz;
    pc = vec3f(lanes1.x, pc.y, lanes1.y);
    var dc = sdHollowCapsuleExact(pc, CAPSULE_HALF_H, CAPSULE_MID_R, CAPSULE_CUT_Y, WALL_THICKNESS);
    if (CUTAWAY > 0.01) {
        let angle = mix(0.02, 1.12, saturate(CUTAWAY));
        let wedge = abs(pc.x) * cos(angle) - pc.z * sin(angle);
        let cutFloor = -0.34 - pc.y;
        let cutRegion = smaxCut(wedge, cutFloor, 0.028);
        dc = smaxCut(dc, -cutRegion, 0.014);
    }
    return dc;
}

fn analyticSubjects(p: vec3f) -> vec2f {
    var pt = p - TORUS_POS;
    let lanes1 = rot2(-0.28) * pt.xz;
    pt = vec3f(lanes1.x, pt.y, lanes1.y);
    pt = vec3f(pt.x, rot2(1.18) * pt.yz);
    let dt = sdTorus(pt, TORUS_RAD);
    let dc = analyticCapsuleWithCutaway(p);
    return select(vec2f(dc, MAT_CAPSULE), vec2f(dt, MAT_TORUS), dt < dc);
}

// Evaluates the baked subjects (faceted torus mesh + hollow capsule) and returns vec3f(dBaked, dAnalytic, signDisagree).
fn evaluateBakeVoxel(p: vec3f) -> vec3f {
    var pt = p - TORUS_POS;
    let lanes1 = rot2(-0.28) * pt.xz;
    pt = vec3f(lanes1.x, pt.y, lanes1.y);
    pt = vec3f(pt.x, rot2(1.18) * pt.yz);
    let mt = meshTorusSigned(pt);
    let dtRef = sdTorus(pt, TORUS_RAD);
    let dc = analyticCapsuleWithCutaway(p);

    let dBaked = min(mt.x, dc);
    let dRef = min(dtRef, dc);
    let disagree = select(mt.y, 1.0, (dBaked < 0.0) != (dRef < 0.0));
    return vec3f(dBaked, dRef, disagree);
}
