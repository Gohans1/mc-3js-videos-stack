// Milkweed seed head rendered with depth-sorted anisotropic 3D Gaussian splats vs supersampled exact curves.
// @render time=0.0
// @variant DEBUG_MODE=1
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
// @variant DEBUG_MODE=6
// @variant RENDER_MODE=1
// @mode 1 Projected 2D ellipses
// @mode 2 Tangents & seed normals
// @mode 3 Filament IDs
// @mode 4 Hit cost & near-plane fade
// @mode 5 Integrated alpha & silhouette
// @mode 6 Split: splats (L) vs supersampled curves (R)
// @knob CAMERA_TILT 0 1.57 0.02 Camera tilt (end-on)
// @knob CAMERA_DIST 0.05 3.4 0.05 Camera distance (near-plane)
// @knob LIGHT_ANGLE 0 6.28 0.05 Light azimuth
// @knob MIN_FOOTPRINT 0.2 1.6 0.02 Min footprint (px)
// @knob EXPOSURE 0.4 2.4 0.02 Exposure
const DEBUG_MODE: i32 = 0;   // 1 2D ellipse contours, 2 tangents/normals, 3 filament IDs, 4 hit cost & near-plane fade, 5 integrated alpha & silhouette, 6 split splats vs curves
const RENDER_MODE: i32 = 0;  // 0 real-time depth-sorted Gaussian splats, 1 supersampled curve reference
const REF_SAMPLES: i32 = 16;

const CAMERA_TILT: f32 = 0.22;   // elevation radians: 0.22 hero, 1.55 end-on through tuft
const CAMERA_DIST: f32 = 2.55;   // distance from seed crown: < 1.1 crosses near plane
const LIGHT_ANGLE: f32 = 0.72;   // key light azimuth offset
const MIN_FOOTPRINT: f32 = 0.42; // minimum screen sigma (px) with opacity compensation
const EXPOSURE: f32 = 1.18;

const NUM_FILAMENTS: i32 = 30;
const SPLATS_PER_FILAMENT: i32 = 16;
const MAX_SPLAT_HITS: i32 = 10;
const MAX_REF_HITS: i32 = 6;

const NEAR_Z: f32 = 0.14;
const NEAR_FADE: f32 = 0.08;
const FOV_DEG: f32 = 35.0;
const CROWN_POS = vec3f(0.0, -0.04, 0.0);

// Flattened mahogany teardrop achene with papery wing margin and sculpted apical coma collar.
fn seedSDF(p: vec3f, wingMask: ptr<function, f32>, collarMask: ptr<function, f32>, pitMask: ptr<function, f32>) -> f32 {
    var q = p - vec3f(0.0, -0.33, 0.0);
    q.x -= 0.020 * (q.y + 0.28) * (q.y + 0.28);
    let u = saturate((q.y + 0.28) / 0.56);

    let wBase = sin(pow(u, 0.62) * PI) * 0.165 + smoothstep(0.0, 0.14, u) * 0.006;
    let width = mix(0.015, max(wBase, 0.016), 1.0 - smoothstep(0.86, 1.0, u));
    let thick = width * mix(0.46, 0.28, u);

    let sc = vec3f(max(width * 0.72, 0.014), 0.275, max(thick, 0.012));
    let dCore = (length(q / sc) - 1.0) * min(sc.x, sc.z);

    // Subtle organic undulation along the papery wing margin and beveled edge taper.
    let edgeWave = 0.009 * sin(u * 13.0 + sign(q.x) * 1.4) + 0.007 * gradientNoise2d(vec2f(u * 9.0, sign(q.x) * 3.1));
    let rXZ = length(vec2f(q.x / max(width * (1.0 + edgeWave * smoothstep(0.08, 0.35, u) * (1.0 - smoothstep(0.78, 0.96, u))), 0.016), q.y / 0.28));
    let edgeTaper = 1.0 - 0.68 * smoothstep(0.55, 1.02, rXZ);
    let wingHalf = (0.0075 + 0.0030 * (1.0 - u)) * edgeTaper;
    var dWing = max((rXZ - 1.0) * width * 0.85, abs(q.z) - max(wingHalf, 0.0018));
    dWing = max(dWing, max(q.y - 0.268, -0.278 - q.y));

    var d = smin(dWing, dCore, 0.014);

    // Sculpted apical coma collar rim and recessed organic socket cup at CROWN_POS.
    let qc = p - CROWN_POS;
    let rCollar = length(qc.xz);
    let dCollar = length(vec2f(rCollar - 0.0135, qc.y + 0.004)) - 0.0068;
    let dNeck = sdRoundCone(p - vec3f(0.0, -0.085, 0.0), 0.017, 0.0135, 0.038);
    let dCollarTotal = smin(dCollar, dNeck, 0.008);
    d = smin(dCollarTotal, d, 0.012);

    // Cleanly cap the seed apex at the collar rim and carve a recessed socket pit.
    d = smax(d, qc.y - 0.003, 0.004);
    let dPit = length(qc - vec3f(0.0, 0.004, 0.0)) - 0.014;
    d = smoothSubtract(d, dPit, 0.004);

    // Longitudinal pericarp ribs and fine corky cellular micro-relief on the core.
    let coreMask = 1.0 - smoothstep(-0.01, 0.03, dCore - dWing);
    let ribs = sin(q.x * 115.0 + fbm2d(vec2f(q.x * 18.0, q.y * 6.0), 2) * 2.2) * 0.0011;
    let micro = fbm2d(vec2f(p.x * 38.0 + p.z * 26.0, p.y * 14.0), 3) * 0.0016;
    let reliefEnv = smoothstep(0.05, 0.25, u) * (1.0 - smoothstep(0.75, 0.96, u));
    d += (ribs + micro) * reliefEnv * (0.45 + 0.55 * coreMask);

    *wingMask = 1.0 - smoothstep(-0.006, 0.012, dWing - dCore);
    *collarMask = 1.0 - smoothstep(-0.005, 0.012, dCollar - dCore);
    *pitMask = 1.0 - smoothstep(-0.003, 0.010, dPit);
    return d;
}

