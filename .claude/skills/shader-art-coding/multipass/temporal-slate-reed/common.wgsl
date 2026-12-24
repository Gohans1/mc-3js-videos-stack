// Shared scene, wind deformation, slate bank, water reflection, and camera uniforms for temporal-slate-reed.
// @knob WIND_STRENGTH 0 2 0.05 Wind strength
// @knob RIPPLE_AMP 0 1.5 0.02 Water ripples
const FEAT_SKY: f32 = 0.0;
const FEAT_SLATE: f32 = 1.0;
const FEAT_WATER: f32 = 2.0;
const FEAT_REED: f32 = 3.0;

const WIND_STRENGTH: f32 = 0.85;
const RIPPLE_AMP: f32 = 0.22;
const HISTORY_BLEND: f32 = 0.1;

struct TemporalCam {
    ro: vec3f,
    mat: mat3x3f,
    focal: f32,
    prevRo: vec3f,
    prevMat: mat3x3f,
    prevFocal: f32,
    cut: f32,
    animTime: f32,
    prevAnimTime: f32,
    frameSeed: i32,
}

fn getTemporalCam() -> TemporalCam {
    var tc: TemporalCam;
    let dt = 1.0 / 60.0;
    let t0 = frame.time;
    let tp = max(frame.time - dt, 0.0);
    let ta = vec3f(0.0, 0.24, -0.4);
    tc.ro = vec3f(0.75 * sin(t0 * 0.9), 0.72, 3.4);
    tc.prevRo = vec3f(0.75 * sin(tp * 0.9), 0.72, 3.4);
    tc.mat = cameraMatrix(tc.ro, ta, 0.0);
    tc.prevMat = cameraMatrix(tc.prevRo, ta, 0.0);
    tc.focal = fovToFocal(44.0);
    tc.prevFocal = tc.focal;
    tc.cut = select(0.0, 1.0, frame.index == 0);
    tc.animTime = t0;
    tc.prevAnimTime = tp;
    tc.frameSeed = frame.index;
    return tc;
}

// Shared deterministic per-frame subpixel TAA jitter so buffer-a and buffer-b trace identical primary rays.
fn temporalFrameJitter(frameIdx: i32) -> vec2f {
    return aaOffset(max(frameIdx, 0) % 8) * 0.25;
}

// ---- Slate bank heightfield (world y) ----
fn slateHeight(xz: vec2f) -> f32 {
    // Bank rises on left and behind the water channel with angular cleaved slate strata.
    let shoreCurve = -0.78 + 0.28 * sin(xz.y * 0.58 - 0.35) + 0.10 * cos(xz.y * 1.35);
    let channel = smoothstep(shoreCurve - 0.55, shoreCurve + 0.75, xz.x);
    let farShore = 1.0 - smoothstep(-2.4, -0.55, xz.y - 0.20 * cos(xz.x * 0.85));
    let leftRise = 1.0 - smoothstep(-1.7, -0.30, xz.x);
    let baseSlope = mix(0.68, -0.24, channel) + 0.94 * farShore + 0.56 * leftRise;

    // Cleaved slate strata: tilted planar slabs with beveled terrace steps (smoothly differentiable)
    let slabUv = mat2x2f(0.92, -0.39, 0.39, 0.92) * xz;
    let tilt = 0.08 * slabUv.x + 0.45 * fbm2d(slabUv * 0.85 + vec2f(2.3, -1.4), 3);
    let tier = tilt * 4.2;
    let tierIdx = floor(tier);
    let tierFrac = tier - tierIdx;
    // Smooth-beveled terrace step (avoids infinite slope while keeping crisp slate slab edges)
    let bevel = smoothstep(0.06, 0.32, tierFrac);
    let cleaved = (tierIdx + bevel) / 4.2;
    let grain = fbm2d(slabUv * vec2f(2.6, 8.5) + vec2f(0.0, tierIdx * 1.7), 3) - 0.5;
    var h = baseSlope + 0.22 * cleaved + 0.025 * grain - 0.14;
    // Foreground left shoulder rises smoothly into the bank without leaving a rear trough
    h += 0.14 * smoothstep(1.2, 2.7, xz.y) * leftRise;
    return h;
}

