// Wind-swept meadow with near bent grass blades, far ground cover, and an analytic recovering contact trail.
// Demonstrates rest-pose wind + contact deformation across a smooth geometry-to-cover LOD transition.
// @render time=2.2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=5
// @knob WIND_STRENGTH 0 1.8 0.05 Wind strength
// @knob LOD_BOUNDARY 3 18 0.25 LOD boundary (m)
// @knob SUN_AZIMUTH -3.14 3.14 0.05 Sun azimuth

const DEBUG_MODE: i32 = 0;   // 0 final | 3 LOD & contact mask | 5 contact displacement & weight

// ---- art controls ----
const WIND_STRENGTH: f32 = 0.70;
const LOD_BOUNDARY: f32 = 9.5;
const SUN_AZIMUTH: f32 = 0.78;
const PROBE_RADIUS: f32 = 0.42;

const MEADOW_CELL: f32 = 0.44;
const MEADOW_BLADE_H: f32 = 0.48;
const MEADOW_MAX_Y: f32 = 0.40;
const CONTACT_RAD: f32 = 0.96;

fn meadowHeight(xz: vec2f) -> f32 {
    return 0.24 * sin(0.17 * xz.x + 0.30) * cos(0.15 * xz.y - 0.20)
         + 0.16 * (valueNoise2d(xz * 0.14) - 0.5);
}

fn meadowNormal(xz: vec2f) -> vec3f {
    let e = 0.06;
    let hx = meadowHeight(xz + vec2f(e, 0.0)) - meadowHeight(xz - vec2f(e, 0.0));
    let hz = meadowHeight(xz + vec2f(0.0, e)) - meadowHeight(xz - vec2f(0.0, e));
    return normalize(vec3f(-hx, 2.0 * e, -hz));
}

fn meadowProbePos(t: f32) -> vec2f {
    let a = TAU * t / 7.0;
    return vec2f(3.2 * sin(a), 9.5 - 5.5 * cos(a));
}

fn meadowPushOutOfProbe(pt: vec3f, probeCenter: vec3f, collarR: f32, fallbackDir: vec2f) -> vec3f {
    let d = pt - probeCenter;
    let dist = length(d);
    if (dist >= collarR) { return pt; }
    let hLen = length(d.xz);
    let dirXZ = select(fallbackDir, d.xz / hLen, hLen > 1e-4);
    let outDir = normalize(vec3f(dirXZ.x, min(d.y / max(collarR, 1e-4), -0.08), dirXZ.y));
    return probeCenter + outDir * collarR;
}

// Analytic critically-damped recovery envelope sampled along recent probe path history.
fn meadowContactField(worldXZ: vec2f, t: f32) -> vec3f {
    var disp = vec2f(0.0);
    var weight = 0.0;
    for (var i = 0; i < 8; i++) {
        let age = f32(i) * 0.22;
        let ts = max(t - age, 0.0);
        let p = meadowProbePos(ts);
        let pPrev = meadowProbePos(max(ts - 0.05, 0.0));
        let move_ = p - pPrev;
        let moveDir = select(vec2f(0.0), normalize(move_), length(move_) > 1e-4);
        let delta = worldXZ - p;
        let dist = length(delta);
        let m = 1.0 - smoothstep(0.18 * CONTACT_RAD, CONTACT_RAD, dist);
        if (m > 0.0) {
            let rec = (1.0 + 2.5 * age) * exp(-2.5 * age);
            let wRec = exp(-0.85 * age);
            let radial = select(vec2f(0.0), delta / dist, dist > 1e-4);
            let lateral = select(radial, radial - moveDir * dot(radial, moveDir), dot(radial, moveDir) < 0.0);
            var dir = lateral + 1.45 * moveDir;
            let dl = length(dir);
            dir = select(vec2f(0.0), dir / dl, dl > 1e-4);
            disp += dir * (0.62 * (0.60 + 0.40 * m) * m * rec);
            weight = max(weight, m * wRec);
        }
    }
    let dLen = length(disp);
    if (dLen > 0.62 && dLen > 1e-5) { disp *= 0.62 / dLen; }
    return vec3f(disp, saturate(weight));
}