fn seedSDFOnly(p: vec3f) -> f32 {
    var wm: f32;
    var cm: f32;
    var pm: f32;
    return seedSDF(p, &wm, &cm, &pm);
}

fn seedNormal(p: vec3f) -> vec3f {
    let e = vec2f(0.0015, -0.0015);
    return normalize(
        e.xyy * seedSDFOnly(p + e.xyy) +
        e.yyx * seedSDFOnly(p + e.yyx) +
        e.yxy * seedSDFOnly(p + e.yxy) +
        e.xxx * seedSDFOnly(p + e.xxx)
    );
}

fn seedShadow(p: vec3f, L: vec3f) -> f32 {
    let bound = iSphere(p, L, vec3f(0.0, -0.33, 0.0), 0.34);
    if (bound.y < 0.0) { return 1.0; }
    var t = max(0.015, bound.x);
    let tEnd = min(bound.y, 1.2);
    var res = 1.0;
    for (var i = 0; i < 6; i++) {
        let d = seedSDFOnly(p + L * t);
        if (d < 0.001) { return 0.05; }
        res = min(res, 10.0 * d / t);
        t += clamp(d, 0.02, 0.16);
        if (t > tEnd) { break; }
    }
    return clamp(res, 0.05, 1.0);
}

// Shared strand control points (golden-angle phyllotaxis) used by BOTH splats and supersampled curves.
fn evalFilamentControlPoints(id: i32, time: f32, p0: ptr<function, vec3f>, p1: ptr<function, vec3f>, p2: ptr<function, vec3f>, rRoot: ptr<function, f32>) {
    let fid = f32(id);
    let rnd = hash32(vec2f(fid, 11.0));
    let rnd2 = hash32(vec2f(fid, 37.0));

    let frac = (fid + 0.5) / f32(NUM_FILAMENTS);
    let az = fid * 2.39996323 + (rnd.x - 0.5) * 0.14;
    let polar = mix(0.16, 1.34, pow(frac, 0.62)) + (rnd.y - 0.5) * 0.11;
    let dir = vec3f(sin(polar) * cos(az), cos(polar), sin(polar) * sin(az));

    let rootR = mix(0.0020, 0.0115, sqrt(frac));
    *p0 = CROWN_POS + vec3f(cos(az) * rootR, -0.003 - 0.0015 * frac, sin(az) * rootR);

    let len = mix(0.64, 0.94, 0.35 + 0.65 * sin(frac * PI)) * (0.88 + 0.24 * rnd.z);
    let riseDir = normalize(mix(vec3f(0.0, 1.0, 0.0), dir, 0.58));
    *p1 = (*p0) + riseDir * (len * 0.52);

    let perp = normalize(vec3f(-sin(az), 0.0, cos(az)));
    let droop = (0.08 + 0.21 * pow(max(sin(polar), 0.0), 1.6)) * len;
    let sway = vec3f(sin(time * 0.85 + fid * 0.7), 0.0, cos(time * 0.72 + fid * 1.1)) * (0.018 * sin(frac * PI));
    *p2 = (*p0) + dir * len
       + vec3f(0.0, -droop, 0.0)
       + perp * ((rnd2.x - 0.5) * 0.14 * len)
       + vec3f(rnd2.y - 0.5, rnd2.z - 0.5, rnd.x - 0.5) * 0.05
       + sway;

    *rRoot = 0.0034 * (0.84 + 0.32 * rnd2.z);
}

fn evalFilamentPoint(p0: vec3f, p1: vec3f, p2: vec3f, rRoot: f32, s: f32, tangent: ptr<function, vec3f>, rad: ptr<function, f32>) -> vec3f {
    let om = 1.0 - s;
    let pos = om * om * p0 + 2.0 * om * s * p1 + s * s * p2;
    let dpos = 2.0 * om * (p1 - p0) + 2.0 * s * (p2 - p1);
    *tangent = normalize(dpos + vec3f(1e-6));
    let taper = pow(saturate(s), 0.72);
    *rad = rRoot * mix(1.0, 0.10, taper);
    return pos;
}