fn slateNormal(xz: vec2f, dist: f32) -> vec3f {
    let e = max(0.008, 0.0022 * dist);
    let hx = slateHeight(xz + vec2f(e, 0.0)) - slateHeight(xz - vec2f(e, 0.0));
    let hz = slateHeight(xz + vec2f(0.0, e)) - slateHeight(xz - vec2f(0.0, e));
    return normalize(vec3f(-hx, 2.0 * e, -hz));
}

// ---- Water ripples ----
fn waterNormal(xz: vec2f, animT: f32, curvature: ptr<function, f32>) -> vec3f {
    let a = RIPPLE_AMP * 0.011;
    let p1 = dot(xz, vec2f(3.1, 2.2)) - animT * 1.6;
    let p2 = dot(xz, vec2f(-2.3, 4.1)) + animT * 1.3;
    let p3 = dot(xz, vec2f(5.2, -2.8)) - animT * 1.9;
    let dx = a * (3.1 * cos(p1) - 2.3 * cos(p2) * 0.65 + 5.2 * cos(p3) * 0.30);
    let dz = a * (2.2 * cos(p1) + 4.1 * cos(p2) * 0.65 - 2.8 * cos(p3) * 0.30);
    *curvature = RIPPLE_AMP * 0.032;
    return normalize(vec3f(-dx, 1.0, -dz));
}

// ---- Wind-animated reeds (8 clustered stalks with natural arch and tapered plumes) ----
fn reedSpecs(id: i32, root: ptr<function, vec3f>, height: ptr<function, f32>, baseRad: ptr<function, f32>, phase: ptr<function, f32>) {
    let h = hash32(vec2f(f32(id) + 17.0, 41.0));
    // Two organic clumps crossing the reflected sky patch
    let cluster = select(mix(0.06, 0.54, f32(id - 4) / 3.0), mix(-0.46, -0.08, f32(id) / 3.0), id < 4);
    let x = cluster + (h.x - 0.5) * 0.07;
    let z = mix(0.48, 1.38, h.y);
    *root = vec3f(x, -0.06, z);
    *height = mix(0.86, 1.38, h.z);
    *baseRad = mix(0.0095, 0.0135, h.x);
    *phase = 6.28318 * h.y;
}

fn reedDeformedPoint(id: i32, s: f32, animT: f32) -> vec3f {
    var root: vec3f;
    var height: f32;
    var baseRad: f32;
    var phase: f32;
    reedSpecs(id, &root, &height, &baseRad, &phase);
    let gust = 0.58 + 0.42 * sin(animT * 0.95 + root.x * 1.5);
    let bendX = currentBend(s, 0.21 * WIND_STRENGTH * gust, animT * 2.0 + phase);
    let bendZ = currentBend(s, 0.07 * WIND_STRENGTH * gust, animT * 1.55 + phase + 1.1);
    // Graceful natural arch across the reflected sky patch
    let archSign = select(1.0, -1.0, id == 1 || id == 5);
    let leanX = (0.12 * archSign * (0.4 + 0.6 * sin(phase)) + 0.03) * s * s;
    let leanZ = -0.06 * cos(phase) * s * s;
    let arcY = height * s - 0.16 * (bendX * bendX + bendZ * bendZ + leanX * leanX * 0.5);
    return root + vec3f(bendX + leanX, arcY, bendZ + leanZ);
}