fn meadowWind(worldXZ: vec2f, t: f32) -> vec2f {
    let dir = normalize(vec2f(0.86, 0.51));
    let g = foliageWindGust(t + dot(worldXZ, -dir) * 0.18, 4.8, clamp(WIND_STRENGTH, 0.0, 1.8) * 0.55, 0.0);
    let swirl = gradientNoise2d(worldXZ * 0.22 - dir * t * 0.45);
    let perp = vec2f(-dir.y, dir.x);
    return (dir * g.x + perp * (0.14 * swirl * WIND_STRENGTH)) * 0.36;
}

fn intersectMeadowQuad(ro: vec3f, rd: vec3f, A: vec3f, B: vec3f, side: vec3f, wA: f32, wB: f32, vMin: f32, vMax: f32) -> vec3f {
    let ab = B - A;
    let n = cross(ab, side);
    let denom = dot(rd, n);
    if (abs(denom) < 1e-6) { return vec3f(-1.0); }
    let t = dot(A - ro, n) / denom;
    if (t <= 0.01) { return vec3f(-1.0); }
    let rel = (ro + rd * t) - A;
    let v = dot(rel, ab) / max(dot(ab, ab), 1e-7);
    if (v < vMin || v > vMax) { return vec3f(-1.0); }
    let vc = saturate(v);
    let hw = mix(wA, wB, vc);
    let u = dot(rel, side);
    if (abs(u) > hw) { return vec3f(-1.0); }
    return vec3f(t, u / max(hw, 1e-5), vc);
}