fn filamentTipFade(s: f32) -> f32 {
    return 1.0 - 0.62 * smoothstep(0.68, 1.0, s);
}

// Compute world center, covariance, and radius for filament segment k (shared by renderer & diagnostics).
fn evalFilamentSplat(k: i32, pPrev: vec3f, pCur: vec3f, tPrev: vec3f, tCur: vec3f, rPrev: f32, rCur: f32,
                     mu: ptr<function, vec3f>, tMid: ptr<function, vec3f>, rMid: ptr<function, f32>, segLen: ptr<function, f32>
) -> mat3x3f {
    let seg = pCur - pPrev;
    *segLen = length(seg);
    let axis = seg / max((*segLen), 1e-6);
    *tMid = normalize(tPrev + tCur);
    *rMid = 0.5 * (rPrev + rCur);
    // Seat the root splat slightly forward in the crown socket so its longitudinal tail does not bleed down the collar.
    let anchor = select(0.50, 0.62, k == 0);
    let sAlong = select(0.55, 0.40, k == 0) * (*segLen);
    *mu = mix(pPrev, pCur, anchor);
    return splatCov3DAxis(axis, sAlong, 0.64 * (*rMid));
}

fn lightKeyDir() -> vec3f {
    let a = LIGHT_ANGLE;
    return normalize(vec3f(cos(a) * 0.85, 0.55, sin(a) * 0.85));
}

fn lightRimDir() -> vec3f {
    let a = LIGHT_ANGLE + 2.75;
    return normalize(vec3f(cos(a) * 0.90, 0.42, sin(a) * 0.90));
}

fn shadeSeed(p: vec3f, N: vec3f, V: vec3f, wingMask: f32, collarMask: f32, pitMask: f32, keyDir: vec3f, rimDir: vec3f) -> vec3f {
    let grainFine = 0.5 + 0.5 * fbm2d(vec2f(p.x * 42.0 + p.z * 28.0, p.y * 12.0), 3);
    let striation = 0.5 + 0.5 * sin(p.x * 130.0 + gradientNoise2d(p.xy * 26.0) * 2.4);
    let wingFibers = 0.5 + 0.5 * fbm2d(vec2f(abs(p.x) * 32.0 - p.y * 18.0, p.z * 40.0), 2);

    let coreCol = mix(vec3f(0.052, 0.024, 0.012), vec3f(0.115, 0.054, 0.024), 0.65 * grainFine + 0.35 * striation);
    let wingCol = mix(vec3f(0.145, 0.088, 0.040), vec3f(0.245, 0.155, 0.072), 0.60 * wingFibers + 0.40 * grainFine);
    let collarCol = mix(vec3f(0.19, 0.125, 0.062), vec3f(0.10, 0.058, 0.028), pitMask);

    var albedo = mix(coreCol, wingCol, wingMask);
    albedo = mix(albedo, collarCol, collarMask * 0.85);
    let cavityAO = mix(1.0, 0.28, pitMask);
    var rough = mix(0.72, 0.58, wingMask);
    rough = mix(rough, 0.78, collarMask);

    let fillDir = normalize(vec3f(-0.72, 0.30, 0.52));
    var col = vec3f(0.0);
    for (var i = 0; i < 3; i++) {
        let L = select(select(rimDir, fillDir, i == 1), keyDir, i == 0);
        let lc = select(select(vec3f(0.90, 0.94, 1.00) * 0.78, vec3f(0.45, 0.58, 0.82) * 0.38, i == 1), vec3f(1.00, 0.94, 0.84) * 2.85, i == 0);
        let nl = max(dot(N, L), 0.0);
        let H = normalize(L + V);
        let nh = max(dot(N, H), 0.0);
        let nv = max(dot(N, V), 0.02);
        let F = fresnelSchlick(max(dot(H, V), 0.0), vec3f(0.035));
        let a2 = rough * rough * rough * rough;
        let denom = nh * nh * (a2 - 1.0) + 1.0;
        let D = a2 / max(PI * denom * denom, 1e-5);
        let spec = F.r * D / max(4.0 * nl * nv + 0.14, 0.14) * nl;
        // Thin papery wing margin transmits warm amber glow under backlit angles.
        let backTrans = pow(max(dot(-V, L), 0.0), 2.4) * (1.0 - 0.5 * nl);
        let trans = wingMask * backTrans * 0.72;
        col += (albedo * (nl / PI) * cavityAO + vec3f(spec) * cavityAO + wingCol * trans) * lc;
    }
    return col;
}

fn gaussLobe(x: f32, b: f32) -> f32 {
    return exp(-0.5 * x * x / (b * b)) / (b * 2.5066283);
}