// Exact ray-capsule intersection returning (hitT, segParam s in [0,1]). Returns (-1, 0) on miss.
fn intersectCapsule(ro: vec3f, rd: vec3f, pa: vec3f, pb: vec3f, r: f32) -> vec2f {
    let ba = pb - pa;
    let oa = ro - pa;
    let baba = dot(ba, ba);
    let bard = dot(ba, rd);
    let baoa = dot(ba, oa);
    let rdoa = dot(rd, oa);
    let oaoa = dot(oa, oa);
    let a = baba - bard * bard;
    var b = baba * rdoa - baoa * bard;
    var c = baba * oaoa - baoa * baoa - r * r * baba;
    var h = b * b - a * c;
    if (h >= 0.0) {
        let t = (-b - sqrt(h)) / max(a, 1e-8);
        let y = baoa + t * bard;
        if (y > 0.0 && y < baba && t > 0.0) {
            return vec2f(t, y / baba);
        }
        let oc = select(ro - pb, oa, y <= 0.0);
        b = dot(rd, oc);
        c = dot(oc, oc) - r * r;
        h = b * b - c;
        if (h > 0.0) {
            let tc = -b - sqrt(h);
            if (tc > 0.0) { return vec2f(tc, select(1.0, 0.0, y <= 0.0)); }
        }
    }
    return vec2f(-1.0, 0.0);
}

struct HitInfo {
    t: f32,
    feature: f32,
    pos: vec3f,
    normal: vec3f,
    reedId: i32,
    reedS: f32,
    reedLocalOffset: vec3f,
}

fn traceReeds(ro: vec3f, rd: vec3f, animT: f32, maxT: f32) -> HitInfo {
    var best: HitInfo;
    best.t = maxT;
    best.feature = FEAT_SKY;
    best.reedId = -1;
    best.reedS = 0.0;
    best.reedLocalOffset = vec3f(0.0);

    // Quick slab reject around reed clump
    let boxHit = iBox(ro - vec3f(0.0, 0.65, 0.95), rd, vec3f(1.15, 0.95, 0.95));
    if (boxHit.y < 0.0 || boxHit.x > maxT) { return best; }

    for (var id = 0; id < 8; id++) {
        var root: vec3f;
        var height: f32;
        var baseRad: f32;
        var phase: f32;
        reedSpecs(id, &root, &height, &baseRad, &phase);
        var p0 = reedDeformedPoint(id, 0.0, animT);
        for (var k = 0; k < 4; k++) {
            let s0 = f32(k) * 0.25;
            let s1 = f32(k + 1) * 0.25;
            let p1 = reedDeformedPoint(id, s1, animT);
            let sMid = 0.5 * (s0 + s1);
            var rad = mix(baseRad, baseRad * 0.24, sMid);
            // Smooth feathered reed plume on upper stalks of #2 and #5
            if ((id == 2 || id == 5) && sMid > 0.58) {
                let uPlume = saturate((sMid - 0.58) / 0.36);
                let env = pow(sin(uPlume * PI), 0.72);
                rad = mix(rad, baseRad * 1.42, env);
            }
            let hit = intersectCapsule(ro, rd, p0, p1, rad);
            if (hit.x > 0.0 && hit.x < best.t) {
                best.t = hit.x;
                best.feature = FEAT_REED;
                best.pos = ro + rd * hit.x;
                let sTot = mix(s0, s1, hit.y);
                let axis = p1 - p0;
                let u = saturate(dot(best.pos - p0, axis) / max(dot(axis, axis), 1e-8));
                let center = mix(p0, p1, u);
                best.normal = normalize(best.pos - center);
                best.reedId = id;
                best.reedS = sTot;
                best.reedLocalOffset = best.pos - center;
            }
            p0 = p1;
        }
    }
    return best;
}

fn traceSlate(ro: vec3f, rd: vec3f, maxT: f32) -> f32 {
    var t = 0.02;
    var tPrev = t;
    for (var i = 0; i < 220; i++) {
        let p = ro + rd * t;
        let h = p.y - slateHeight(p.xz);
        if (h < 0.0012 * t) {
            var lo = tPrev;
            var hi = t;
            for (var j = 0; j < 6; j++) {
                let mid = 0.5 * (lo + hi);
                let pm = ro + rd * mid;
                if (pm.y - slateHeight(pm.xz) < 0.0) { hi = mid; } else { lo = mid; }
            }
            return 0.5 * (lo + hi);
        }
        tPrev = t;
        t += max(0.0005 * t, h * 0.45);
        if (t > maxT) { break; }
    }
    return -1.0;
}