fn traceMeadowBlades(ro: vec3f, rd: vec3f, tStart: f32, tEnd: f32, t: f32,
                     lodStart: f32, lodEnd: f32, probeCenter: vec3f,
                     hitInfo: ptr<function, vec4f>, hitNormal: ptr<function, vec3f>, bladeDisp: ptr<function, vec2f>) -> bool {
    *hitInfo = vec4f(1e9, 0.0, 0.0, 0.0);
    *hitNormal = vec3f(0.0, 1.0, 0.0);
    *bladeDisp = vec2f(0.0);
    if (tEnd <= tStart) { return false; }

    let pStart = ro.xz + rd.xz * tStart;
    let invDir = vec2f(select(1e6, 1.0 / rd.x, abs(rd.x) > 1e-6),
                       select(1e6, 1.0 / rd.z, abs(rd.z) > 1e-6));
    let stepDir = vec2i(select(-1, 1, rd.x >= 0.0), select(-1, 1, rd.z >= 0.0));
    var cell = vec2i(floor(pStart / MEADOW_CELL));
    let nextBoundary = (vec2f(cell) + vec2f(select(0.0, 1.0, stepDir.x > 0), select(0.0, 1.0, stepDir.y > 0))) * MEADOW_CELL;
    var tMax = tStart + (nextBoundary - pStart) * invDir;
    let tDelta = abs(invDir) * MEADOW_CELL;

    var bestT = tEnd;
    var hit = false;
    var tCurr = tStart;
    let collarR = PROBE_RADIUS + 0.10;
    let xzLen2 = max(dot(rd.xz, rd.xz), 1e-6);
    let yCellSpan = abs(rd.y) * MEADOW_CELL * inverseSqrt(xzLen2);
    var prevBase = vec2i(999999);

    for (var stepIdx = 0; stepIdx < 36; stepIdx++) {
        if (tCurr >= bestT || tCurr >= lodEnd) { break; }
        let tNext = min(min(tMax.x, tMax.y), tEnd);
        let pm = ro.xz + rd.xz * (0.5 * (tCurr + tNext));
        let yCellMax = meadowHeight(pm) + MEADOW_BLADE_H + 0.14;
        let yRayMin = min(ro.y + rd.y * tCurr, ro.y + rd.y * tNext);
        if (yRayMin <= yCellMax) {
            let base = vec2i(floor(pm / MEADOW_CELL - 0.5));
            for (var oz = 0; oz < 2; oz++) {
                for (var ox = 0; ox < 2; ox++) {
                    let c = base + vec2i(ox, oz);
                    if (c.x >= prevBase.x && c.x <= prevBase.x + 1 && c.y >= prevBase.y && c.y <= prevBase.y + 1) { continue; }
                    let center = (vec2f(c) + 0.5) * MEADOW_CELL;
                    let cDist = length(center - ro.xz);
                    if (cDist > lodEnd + 0.6) { continue; }
                    let lodFade = 1.0 - smoothstep(lodStart, lodEnd, cDist);
                    if (lodFade <= 0.01) { continue; }

                    let cellY = meadowHeight(center);
                    let tAtCell = dot(center - ro.xz, rd.xz) / xzLen2;
                    let yAtCell = ro.y + rd.y * max(tAtCell, 0.0);
                    if (yAtCell - yCellSpan > cellY + MEADOW_BLADE_H + 0.08) { continue; }
                    let contact = meadowContactField(center, t);
                    let nearProbe = length(center - probeCenter.xz) < PROBE_RADIUS + 1.05;
                    let windXZ = meadowWind(center, t);
                    let segCount = select(1, 2, cDist < 5.6);

                    for (var b = 0; b < 4; b++) {
                        let h = hash33(vec3f(vec2f(c), f32(b) * 13.7 + 1.1));
                        let bladeKeep = smoothstep(0.0, 0.35, lodFade - 0.42 * f32(b) / 4.0);
                        if (bladeKeep <= 0.01) { continue; }

                        let rootXZ = (vec2f(c) + 0.08 + 0.84 * h.xy) * MEADOW_CELL;
                        let root = vec3f(rootXZ.x, cellY - 0.055, rootXZ.y);
                        let span = mix(0.28, MEADOW_BLADE_H + 0.03, h.z) * mix(0.60, 1.0, bladeKeep);

                        let yaw = TAU * h.z;
                        let facing = vec2f(cos(yaw), sin(yaw));
                        let sideXZ = vec2f(-facing.y, facing.x);

                        let flutter = 0.09 * sin(t * 3.8 + yaw * 2.0) * (1.0 - 0.85 * contact.z);
                        let localWind = windXZ * mix(0.75, 1.25, h.x) + facing * flutter;
                        var pose4 = foliageCombineWindContact(localWind, 0.0, contact.xy, contact.z);
                        if (nearProbe) {
                            let dpRoot = length(rootXZ - probeCenter.xz);
                            let cw = 1.0 - smoothstep(PROBE_RADIUS * 0.8, collarR + 0.35, dpRoot);
                            pose4.w = max(pose4.w, cw * 0.9);
                        }
                        let dispXZ = pose4.xy + facing * (0.24 * span);
                        let frame_ = foliageWindFrame(vec3f(0.0, 1.0, 0.0), vec3f(dispXZ.x, 0.0, dispXZ.y));
                        let pose = vec2f(length(dispXZ), 0.0);

                        let p0 = root;
                        var p2 = foliageDeformPoint(root + vec3f(0.0, span, 0.0), root, frame_, span, pose, pose4.w);
                        if (nearProbe) {
                            let pAway = select(facing, normalize(rootXZ - probeCenter.xz), length(rootXZ - probeCenter.xz) > 1e-4);
                            p2 = meadowPushOutOfProbe(p2, probeCenter, collarR, pAway);
                        }
                        let side = normalize(vec3f(sideXZ.x, 0.0, sideXZ.y));
                        let baseW = 0.023 * mix(0.85, 1.22, h.y) * mix(0.55, 1.0, bladeKeep);

                        if (segCount == 1) {
                            let q = intersectMeadowQuad(ro, rd, p0, p2, side, baseW, 0.05 * baseW, 0.0, 1.0);
                            if (q.x > 0.0 && q.x < bestT) {
                                bestT = q.x;
                                hit = true;
                                let restN = normalize(vec3f(facing.x * 0.45, 0.82, facing.y * 0.45) + side * (q.y * 0.36));
                                var defN = foliageDeformNormal(root + vec3f(0.0, q.z * span, 0.0),
                                                                restN, root, frame_, span, pose, pose4.w);
                                if (dot(defN, rd) > 0.0) { defN = normalize(vec3f(-defN.x, max(defN.y, 0.35), -defN.z)); }
                                *hitNormal = defN;
                                *hitInfo = vec4f(bestT, q.z, contact.z, q.y * 0.5 + 0.5 * h.z);
                                *bladeDisp = contact.xy;
                            }
                        } else {
                            var p1 = foliageDeformPoint(root + vec3f(0.0, 0.48 * span, 0.0), root, frame_, span, pose, pose4.w);
                            if (nearProbe) {
                                let pAway = select(facing, normalize(rootXZ - probeCenter.xz), length(rootXZ - probeCenter.xz) > 1e-4);
                                p1 = meadowPushOutOfProbe(p1, probeCenter, collarR, pAway);
                            }
                            for (var seg = 0; seg < 2; seg++) {
                                let A = select(p1, p0, seg == 0);
                                let B = select(p2, p1, seg == 0);
                                let wA = select(0.62 * baseW, baseW, seg == 0);
                                let wB = select(0.05 * baseW, 0.62 * baseW, seg == 0);
                                let vMin = select(-0.04, 0.0, seg == 0);
                                let vMax = select(1.0, 1.04, seg == 0);
                                let q = intersectMeadowQuad(ro, rd, A, B, side, wA, wB, vMin, vMax);
                                if (q.x > 0.0 && q.x < bestT) {
                                    bestT = q.x;
                                    hit = true;
                                    let hFrac = select(mix(0.48, 1.0, q.z), 0.48 * q.z, seg == 0);
                                    let restN = normalize(vec3f(facing.x * 0.45, 0.82, facing.y * 0.45) + side * (q.y * 0.36));
                                    var defN = foliageDeformNormal(root + vec3f(0.0, hFrac * span, 0.0),
                                                                    restN, root, frame_, span, pose, pose4.w);
                                    if (dot(defN, rd) > 0.0) { defN = normalize(vec3f(-defN.x, max(defN.y, 0.35), -defN.z)); }
                                    *hitNormal = defN;
                                    *hitInfo = vec4f(bestT, hFrac, contact.z, q.y * 0.5 + 0.5 * h.z);
                                    *bladeDisp = contact.xy;
                                }
                            }
                        }
                    }
                }
            }
            prevBase = base;
        }
        if (tMax.x < tMax.y) {
            tCurr = tMax.x;
            tMax.x += tDelta.x;
            cell.x += stepDir.x;
        } else {
            tCurr = tMax.y;
            tMax.y += tDelta.y;
            cell.y += stepDir.y;
        }
    }
    return hit;
}