fn shadeFilamentLobe(T: vec3f, V: vec3f, L: vec3f, lCol: vec3f, sh: f32) -> vec3f {
    let sI = clamp(dot(L, T), -1.0, 1.0);
    let sR = clamp(dot(V, T), -1.0, 1.0);
    let th = 0.5 * (asin(sI) + asin(sR));
    let td = 0.5 * (asin(sI) - asin(sR));

    let Lp = L - T * sI;
    let Vp = V - T * sR;
    let cphi = clamp(dot(Lp, Vp) * inverseSqrt(max(dot(Lp, Lp) * dot(Vp, Vp), 1e-8)), -1.0, 1.0);
    let chalf = sqrt(max(0.5 + 0.5 * cphi, 0.0));
    let shalf = sqrt(max(0.5 - 0.5 * cphi, 0.0));
    let cd = max(cos(td), 0.28);
    let cI = sqrt(max(1.0 - sI * sI, 0.0));
    let norm = cI / (cd * cd);

    let F = 0.045 + 0.955 * pow(saturate(1.0 - cd * chalf), 5.0);
    let beta = 0.15;
    let tint = vec3f(0.98, 0.94, 0.87);
    let transTint = vec3f(1.00, 0.92, 0.78);

    let R = vec3f(F * 0.22 * chalf * gaussLobe(th, beta)) * norm;
    // Hollow-cellulose forward-scattering (TT) concentrates luminous ivory-gold energy when backlit.
    let forwardView = pow(max(dot(-V, L) * 0.5 + 0.5, 0.0), 1.8);
    let nTT = exp(-4.8 * chalf * chalf) * 0.45 + pow(shalf, 5.0) * 0.85 + pow(shalf, 12.0) * 1.65;
    let TT = (1.0 - F) * (1.0 - F) * transTint * (0.52 + 0.58 * forwardView) * nTT * gaussLobe(th, 0.80 * beta + 0.035) * norm;
    let TRT = (1.0 - F) * (1.0 - F) * tint * tint * 0.10 * (0.4 + 0.6 * chalf) * gaussLobe(th, 1.8 * beta) * norm;
    let diff = tint * 0.095 * cI * (0.48 + 0.52 * sh);

    return ((R + TRT) * sh + TT * mix(0.24, 1.0, sh) + diff) * lCol;
}

fn shadeFilament(p: vec3f, T: vec3f, V: vec3f, sParam: f32, keyDir: vec3f, rimDir: vec3f) -> vec3f {
    let crownAO = mix(0.28, 1.0, smoothstep(0.0, 0.24, sParam));
    let shKey = seedShadow(p, keyDir) * crownAO;
    let shRim = seedShadow(p, rimDir) * mix(0.45, 1.0, smoothstep(0.0, 0.16, sParam));
    let fillDir = normalize(vec3f(-0.72, 0.30, 0.52));
    return shadeFilamentLobe(T, V, keyDir, vec3f(1.00, 0.94, 0.84) * 3.05, shKey)
         + shadeFilamentLobe(T, V, fillDir, vec3f(0.45, 0.58, 0.82) * 0.36, crownAO)
         + shadeFilamentLobe(T, V, rimDir, vec3f(0.96, 0.96, 1.00) * 1.35, shRim);
}

fn backgroundColor(uv: vec2f) -> vec3f {
    let bg = mix(vec3f(0.011, 0.015, 0.024), vec3f(0.028, 0.036, 0.052), saturate(0.5 * uv.y + 0.5));
    return bg * clamp(1.0 - 0.22 * dot(uv, uv), 0.55, 1.0);
}

fn intersectSeed(ro: vec3f, rd: vec3f, cam: mat3x3f, tSeed: ptr<function, f32>, seedN: ptr<function, vec3f>, seedCol: ptr<function, vec3f>, keyDir: vec3f, rimDir: vec3f) -> bool {
    *tSeed = 1e5;
    *seedN = vec3f(0.0);
    *seedCol = vec3f(0.0);
    let sc = vec3f(0.0, -0.33, 0.0);
    let hit = iSphere(ro, rd, sc, 0.40);
    if (hit.y < NEAR_Z) { return false; }

    var t = max(NEAR_Z, hit.x);
    let tMax = hit.y;
    for (var i = 0; i < 56; i++) {
        let p = ro + rd * t;
        let d = seedSDFOnly(p);
        if (d < 0.0007) {
            let zView = dot(p - ro, cam[2]);
            if (zView > NEAR_Z) {
                *tSeed = t;
                var wm: f32;
                var cm: f32;
                var pm: f32;
                seedSDF(p, &wm, &cm, &pm);
                *seedN = seedNormal(p);
                *seedCol = shadeSeed(p, (*seedN), -rd, wm, cm, pm, keyDir, rimDir);
                return true;
            }
            return false;
        }
        t += max(d * 0.90, 0.0008);
        if (t > tMax) { break; }
    }
    return false;
}

fn raySegClosest(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f) -> vec3f {
    let ab = b - a;
    let ao = ro - a;
    let ab2 = dot(ab, ab);
    let rdab = dot(rd, ab);
    let rdao = dot(rd, ao);
    let abao = dot(ab, ao);
    let denom = max(ab2 - rdab * rdab, 1e-8);
    var u = saturate((abao - rdab * rdao) / denom);
    let t = max(u * rdab - rdao, 0.0);
    u = saturate((abao + t * rdab) / max(ab2, 1e-8));
    return vec3f(length((ro + rd * t) - (a + ab * u)), t, u);
}