fn traceScene(ro: vec3f, rd: vec3f, animT: f32, includeWater: bool) -> HitInfo {
    var hit: HitInfo;
    hit.t = 120.0;
    hit.feature = FEAT_SKY;
    hit.pos = ro + rd * 120.0;
    hit.normal = -rd;
    hit.reedId = -1;
    hit.reedS = 0.0;
    hit.reedLocalOffset = vec3f(0.0);

    let tSlate = traceSlate(ro, rd, 80.0);
    if (tSlate > 0.0 && tSlate < hit.t) {
        hit.t = tSlate;
        hit.feature = FEAT_SLATE;
        hit.pos = ro + rd * tSlate;
        hit.normal = slateNormal(hit.pos.xz, tSlate);
    }

    if (includeWater) {
        let tWater = iPlane(ro, rd, vec3f(0.0, 1.0, 0.0), 0.0);
        if (tWater > 0.0 && tWater < hit.t) {
            let wp = ro + rd * tWater;
            if (slateHeight(wp.xz) < 0.0) {
                hit.t = tWater;
                hit.feature = FEAT_WATER;
                hit.pos = wp;
                var curv: f32;
                hit.normal = waterNormal(wp.xz, animT, &curv);
            }
        }
    }

    let reed = traceReeds(ro, rd, animT, hit.t);
    if (reed.feature == FEAT_REED && reed.t < hit.t) {
        hit = reed;
    }
    return hit;
}

// ---- Lighting & Sky (linear HDR) ----
fn skyRadiance(rd: vec3f) -> vec3f {
    let sunDir = normalize(vec3f(0.14, 0.23, -0.96));
    let up = saturate(rd.y);
    let zenith = vec3f(0.055, 0.11, 0.23);
    let horizon = vec3f(0.24, 0.32, 0.44);
    let sky = mix(horizon, zenith, pow(up, 0.58));
    // Bright clearing sky patch reflected directly in the water channel
    let patchDot = max(dot(rd, sunDir), 0.0);
    let cloudNoise = 0.60 + 0.40 * fbm2d(rd.xz / max(rd.y + 0.28, 0.15) * 1.4, 3);
    let brightPatch = vec3f(1.85, 1.42, 0.96) * pow(patchDot, 7.5) * cloudNoise;
    let sunCore = vec3f(3.2, 2.3, 1.35) * pow(patchDot, 64.0);
    return sky + brightPatch + sunCore;
}