fn traceMeadowGround(ro: vec3f, rd: vec3f, tMax: f32) -> f32 {
    var t = 0.02;
    if (ro.y > MEADOW_MAX_Y + 0.02) {
        if (rd.y >= 0.0) { return -1.0; }
        t = max(t, (MEADOW_MAX_Y - ro.y) / rd.y);
    }
    var prevT = t;
    for (var i = 0; i < 40; i++) {
        t += clamp(0.18 + 0.055 * t, 0.18, 2.2);
        if (t > tMax) { break; }
        if ((ro.y + rd.y * t) - meadowHeight(ro.xz + rd.xz * t) <= 0.0) {
            var lo = prevT;
            var hi = t;
            for (var j = 0; j < 5; j++) {
                let mid = 0.5 * (lo + hi);
                if ((ro.y + rd.y * mid) - meadowHeight(ro.xz + rd.xz * mid) > 0.0) { lo = mid; } else { hi = mid; }
            }
            return 0.5 * (lo + hi);
        }
        prevT = t;
    }
    return -1.0;
}

fn meadowSky(rd: vec3f, sunDir: vec3f) -> vec3f {
    let up = saturate(rd.y);
    var sky = mix(vec3f(0.58, 0.71, 0.83), vec3f(0.14, 0.30, 0.58), pow(up, 0.55));
    sky += vec3f(0.45, 0.34, 0.22) * pow(1.0 - up, 5.0);
    let sc = max(dot(rd, sunDir), 0.0);
    return sky + vec3f(1.6, 1.15, 0.72) * pow(sc, 64.0) * 0.45
               + vec3f(4.5, 3.6, 2.4) * smoothstep(0.9992, 0.99985, sc);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let probeXZ = meadowProbePos(frame.time);
    let probeCenter = vec3f(probeXZ.x, meadowHeight(probeXZ) + PROBE_RADIUS * 0.88, probeXZ.y);
    let ta = vec3f(0.0, meadowHeight(vec2f(0.0, 7.6)) + 0.25, 7.6);
    let ro = ta + vec3f(0.0, 1.44, -5.85);
    let cam = cameraMatrix(ro, ta, 0.0);
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let rd = cameraRay(cam, uv, 1.75);

    let sunDir = normalize(vec3f(0.91 * sin(SUN_AZIMUTH), 0.41, 0.91 * cos(SUN_AZIMUTH)));
    let sunColor = vec3f(2.85, 2.38, 1.82);
    let skyFill = vec3f(0.42, 0.58, 0.78);
    let lodStart = max(LOD_BOUNDARY - 2.4, 0.5);
    let lodEnd = max(LOD_BOUNDARY + 2.4, lodStart + 1.0);

    let hitProbe = iSphere(ro, rd, probeCenter, PROBE_RADIUS);
    let tGround = traceMeadowGround(ro, rd, 85.0);
    if (tGround < 0.0 && hitProbe.x < 0.0) {
        var sky = meadowSky(rd, sunDir);
        if (DEBUG_MODE == 3 || DEBUG_MODE == 5) {
            sky = vec3f(0.04, 0.05, 0.07);
        }
        fragColor = vec4f(linearToSrgb(tonemapAgX(sky)), 1.0);
        return fragColor;
    }

    var maxT = select(85.0, tGround, tGround > 0.0);
    if (hitProbe.x > 0.0 && hitProbe.x < maxT) { maxT = hitProbe.x; }
    let tSlab = select(0.02, select(1e9, max(0.02, (MEADOW_MAX_Y + MEADOW_BLADE_H - ro.y) / rd.y), rd.y < -1e-4), ro.y > MEADOW_MAX_Y + MEADOW_BLADE_H);

    var bladeHit: vec4f;
    var bladeNormal: vec3f;
    var bladeDisp: vec2f;
    let hitBlade = (tSlab < min(maxT, lodEnd))
                  && traceMeadowBlades(ro, rd, tSlab, min(maxT, lodEnd), frame.time, lodStart, lodEnd, probeCenter, &bladeHit, &bladeNormal, &bladeDisp);

    var col = vec3f(0.0);
    var nearMask = 0.0;
    var coverMask = 0.0;
    var contactVis = 0.0;
    var contactDiag = vec3f(0.5, 0.5, 0.0);

    if (hitProbe.x > 0.0 && (!hitBlade || hitProbe.x < bladeHit.x) && (tGround < 0.0 || hitProbe.x < tGround)) {
        let n = normalize((ro + rd * hitProbe.x) - probeCenter);
        let grain = fbm2d(vec2f(atan2(n.z, n.x) * 4.5, n.y * 10.0), 3);
        let nb = normalize(n + vec3f(0.0, 0.04 * (grain - 0.5), 0.0));
        let collarAO = mix(0.55, 1.0, smoothstep(-0.85, 0.10, n.y));
        let albedo = mix(vec3f(0.36, 0.29, 0.21), vec3f(0.54, 0.41, 0.25), 0.5 + 0.5 * grain);
        col = (albedo * max(dot(nb, sunDir), 0.0) + specularGGX(nb, -rd, sunDir, mix(0.34, 0.24, 0.5 + 0.5 * grain), vec3f(0.75, 0.60, 0.38))) * sunColor * collarAO
            + albedo * hemisphereLight(nb, skyFill, vec3f(0.08, 0.13, 0.04)) * 0.78 * collarAO;
    } else {
        var groundCol = meadowSky(rd, sunDir);
        if (tGround > 0.0) {
            let pg = ro + rd * tGround;
            let nGround = meadowNormal(pg.xz);
            let contactG = meadowContactField(pg.xz, frame.time);
            let windG = meadowWind(pg.xz, frame.time);
            let poseG = foliageCombineWindContact(windG, 0.0, contactG.xy, contactG.z);
            let footprint = (2.0 * tGround / (frame.resolution.y * 1.75)) / max(abs(dot(nGround, rd)), 0.06);
            let tuft = fbmLod(pg.xz * 3.2, 3, footprint * 3.2);
            let sDir = select(normalize(vec2f(0.86, 0.51)), normalize(poseG.xy), length(poseG.xy) > 1e-4);
            let sPerp = vec2f(-sDir.y, sDir.x);
            let turfUV = mat2x2f(0.86, -0.51, 0.51, 0.86) * (pg.xz - poseG.xy * 0.45) * vec2f(18.0, 6.5);
            let fine = fbmLod(turfUV, 3, footprint * 14.0);
            let micro = fbmLod(turfUV * 1.8 + vec2f(3.7, 1.9), 2, footprint * 26.0);
            let thatch = smoothstep(0.28, 0.72, fbmLod(pg.xz * 8.5 + vec2f(5.1, 2.3), 2, footprint * 8.5));
            let lodBlend = smoothstep(lodStart, lodEnd, tGround);
            let pocketAO = mix(0.64, 1.04, smoothstep(-0.45, 0.45, fine));
            let probeCollarAO = 1.0 - 0.58 * exp(-3.5 * max(length(pg.xz - probeCenter.xz) - PROBE_RADIUS * 0.65, 0.0));
            let turfN = normalize(nGround + vec3f(sPerp.x, 0.0, sPerp.y) * (0.28 * micro) + vec3f(sDir.x, 0.0, sDir.y) * (0.14 * fine));
            let nCover = foliageCoverNormal(turfN, poseG.xy, contactG.z, 2.75);
            let coverAO = foliageCoverAO(contactG.z, 0.38) * pocketAO * probeCollarAO * mix(0.76, 0.85, lodBlend);
            var lushCover = mix(vec3f(0.056, 0.130, 0.030), vec3f(0.145, 0.222, 0.052), 0.5 + 0.5 * tuft);
            lushCover = mix(lushCover, vec3f(0.155, 0.165, 0.052), 0.28 * thatch);
            let coverAlbedo = mix(lushCover, vec3f(0.095, 0.102, 0.034), 0.48 * contactG.z);
            let rimWake = smoothstep(0.06, 0.42, length(contactG.xy)) * (1.0 - 0.45 * contactG.z);
            let sheen = max(dot(normalize(vec3f(sDir.x, 0.22, sDir.y)), sunDir), 0.0)
                        * pow(max(1.0 - max(dot(nCover, -rd), 0.0), 0.0), 2.1);
            groundCol = coverAlbedo * sunColor * (wrapDiffuse(nCover, sunDir, 0.36) + (0.30 + 0.34 * rimWake) * sheen) * coverAO
                      + coverAlbedo * hemisphereLight(nCover, skyFill, vec3f(0.05, 0.07, 0.02)) * coverAO * 0.88;
            coverMask = lodBlend;
            contactVis = contactG.z;
            contactDiag = vec3f(saturate(0.5 + 0.5 * contactG.xy / 0.62), contactG.z);
        }
        if (hitBlade) {
            let bladeLOD = smoothstep(lodStart, lodEnd, bladeHit.x);
            let bladeAO = mix(0.46, 1.04, pow(bladeHit.y, 0.55)) * mix(1.0, 0.42, bladeHit.z);
            var bladeAlbedo = mix(vec3f(0.058, 0.128, 0.030),
                                   mix(vec3f(0.142, 0.226, 0.050), vec3f(0.218, 0.260, 0.062), fract(bladeHit.w * 2.0)),
                                   bladeHit.y);
            bladeAlbedo = mix(bladeAlbedo, vec3f(0.098, 0.105, 0.034), 0.42 * bladeHit.z);
            let trans = translucency(bladeNormal, -rd, sunDir, 0.38, 2.4, 0.20) * mix(0.45, 1.0, bladeHit.y);
            let bladeCol = bladeAlbedo * sunColor * (wrapDiffuse(bladeNormal, sunDir, 0.55) + 0.72 * trans) * bladeAO
                          + bladeAlbedo * hemisphereLight(bladeNormal, skyFill, vec3f(0.06, 0.08, 0.025)) * bladeAO * 0.90;
            col = mix(bladeCol, groundCol, bladeLOD);
            nearMask = 1.0 - bladeLOD;
            coverMask = bladeLOD;
            contactVis = mix(bladeHit.z, contactVis, bladeLOD);
            contactDiag = mix(vec3f(saturate(0.5 + 0.5 * bladeDisp / 0.62), bladeHit.z), contactDiag, bladeLOD);
        } else {
            col = groundCol;
        }
        let fogT = 1.0 - exp(-0.012 * max(maxT - 4.0, 0.0));
        col = mix(col, meadowSky(normalize(vec3f(rd.x, max(rd.y, 0.02), rd.z)), sunDir), clamp(fogT, 0.0, 0.85));
    }

    if (DEBUG_MODE == 3) {
        fragColor = vec4f(nearMask, coverMask, contactVis, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 5) {
        fragColor = vec4f(contactDiag, 1.0);
        return fragColor;
    }
    fragColor = vec4f(linearToSrgb(tonemapAgX(col * 1.15)) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
