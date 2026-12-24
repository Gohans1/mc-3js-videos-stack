//! raymarch: sphere tracing, normals, soft shadows and ambient occlusion for SDF scenes.
//! SCENE CONTRACT: your shader defines   fn map(p: vec3f) -> vec2f   returning vec2f(distance, materialId).
//! `bundle` refuses a shader that calls these helpers without it.

const RAYMARCH_MAX_STEPS: i32 = 256;

/// Sphere-trace from ro along unit rd between tmin and tmax.
/// Returns vec3f(t, materialId, stepCount). t is -1 on a miss.
/// The hit threshold grows with t (about one pixel's footprint), so distant surfaces don't burn steps.
/// stepScale is 1 for exact or bound fields. Use < 1 (e.g. 0.6) when map() has Lipschitz > 1 (displacement, warps, twist).
/// @use every SDF raymarcher
/// @see https://iquilezles.org/articles/raymarchingdf/
fn raymarch(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32, stepScale: f32) -> vec3f {
    var t = tmin;
    for (var i = 0; i < RAYMARCH_MAX_STEPS; i++) {
        let h = map(ro + rd * t);
        if (abs(h.x) < max(0.0002 * t, 1e-5)) { return vec3f(t, h.y, f32(i)); }
        t += h.x * stepScale;
        if (t > tmax) { break; }
    }
    return vec3f(-1.0, -1.0, f32(RAYMARCH_MAX_STEPS));
}

/// Conservative step size for a sampled 3D SDF with voxel spacing voxelSize.
/// Uses stepScale * d outside the narrow band and caps steps near zero to avoid skipping thin walls
/// or grazing silhouettes under trilinear interpolation error.
/// @use sampled SDF raymarching, thin-shell sphere tracing, error-budgeted distance volumes
fn sdfConservativeStep(d: f32, stepScale: f32, voxelSize: f32, hitEps: f32) -> f32 {
    let s = clamp(stepScale, 0.1, 1.0);
    let ad = max(d, 0.0);
    if (ad <= hitEps) { return 0.0; }
    let baseStep = ad * s;
    if (voxelSize > 0.0 && ad < 1.5 * voxelSize) {
        let bandStep = min(baseStep, 0.35 * voxelSize);
        return max(bandStep, min(0.15 * voxelSize, max(0.5 * ad, hitEps)));
    }
    return max(baseStep, hitEps);
}

/// Conservative sphere trace with zero-crossing detection and bisection refinement for sampled distance fields.
/// Returns vec3f(t, materialId, stepCount) with t = -1 on a miss.
/// Whenever a step crosses from positive to negative distance, refines the bracket [tPrev, t] with refineSteps
/// bisection iterations so hit depth and normals stay accurate on thin shells and grazing rays.
/// @use baked 3D SDF raymarching, thin-walled shells, trilinear volume fields
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/RayMarchSDFMaterial.js
fn raymarchRefined(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32, stepScale: f32, voxelSize: f32, refineSteps: i32) -> vec3f {
    var t = tmin;
    var tPrev = tmin;
    var dPrev = 1e9;
    for (var i = 0; i < RAYMARCH_MAX_STEPS; i++) {
        let h = map(ro + rd * t);
        let hitEps = max(0.0002 * t, 1e-5);
        if (h.x <= 0.0 && dPrev > 0.0 && i > 0) {
            var tLo = tPrev;
            var tHi = t;
            var matId = h.y;
            let nRef = clamp(refineSteps, 0, 12);
            for (var j = 0; j < nRef; j++) {
                let tMid = 0.5 * (tLo + tHi);
                let hm = map(ro + rd * tMid);
                if (hm.x > 0.0) {
                    tLo = tMid;
                } else {
                    tHi = tMid;
                    matId = hm.y;
                }
            }
            return vec3f(0.5 * (tLo + tHi), matId, f32(i + nRef));
        }
        if (abs(h.x) <= hitEps || h.x <= 0.0) {
            return vec3f(t, h.y, f32(i));
        }
        tPrev = t;
        dPrev = h.x;
        t += sdfConservativeStep(h.x, stepScale, voxelSize, hitEps);
        if (t > tmax) { break; }
    }
    return vec3f(-1.0, -1.0, f32(RAYMARCH_MAX_STEPS));
}

/// Surface normal from 4 tetrahedral samples (cheaper than 6 central differences, and still centered).
/// eps should scale with distance, e.g. 0.0005 * t: that filters distant detail and avoids sparkling.
/// @use shading any SDF hit
/// @see https://iquilezles.org/articles/normalsSDF/
fn calcNormal(p: vec3f, eps: f32) -> vec3f {
    var n = vec3f(0.0);
    for (var i = 0; i < 4; i++) {
        let e = 0.5773 * (2.0 * vec3f(f32(((i + 3) >> 1) & 1), f32((i >> 1) & 1), f32(i & 1)) - 1.0);
        n += e * map(p + e * eps).x;
    }
    return normalize(n);
}

/// Soft shadow toward a light along unit rd. k controls sharpness (k is about 1 / light angular size: 8 soft, 32 hard).
/// Uses the "closest approach between samples" estimate, which removes banding from sharp-cornered occluders.
/// Returns 0 (full shadow) .. 1 (lit).
/// @use sun shadows, contact shadows, penumbrae
/// @see https://iquilezles.org/articles/rmshadows/
fn softShadow(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32, k: f32) -> f32 {
    var res = 1.0;
    var t = tmin;
    var ph = 1e10;
    for (var i = 0; i < 64; i++) {
        let h = map(ro + rd * t).x;
        if (h < 0.0001) { return 0.0; }
        let y = h * h / (2.0 * ph);
        let d = sqrt(max(h * h - y * y, 0.0));
        res = min(res, k * d / max(t - y, 1e-4));
        ph = h;
        t += clamp(h, 0.005, 0.5);
        if (res < 0.001 || t > tmax) { break; }
    }
    res = saturate(res);
    return res * res * (3.0 - 2.0 * res);
}

/// Ambient occlusion from 5 distance samples along the normal. Compares the expected distance with the actual one.
/// scale is the sampling reach in scene units (about 0.12 for a unit-sized object). Returns 0 (occluded) .. 1 (open).
/// @use crevices, contact darkening, grounding objects on floors
/// @see https://iquilezles.org/articles/nvscene2008/rwwtt.pdf
fn calcAO(p: vec3f, n: vec3f, scale: f32) -> f32 {
    var occ = 0.0;
    var weight = 1.0;
    for (var i = 0; i < 5; i++) {
        let h = 0.01 + scale * f32(i) / 4.0;
        let d = map(p + h * n).x;
        occ += (h - d) * weight;
        weight *= 0.95;
    }
    return saturate(1.0 - 3.0 * occ / max(scale / 0.12, 1e-3));
}

/// Thickness behind a surface point, estimated by sampling the SDF inside along -n (an "inverse AO").
/// Returns 0 (thin, light passes through) .. 1 (thick). maxDepth is the deepest sample in scene units.
/// @use translucency, subsurface tint, wax and jade, glowing thin edges
fn sdfThickness(p: vec3f, n: vec3f, maxDepth: f32) -> f32 {
    var acc = 0.0;
    for (var i = 0; i < 4; i++) {
        let h = maxDepth * (f32(i) + 1.0) / 4.0;
        acc += saturate(-map(p - n * h).x / h);
    }
    return acc / 4.0;
}