// Real-time depth-sorted anisotropic 3D Gaussian splat renderer.
fn renderSplats(fragCoord: vec2f, uv: vec2f, ro: vec3f, rd: vec3f, cam: mat3x3f, focal: f32,
                keyDir: vec3f, rimDir: vec3f, time: f32,
                outAlpha: ptr<function, f32>, outHitSeed: ptr<function, bool>, outBestTan: ptr<function, vec3f>, outBestId: ptr<function, f32>,
                outHitCount: ptr<function, i32>, outMinNearFade: ptr<function, f32>, outEllipseContour: ptr<function, f32>
) -> vec3f {
    var tSeed: f32; var seedN: vec3f; var seedCol: vec3f;
    *outHitSeed = intersectSeed(ro, rd, cam, &tSeed, &seedN, &seedCol, keyDir, rimDir);
    let zSeedView = select(1e5, dot(ro + rd * tSeed - ro, cam[2]), (*outHitSeed));

    let minVarPx = MIN_FOOTPRINT * MIN_FOOTPRINT;
    let maxRadiusPx = 2.0 * frame.resolution.y;
    let fragPx = fragCoord - 0.5 * frame.resolution;
    let pxScale = (2.0 / focal) / max(frame.resolution.y, 1.0);

    var hitZ: array<f32, MAX_SPLAT_HITS>;
    var hitRGBA: array<vec4f, MAX_SPLAT_HITS>;
    var hitCount = 0;

    *outBestTan = select(vec3f(0.0), seedN, (*outHitSeed));
    *outBestId = select(0.0, 0.12, (*outHitSeed));
    var bestDepth = zSeedView;
    *outMinNearFade = 1.0;
    *outEllipseContour = 0.0;

    // Conservative tuft sphere check around seed head.
    let tuftCenter = vec3f(0.0, 0.34, 0.0);
    let ocT = tuftCenter - ro;
    let projT = dot(ocT, rd);
    let d2T = dot(ocT, ocT) - max(projT, 0.0) * max(projT, 0.0);
    if (d2T <= 1.30 * 1.30) {
        let V = -rd;
        let invSplats = 1.0 / f32(SPLATS_PER_FILAMENT);
        for (var i = 0; i < NUM_FILAMENTS; i++) {
            var p0: vec3f;
            var p1: vec3f;
            var p2: vec3f; var rRoot: f32;
            evalFilamentControlPoints(i, time, &p0, &p1, &p2, &rRoot);

            // Two-half Bezier bounding sphere cull cuts projected splat work sharply.
            let pMid = 0.25 * (p0 + 2.0 * p1 + p2);
            let q1 = 0.5 * (p0 + p1);
            let q2 = 0.5 * (p1 + p2);
            let c1 = 0.25 * (p0 + 2.0 * q1 + pMid);
            let c2 = 0.25 * (pMid + 2.0 * q2 + p2);
            let r1 = max(length(p0 - c1), max(length(q1 - c1), length(pMid - c1))) + 0.04;
            let r2 = max(length(pMid - c2), max(length(q2 - c2), length(p2 - c2))) + 0.04;

            let padPx = 4.5 * max(MIN_FOOTPRINT, 1.0) * pxScale;
            let oc1 = c1 - ro;
            let z1 = dot(oc1, cam[2]);
            let proj1 = dot(oc1, rd);
            let rc1 = r1 + max(z1 - r1, NEAR_Z) * padPx;
            let hitH1 = (z1 + r1 > NEAR_Z) && (dot(oc1, oc1) - max(proj1, 0.0) * max(proj1, 0.0) <= rc1 * rc1);

            let oc2 = c2 - ro;
            let z2 = dot(oc2, cam[2]);
            let proj2 = dot(oc2, rd);
            let rc2 = r2 + max(z2 - r2, NEAR_Z) * padPx;
            let hitH2 = (z2 + r2 > NEAR_Z) && (dot(oc2, oc2) - max(proj2, 0.0) * max(proj2, 0.0) <= rc2 * rc2);

            if (!hitH1 && !hitH2) { continue; }

            let kStart = select(SPLATS_PER_FILAMENT / 2, 0, hitH1);
            let kEnd = select(SPLATS_PER_FILAMENT / 2, SPLATS_PER_FILAMENT, hitH2);

            var tPrev: vec3f; var rPrev: f32;
            var pPrev = evalFilamentPoint(p0, p1, p2, rRoot, f32(kStart) * invSplats, &tPrev, &rPrev);
            for (var k = 0; k < SPLATS_PER_FILAMENT; k++) {
                if (k < kStart || k >= kEnd) { continue; }
                let s1 = f32(k + 1) * invSplats;
                let sMid = (f32(k) + 0.5) * invSplats;
                var tCur: vec3f; var rCur: f32;
                let pCur = evalFilamentPoint(p0, p1, p2, rRoot, s1, &tCur, &rCur);
                var mu: vec3f; var tMid: vec3f; var rMid: f32; var segLen: f32;
                let cov3D = evalFilamentSplat(k, pPrev, pCur, tPrev, tCur, rPrev, rCur, &mu, &tMid, &rMid, &segLen);
                pPrev = pCur; tPrev = tCur; rPrev = rCur;

                let ocM = mu - ro;
                let zEst = dot(ocM, cam[2]);
                if (zEst <= NEAR_Z || ((*outHitSeed) && zEst > zSeedView + 0.02)) { continue; }
                let projM = dot(ocM, rd);
                let rWorld = 1.85 * segLen + 2.5 * rMid + zEst * padPx;
                if (dot(ocM, ocM) - max(projM, 0.0) * max(projM, 0.0) > rWorld * rWorld) { continue; }

                var centerPx: vec2f; var conic: vec3f; var radiusPx: f32; var viewDepth: f32; var opacityComp: f32;
                if (!splatProject2D(mu, cov3D, ro, cam, focal, frame.resolution,
                                    NEAR_Z, NEAR_FADE, minVarPx, maxRadiusPx,
                                    &centerPx, &conic, &radiusPx, &viewDepth, &opacityComp)) {
                    continue;
                }
                if ((*outHitSeed) && viewDepth > zSeedView) { continue; }

                let dPx = fragPx - centerPx;
                if (dot(dPx, dPx) > radiusPx * radiusPx) { continue; }

                let g = splatEval2D(dPx, conic);
                if (g <= 1e-4) { continue; }

                let alpha = clamp(0.86 * filamentTipFade(sMid) * opacityComp * g, 0.0, 0.99);
                let fCol = shadeFilament(mu, tMid, V, sMid, keyDir, rimDir);

                // Diagnostic ellipse ring & near-plane fade tracking.
                let q = conic.x * dPx.x * dPx.x + 2.0 * conic.y * dPx.x * dPx.y + conic.z * dPx.y * dPx.y;
                let ring = exp(-18.0 * abs(sqrt(max(q, 0.0)) - 2.0));
                *outEllipseContour = max((*outEllipseContour), ring * clamp(opacityComp * 1.4, 0.25, 1.0));
                *outMinNearFade = min((*outMinNearFade), smoothstep(NEAR_Z, NEAR_Z + NEAR_FADE, viewDepth));

                if (viewDepth < bestDepth && alpha > 0.12) {
                    bestDepth = viewDepth;
                    *outBestTan = tMid;
                    *outBestId = 0.25 + 0.75 * hash11(f32(i * 13 + k));
                }

                // Front-to-back insertion sort of hitting splats per pixel.
                var pos = hitCount;
                for (var j = 0; j < MAX_SPLAT_HITS; j++) {
                    if (j >= hitCount) { break; }
                    if (viewDepth < hitZ[j]) {
                        pos = j;
                        break;
                    }
                }
                if (hitCount < MAX_SPLAT_HITS) {
                    for (var j = MAX_SPLAT_HITS - 1; j > 0; j--) {
                        if (j <= hitCount && j > pos) {
                            hitZ[j] = hitZ[j - 1];
                            hitRGBA[j] = hitRGBA[j - 1];
                        }
                    }
                    hitZ[pos] = viewDepth;
                    hitRGBA[pos] = vec4f(fCol, alpha);
                    hitCount++;
                } else if (pos < MAX_SPLAT_HITS) {
                    for (var j = MAX_SPLAT_HITS - 1; j > 0; j--) {
                        if (j > pos) {
                            hitZ[j] = hitZ[j - 1];
                            hitRGBA[j] = hitRGBA[j - 1];
                        }
                    }
                    hitZ[pos] = viewDepth;
                    hitRGBA[pos] = vec4f(fCol, alpha);
                }
            }
        }
    }

    var accumCol = vec3f(0.0);
    var transmittance = 1.0;
    for (var k = 0; k < MAX_SPLAT_HITS; k++) {
        if (k >= hitCount) { break; }
        splatFrontToBackStep(&accumCol, &transmittance, hitRGBA[k].rgb, hitRGBA[k].a);
    }

    *outAlpha = 1.0 - transmittance;
    *outHitCount = hitCount;
    var underCol: vec3f;
    if ((*outHitSeed)) { underCol = seedCol; } else { underCol = backgroundColor(uv); }
    return accumCol + transmittance * underCol;
}