fn shadeSolid(hit: HitInfo, V: vec3f, animT: f32) -> vec3f {
    let sunDir = normalize(vec3f(0.14, 0.23, -0.96));
    if (hit.feature == FEAT_SLATE) {
        let slabUv = mat2x2f(0.92, -0.39, 0.39, 0.92) * hit.pos.xz;
        let strata = fbm2d(slabUv * vec2f(1.8, 5.4) + vec2f(0.0, hit.pos.y * 10.0), 4);
        let micro = fbm2d(slabUv * vec2f(8.0, 22.0), 3);
        let wet = 1.0 - smoothstep(0.0, 0.16, max(hit.pos.y, 0.0));
        let drySlate = mix(vec3f(0.022, 0.026, 0.034), vec3f(0.045, 0.052, 0.064), strata);
        let wetSlate = drySlate * 0.42;
        let base = mix(drySlate, wetSlate, wet);
        let detailFade = 1.0 / (1.0 + 0.08 * hit.t);
        let n = normalize(hit.normal + vec3f(micro - 0.5, 0.0, strata - 0.5) * mix(0.11, 0.035, wet) * detailFade);
        let ndl = max(dot(n, sunDir), 0.0);
        let ndv = max(dot(n, V), 0.08);
        let H = normalize(sunDir + V);
        let rough = mix(0.64, 0.10, wet);
        let spec = pow(max(dot(n, H), 0.0), mix(16.0, 120.0, wet)) * mix(0.05, 0.70, wet);
        let fres = mix(0.02, 0.20, wet) + mix(0.06, 0.52, wet) * pow(1.0 - ndv, 5.0);
        let envRefl = skyRadiance(reflect(-V, n)) * mix(0.04, 0.50, wet) * fres * smoothstep(0.05, 0.28, ndv);
        let ambient = base * mix(vec3f(0.10, 0.15, 0.24), vec3f(0.22, 0.24, 0.28), 0.5 + 0.5 * n.y);
        return ambient + base * vec3f(1.35, 1.10, 0.85) * ndl + vec3f(1.45, 1.18, 0.90) * spec * (1.0 - rough * 0.45) + envRefl;
    }
    if (hit.feature == FEAT_REED) {
        let plume = (hit.reedId == 2 || hit.reedId == 5) && hit.reedS > 0.56 && hit.reedS < 0.94;
        let stemCol = mix(vec3f(0.042, 0.100, 0.036), vec3f(0.19, 0.165, 0.068), smoothstep(0.10, 0.90, hit.reedS));
        let plumeCol = mix(vec3f(0.11, 0.062, 0.032), vec3f(0.18, 0.125, 0.065), smoothstep(0.56, 0.94, hit.reedS));
        let albedo = select(stemCol, plumeCol, plume);
        let ndl = max(dot(hit.normal, sunDir), 0.0);
        let rim = pow(1.0 - max(dot(hit.normal, V), 0.0), 2.5);
        let back = pow(max(dot(-V, sunDir), 0.0), 2.8);
        let amb = albedo * vec3f(0.16, 0.22, 0.28);
        let diff = albedo * vec3f(1.35, 1.12, 0.82) * (0.24 + 0.76 * ndl);
        let trans = albedo * vec3f(1.90, 1.42, 0.62) * (back * 0.82 + rim * 0.28 * select(0.7, 1.2, plume));
        return amb + diff + trans;
    }
    return skyRadiance(-V);
}

fn evalSceneBeauty(fragCoord: vec2f, tc: TemporalCam, useJitter: bool, primaryHit: ptr<function, HitInfo>, reflHit: ptr<function, HitInfo>, waterCurv: ptr<function, f32>) -> vec4f {
    var jitter: vec2f;
    if (useJitter) { jitter = temporalFrameJitter(frame.index); } else { jitter = vec2f(0.0); }
    let uv = (2.0 * (fragCoord + jitter) - frame.resolution) / frame.resolution.y;
    let rd = cameraRay(tc.mat, uv, tc.focal);
    *primaryHit = traceScene(tc.ro, rd, tc.animTime, true);
    *waterCurv = 0.0;
    (*reflHit).t = -1.0;
    (*reflHit).feature = FEAT_SKY;
    (*reflHit).reedId = -1;
    (*reflHit).reedS = 0.0;
    (*reflHit).reedLocalOffset = vec3f(0.0);

    var col: vec3f;
    if ((*primaryHit).feature == FEAT_SKY) {
        col = skyRadiance(rd);
    } else if ((*primaryHit).feature == FEAT_WATER) {
        let n = waterNormal((*primaryHit).pos.xz, tc.animTime, waterCurv);
        (*primaryHit).normal = n;
        var R = reflect(rd, n);
        R.y = max(R.y, 0.015);
        R = normalize(R);
        *reflHit = traceScene((*primaryHit).pos + vec3f(0.0, 0.004, 0.0), R, tc.animTime, false);
        var reflCol: vec3f;
        if ((*reflHit).feature == FEAT_SKY) { reflCol = skyRadiance(R); } else { reflCol = shadeSolid((*reflHit), -R, tc.animTime); }
        let fres = fresnelDielectric(max(dot(n, -rd), 0.02), 1.0, 1.333);
        let bedCol = vec3f(0.018, 0.024, 0.030);
        col = mix(bedCol, reflCol, saturate(fres * 1.15 + 0.08));
    } else {
        col = shadeSolid((*primaryHit), -rd, tc.animTime);
    }
    let depth = select(dot((*primaryHit).pos - tc.ro, tc.mat[2]), -1.0, (*primaryHit).feature == FEAT_SKY);
    return vec4f(col, depth);
}