// Supersampled exact curve reference renderer on the exact same strand positions.
fn renderCurveReference(fragCoord: vec2f, roBase: vec3f, cam: mat3x3f, focal: f32,
                        keyDir: vec3f, rimDir: vec3f, time: f32, outMeanAlpha: ptr<function, f32>, outSeedMask: ptr<function, f32>
) -> vec3f {
    var sumLin = vec3f(0.0);
    var sumAlpha = 0.0;
    var sumSeed = 0.0;

    // Pre-cull filaments once for the pixel neighborhood before the supersampling loop.
    let centerUv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let centerRd = cameraRay(cam, centerUv, focal);
    let pxScale = (2.0 / focal) / max(frame.resolution.y, 1.0);
    var candFil: array<i32, NUM_FILAMENTS>;
    var candCount = 0;
    let tuftCenter = vec3f(0.0, 0.34, 0.0);
    let ocT = tuftCenter - roBase;
    let projT = dot(ocT, centerRd);
    let d2T = dot(ocT, ocT) - max(projT, 0.0) * max(projT, 0.0);
    if (d2T <= 1.32 * 1.32) {
        for (var i = 0; i < NUM_FILAMENTS; i++) {
            var p0: vec3f;
            var p1: vec3f;
            var p2: vec3f; var rRoot: f32;
            evalFilamentControlPoints(i, time, &p0, &p1, &p2, &rRoot);
            let cF = 0.25 * (p0 + 2.0 * p1 + p2);
            let rF = max(length(p0 - cF), max(length(p1 - cF), length(p2 - cF))) + 0.04;
            let zFront = max(dot(cF - roBase, cam[2]) - rF, NEAR_Z);
            let rCull = rF + 2.5 * zFront * pxScale;
            let ocF = cF - roBase;
            let projF = dot(ocF, centerRd);
            if (dot(ocF, ocF) - max(projF, 0.0) * max(projF, 0.0) <= rCull * rCull) {
                candFil[candCount] = i;
                candCount++;
            }
        }
    }
    let seedBound = iSphere(roBase, centerRd, vec3f(0.0, -0.33, 0.0), 0.43);
    if (candCount == 0 && seedBound.y < NEAR_Z) {
        *outMeanAlpha = 0.0;
        *outSeedMask = 0.0;
        return tonemapAgX(EXPOSURE * backgroundColor(centerUv));
    }

    for (var s = 0; s < REF_SAMPLES; s++) {
        let subCoord = fragCoord + aaOffset(s);
        let subUv = (2.0 * subCoord - frame.resolution) / frame.resolution.y;
        let rd = cameraRay(cam, subUv, focal);

        var tSeed: f32; var seedN: vec3f; var seedCol: vec3f;
        let hitSeed = intersectSeed(roBase, rd, cam, &tSeed, &seedN, &seedCol, keyDir, rimDir);
        if (hitSeed) { sumSeed += 1.0; }

        var hitT: array<f32, MAX_REF_HITS>;
        var hitCol: array<vec4f, MAX_REF_HITS>;
        var hitCount = 0;

        if (candCount > 0) {
            let V = -rd;
            for (var ci = 0; ci < NUM_FILAMENTS; ci++) {
                if (ci >= candCount) { break; }
                var i = candFil[ci];
                var p0: vec3f;
                var p1: vec3f;
                var p2: vec3f; var rRoot: f32;
                evalFilamentControlPoints(i, time, &p0, &p1, &p2, &rRoot);

                var tPrev: vec3f; var rPrev: f32;
                var pPrev = evalFilamentPoint(p0, p1, p2, rRoot, 0.0, &tPrev, &rPrev);
                var bestD = 1e5;
                var bestT = 1e5;
                var bestS = 0.0;
                var bestTan = tPrev;
                var bestR = rPrev;

                for (var k = 1; k <= SPLATS_PER_FILAMENT; k++) {
                    let s1 = f32(k) / f32(SPLATS_PER_FILAMENT);
                    var tCur: vec3f; var rCur: f32;
                    let pCur = evalFilamentPoint(p0, p1, p2, rRoot, s1, &tCur, &rCur);
                    let res = raySegClosest(roBase, rd, pPrev, pCur);
                    let rAt = mix(rPrev, rCur, res.z);
                    if (res.x <= rAt && res.x < bestD) {
                        bestD = res.x;
                        bestT = res.y;
                        bestS = mix(s1 - 1.0 / f32(SPLATS_PER_FILAMENT), s1, res.z);
                        bestTan = normalize(mix(tPrev, tCur, res.z));
                        bestR = rAt;
                    }
                    pPrev = pCur; tPrev = tCur; rPrev = rCur;
                }

                if (bestD <= bestR && bestT > NEAR_Z && (!hitSeed || bestT < tSeed)) {
                    let pHit = roBase + rd * bestT;
                    let zView = dot(pHit - roBase, cam[2]);
                    if (zView > NEAR_Z) {
                        let nearAlpha = smoothstep(NEAR_Z, NEAR_Z + NEAR_FADE, zView);
                        if (nearAlpha > 1e-4) {
                            let colF = shadeFilament(pHit, bestTan, V, bestS, keyDir, rimDir);
                            var pos = hitCount;
                            for (var j = 0; j < MAX_REF_HITS; j++) {
                                if (j >= hitCount) { break; }
                                if (zView < hitT[j]) { pos = j; break; }
                            }
                            if (hitCount < MAX_REF_HITS) {
                                for (var j = MAX_REF_HITS - 1; j > 0; j--) {
                                    if (j <= hitCount && j > pos) {
                                        hitT[j] = hitT[j - 1];
                                        hitCol[j] = hitCol[j - 1];
                                    }
                                }
                                hitT[pos] = zView;
                                hitCol[pos] = vec4f(colF, 0.90 * filamentTipFade(bestS) * nearAlpha);
                                hitCount++;
                            } else if (pos < MAX_REF_HITS) {
                                for (var j = MAX_REF_HITS - 1; j > 0; j--) {
                                    if (j > pos) {
                                        hitT[j] = hitT[j - 1];
                                        hitCol[j] = hitCol[j - 1];
                                    }
                                }
                                hitT[pos] = zView;
                                hitCol[pos] = vec4f(colF, 0.90 * filamentTipFade(bestS) * nearAlpha);
                            }
                        }
                    }
                }
            }
        }

        var acc = vec3f(0.0);
        var trans = 1.0;
        for (var j = 0; j < MAX_REF_HITS; j++) {
            if (j >= hitCount) { break; }
            splatFrontToBackStep(&acc, &trans, hitCol[j].rgb, hitCol[j].a);
        }
        sumAlpha += (1.0 - trans);
        var under: vec3f;
        if (hitSeed) { under = seedCol; } else { under = backgroundColor(subUv); }
        sumLin += tonemapAgX(EXPOSURE * (acc + trans * under));
    }

    *outMeanAlpha = sumAlpha / f32(REF_SAMPLES);
    *outSeedMask = sumSeed / f32(REF_SAMPLES);
    return sumLin / f32(REF_SAMPLES);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let time = frame.time;
    let tilt = CAMERA_TILT;
    let az = 0.20 * sin(time * 0.35);
    let ta = vec3f(0.0, 0.14, 0.0);
    let dirCam = vec3f(cos(tilt) * sin(az), sin(tilt), cos(tilt) * cos(az));
    let ro = ta + dirCam * CAMERA_DIST;
    let cam = cameraMatrix(ro, ta, 0.0);
    let focal = fovToFocal(FOV_DEG);
    let rd = cameraRay(cam, uv, focal);

    let keyDir = lightKeyDir();
    let rimDir = lightRimDir();

    var refAlpha: f32;
    var refSeed: f32;
    if (RENDER_MODE == 1) {

        let tonemapped = renderCurveReference(fragCoord, ro, cam, focal, keyDir, rimDir, time, &refAlpha, &refSeed);
            if (DEBUG_MODE == 5) {
                fragColor = vec4f(refAlpha, refSeed, max(refAlpha, refSeed), 1.0);
                return fragColor;
            }
        fragColor = vec4f(linearToSrgb(tonemapped) + ditherTPDF(fragCoord, frame.index), 1.0);
        return fragColor;
    }

    var splatAlpha: f32; var hitSeed: bool; var bestTan: vec3f; var bestId: f32; var hitCount: i32; var minNearFade: f32; var ellipseContour: f32;
    let colLin = renderSplats(fragCoord, uv, ro, rd, cam, focal, keyDir, rimDir, time,
                               &splatAlpha, &hitSeed, &bestTan, &bestId, &hitCount, &minNearFade, &ellipseContour);

    if (DEBUG_MODE == 1) {
        var elCol = mix(backgroundColor(uv) * 2.5, vec3f(0.25, 0.85, 0.95), ellipseContour);
        elCol = mix(elCol, vec3f(0.95, 0.72, 0.45), splatAlpha * 0.45);
        fragColor = vec4f(linearToSrgb(tonemapAgX(EXPOSURE * elCol)), 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 2) {
        var nVis: vec3f;
        if (splatAlpha > 0.02 || hitSeed) { nVis = debugNormal(bestTan); } else { nVis = vec3f(0.03); }
        fragColor = vec4f(nVis, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 3) {
        var idVis: vec3f;
        if (bestId > 0.0) { idVis = debugIdColor(bestId * 24.0); } else { idVis = vec3f(0.03); }
        fragColor = vec4f(idVis, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 4) {
        var heat = debugHeat(f32(hitCount) / f32(MAX_SPLAT_HITS));
        heat = mix(vec3f(0.15, 0.75, 1.0), heat, minNearFade);
        if (hitCount == 0) { heat = select(vec3f(0.028, 0.034, 0.048), vec3f(0.14, 0.10, 0.07), hitSeed); }
        fragColor = vec4f(heat, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 5) {
        let seedMask = select(0.0, 1.0, hitSeed);
        fragColor = vec4f(splatAlpha, seedMask, max(splatAlpha, seedMask), 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 6) {
        if (uv.x > 0.004) {
            var refAlpha: f32;
            var refSeed: f32;
            let refTm = renderCurveReference(fragCoord, ro, cam, focal, keyDir, rimDir, time, &refAlpha, &refSeed);
            fragColor = vec4f(linearToSrgb(refTm) + ditherTPDF(fragCoord, frame.index), 1.0);
            return fragColor;
        } else if (abs(uv.x) <= 0.004) {
            fragColor = vec4f(0.85, 0.88, 0.92, 1.0);
            return fragColor;
        }
    }

    fragColor = vec4f(linearToSrgb(tonemapAgX(EXPOSURE * colLin)) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
