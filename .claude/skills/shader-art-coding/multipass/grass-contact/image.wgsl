// Image: near individual bent grass blades + far ground cover reading the same toroidal contact field.
const DEBUG_MODE: i32 = 0; // 0 final | 2 normals | 3 LOD & contact mask | 5 contact field | 6 lighting & AO

const BLADE_CELL: f32 = 0.44;
const BLADE_MAX_H: f32 = 0.48;
const TERRAIN_MAX_Y: f32 = 0.40;

fn grassWindVector(worldXZ: vec2f, simTime: f32) -> vec2f {
    let dir = normalize(vec2f(0.86, 0.51));
    let g0 = foliageWindGust(simTime + dot(worldXZ, -dir) * 0.18, 4.8, clamp(WIND_STRENGTH, 0.0, 1.8) * 0.55, 0.0);
    let swirl = gradientNoise2d(worldXZ * 0.22 - dir * simTime * 0.45);
    let perp = vec2f(-dir.y, dir.x);
    return (dir * g0.x + perp * (0.14 * swirl * WIND_STRENGTH)) * 0.36;
}

fn sphereShadow(p: vec3f, l: vec3f, center: vec3f, radius: f32) -> f32 {
    let oc = p - center;
    let b = dot(oc, l);
    if (b > 0.0) { return 1.0; }
    let closest = oc - l * b;
    let d = length(closest) - radius;
    return smoothstep(-0.06, 0.24, d);
}

fn pushOutOfProbe(pt: vec3f, probeCenter: vec3f, collarR: f32, fallbackDir: vec2f) -> vec3f {
    let d = pt - probeCenter;
    let dist = length(d);
    if (dist >= collarR) { return pt; }
    let hLen = length(d.xz);
    let dirXZ = select(fallbackDir, d.xz / hLen, hLen > 1e-4);
    let outDir = normalize(vec3f(dirXZ.x, min(d.y / max(collarR, 1e-4), -0.08), dirXZ.y));
    return probeCenter + outDir * collarR;
}

// Intersect ray (ro, rd) with one quad segment [A, B] of width direction `side` and half-widths (wA, wB).
// [vMin, vMax] allows a small overlap at interior bend joints to eliminate hairline slit gaps.
fn intersectBladeQuad(ro: vec3f, rd: vec3f, A: vec3f, B: vec3f, side: vec3f, wA: f32, wB: f32, vMin: f32, vMax: f32) -> vec3f {
    let ab = B - A;
    let n = cross(ab, side);
    let denom = dot(rd, n);
    if (abs(denom) < 1e-6) { return vec3f(-1.0); }
    let t = dot(A - ro, n) / denom;
    if (t <= 0.01) { return vec3f(-1.0); }
    let rel = (ro + rd * t) - A;
    let ab2 = max(dot(ab, ab), 1e-7);
    let v = dot(rel, ab) / ab2;
    if (v < vMin || v > vMax) { return vec3f(-1.0); }
    let vc = saturate(v);
    let u = dot(rel, side);
    let hw = mix(wA, wB, vc);
    if (abs(u) > hw) { return vec3f(-1.0); }
    return vec3f(t, u / max(hw, 1e-5), vc);
}

// Trace curved grass blades inside 2D DDA cells over [tStart, tEnd].
fn traceNearBlades(ro: vec3f, rd: vec3f, tStart: f32, tEnd: f32, simTime: f32,
                   originCell: vec2i, gridDim: vec2i, lodStart: f32, lodEnd: f32, probeCenter: vec3f,
                   hitInfo: ptr<function, vec4f>, hitNormal: ptr<function, vec3f>, bladeDisp: ptr<function, vec2f>) -> bool {
    *hitInfo = vec4f(1e9, 0.0, 0.0, 0.0);
    *hitNormal = vec3f(0.0, 1.0, 0.0);
    *bladeDisp = vec2f(0.0);
    if (tEnd <= tStart) { return false; }

    let pStart = ro.xz + rd.xz * tStart;
    let rDir = rd.xz;
    let invDir = vec2f(select(1e6, 1.0 / rDir.x, abs(rDir.x) > 1e-6),
                       select(1e6, 1.0 / rDir.y, abs(rDir.y) > 1e-6));
    let stepDir = vec2i(select(-1, 1, rDir.x >= 0.0), select(-1, 1, rDir.y >= 0.0));
    var cell = vec2i(floor(pStart / BLADE_CELL));

    let nextBoundary = (vec2f(cell) + vec2f(select(0.0, 1.0, stepDir.x > 0), select(0.0, 1.0, stepDir.y > 0))) * BLADE_CELL;
    var tMax = tStart + (nextBoundary - pStart) * invDir;
    let tDelta = abs(invDir) * BLADE_CELL;

    var bestT = tEnd;
    var hit = false;
    var tCurr = tStart;
    let collarR = PROBE_RADIUS + 0.10;
    let xzLen2 = max(dot(rd.xz, rd.xz), 1e-6);
    let yCellSpan = abs(rd.y) * BLADE_CELL * inverseSqrt(xzLen2);
    var prevBase = vec2i(999999);

    for (var stepIdx = 0; stepIdx < 36; stepIdx++) {
        if (tCurr >= bestT || tCurr >= lodEnd) { break; }
        let tNext = min(min(tMax.x, tMax.y), tEnd);
        let tMid = 0.5 * (tCurr + tNext);
        let pm = ro.xz + rd.xz * tMid;
        let cellMidY = grassTerrainHeight(pm);
        let yRayMin = min(ro.y + rd.y * tCurr, ro.y + rd.y * tNext);
        if (yRayMin <= cellMidY + BLADE_MAX_H + 0.14) {
            let base = vec2i(floor(pm / BLADE_CELL - 0.5));
            for (var oz = 0; oz < 2; oz++) {
                for (var ox = 0; ox < 2; ox++) {
                    let c = base + vec2i(ox, oz);
                    if (c.x >= prevBase.x && c.x <= prevBase.x + 1 && c.y >= prevBase.y && c.y <= prevBase.y + 1) { continue; }
                    let cellCenter = (vec2f(c) + 0.5) * BLADE_CELL;
                    let cellDist = length(cellCenter - ro.xz);
                    if (cellDist > lodEnd + 0.6) { continue; }

                    let lodFade = 1.0 - smoothstep(lodStart, lodEnd, cellDist);
                    if (lodFade <= 0.01) { continue; }

                    let cellY = grassTerrainHeight(cellCenter);
                    let tAtCell = dot(cellCenter - ro.xz, rd.xz) / xzLen2;
                    let yAtCell = ro.y + rd.y * max(tAtCell, 0.0);
                    if (yAtCell - yCellSpan > cellY + BLADE_MAX_H + 0.08) { continue; }
                    let cellContact = foliageSampleContact(iChannel0, cellCenter, originCell, CONTACT_CELL_SIZE, gridDim);
                    let nearProbe = length(cellCenter - probeCenter.xz) < PROBE_RADIUS + 1.05;
                    let windXZ = grassWindVector(cellCenter, simTime);
                    let segCount = select(1, 2, cellDist < 5.6);

                    for (var b = 0; b < 4; b++) {
                        let h = hash33(vec3f(vec2f(c), f32(b) * 13.7 + 1.1));
                        let bladeKeep = smoothstep(0.0, 0.35, lodFade - 0.42 * f32(b) / 4.0);
                        if (bladeKeep <= 0.01) { continue; }

                        let rootXZ = (vec2f(c) + 0.08 + 0.84 * h.xy) * BLADE_CELL;
                        let root = vec3f(rootXZ.x, cellY - 0.055, rootXZ.y);
                        let span = mix(0.28, BLADE_MAX_H + 0.03, h.z) * mix(0.60, 1.0, bladeKeep);
                        let contact = cellContact;

                        let yaw = TAU * h.z;
                        let facing = vec2f(cos(yaw), sin(yaw));
                        let sideXZ = vec2f(-facing.y, facing.x);

                        let bladeFlutter = 0.09 * sin(simTime * 3.8 + yaw * 2.0) * (1.0 - 0.85 * contact.z);
                        let localWind = windXZ * mix(0.75, 1.25, h.x) + facing * bladeFlutter;
                        var pose4 = foliageCombineWindContact(localWind, 0.0, contact.xy, contact.z);
                        if (nearProbe) {
                            let dpRoot = length(rootXZ - probeCenter.xz);
                            let collarWeight = 1.0 - smoothstep(PROBE_RADIUS * 0.8, collarR + 0.35, dpRoot);
                            pose4.w = max(pose4.w, collarWeight * 0.9);
                        }
                        let dispXZ = pose4.xy + facing * (0.24 * span);
                        let frame_ = foliageWindFrame(vec3f(0.0, 1.0, 0.0), vec3f(dispXZ.x, 0.0, dispXZ.y));
                        let pose = vec2f(length(dispXZ), 0.0);

                        let p0 = root;
                        var p2 = foliageDeformPoint(root + vec3f(0.0, span, 0.0), root, frame_, span, pose, pose4.w);
                        if (nearProbe) {
                            let pAway = select(facing, normalize(rootXZ - probeCenter.xz), length(rootXZ - probeCenter.xz) > 1e-4);
                            p2 = pushOutOfProbe(p2, probeCenter, collarR, pAway);
                        }
                        let side = normalize(vec3f(sideXZ.x, 0.0, sideXZ.y));
                        let baseW = 0.023 * mix(0.85, 1.22, h.y) * mix(0.55, 1.0, bladeKeep);

                        if (segCount == 1) {
                            let q = intersectBladeQuad(ro, rd, p0, p2, side, baseW, 0.05 * baseW, 0.0, 1.0);
                            if (q.x > 0.0 && q.x < bestT) {
                                bestT = q.x;
                                hit = true;
                                let hFrac = q.z;
                                let restN = normalize(vec3f(facing.x * 0.45, 0.82, facing.y * 0.45) + side * (q.y * 0.36));
                                var defN = foliageDeformNormal(root + vec3f(0.0, hFrac * span, 0.0),
                                                                restN, root, frame_, span, pose, pose4.w);
                                if (dot(defN, rd) > 0.0) { defN = normalize(vec3f(-defN.x, max(defN.y, 0.35), -defN.z)); }
                                *hitNormal = defN;
                                *hitInfo = vec4f(bestT, hFrac, contact.z, q.y * 0.5 + 0.5 * h.z);
                                *bladeDisp = contact.xy;
                            }
                        } else {
                            var p1 = foliageDeformPoint(root + vec3f(0.0, 0.48 * span, 0.0), root, frame_, span, pose, pose4.w);
                            if (nearProbe) {
                                let pAway = select(facing, normalize(rootXZ - probeCenter.xz), length(rootXZ - probeCenter.xz) > 1e-4);
                                p1 = pushOutOfProbe(p1, probeCenter, collarR, pAway);
                            }
                            for (var seg = 0; seg < 2; seg++) {
                                let A = select(p1, p0, seg == 0);
                                let B = select(p2, p1, seg == 0);
                                let wA = select(0.62 * baseW, baseW, seg == 0);
                                let wB = select(0.05 * baseW, 0.62 * baseW, seg == 0);
                                let vMin = select(-0.04, 0.0, seg == 0);
                                let vMax = select(1.0, 1.04, seg == 0);
                                let q = intersectBladeQuad(ro, rd, A, B, side, wA, wB, vMin, vMax);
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

fn traceGround(ro: vec3f, rd: vec3f, tMax: f32) -> f32 {
    var t = 0.02;
    if (ro.y > TERRAIN_MAX_Y + 0.02) {
        if (rd.y >= 0.0) { return -1.0; }
        t = max(t, (TERRAIN_MAX_Y - ro.y) / rd.y);
    }
    if (t > tMax) { return -1.0; }
    var prevT = t;
    for (var i = 0; i < 42; i++) {
        let dt = clamp(0.18 + 0.055 * t, 0.18, 2.2);
        t += dt;
        if (t > tMax) { break; }
        let h = (ro.y + rd.y * t) - grassTerrainHeight(ro.xz + rd.xz * t);
        if (h <= 0.0) {
            var lo = prevT;
            var hi = t;
            for (var j = 0; j < 5; j++) {
                let mid = 0.5 * (lo + hi);
                let hm = (ro.y + rd.y * mid) - grassTerrainHeight(ro.xz + rd.xz * mid);
                if (hm > 0.0) { lo = mid; } else { hi = mid; }
            }
            return 0.5 * (lo + hi);
        }
        prevT = t;
    }
    return -1.0;
}

fn shadeSky(rd: vec3f, sunDir: vec3f) -> vec3f {
    let up = saturate(rd.y);
    var sky = mix(vec3f(0.58, 0.71, 0.83), vec3f(0.14, 0.30, 0.58), pow(up, 0.55));
    sky += vec3f(0.45, 0.34, 0.22) * pow(1.0 - up, 5.0);
    let sunCos = max(dot(rd, sunDir), 0.0);
    sky += vec3f(1.6, 1.15, 0.72) * pow(sunCos, 64.0) * 0.45;
    sky += vec3f(4.5, 3.6, 2.4) * smoothstep(0.9992, 0.99985, sunCos);
    return sky;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let size = vec2i(textureDimensions(iChannel0, 0));
    let gridDim = min(max(size - vec2i(0, 1), vec2i(1)), vec2i(CONTACT_RES));
    let meta0 = textureLoad(iChannel0, vec2i(0, gridDim.y), 0);
    let meta1 = textureLoad(iChannel0, vec2i(1, gridDim.y), 0);
    let originCell = vec2i(floor(meta0.xy + 0.5));
    let simTime = meta1.z;

    let probeXZ = grassProbeXZ(simTime);
    let probeCenter = vec3f(probeXZ.x, grassTerrainHeight(probeXZ) + PROBE_RADIUS * 0.88, probeXZ.y);

    let anchorXZ = mix(vec2f(0.0, 7.6), probeXZ, step(0.5, PROBE_MODE));
    let ta = vec3f(anchorXZ.x, grassTerrainHeight(anchorXZ) + 0.25, anchorXZ.y);
    let cp = cos(clamp(CAM_PITCH, 0.04, 1.1));
    let sp = sin(clamp(CAM_PITCH, 0.04, 1.1));
    let camOffset = vec3f(sin(CAM_YAW) * cp, sp, -cos(CAM_YAW) * cp) * clamp(CAM_DIST, 1.5, 25.0);
    var ro = ta + camOffset;
    let minCamY = grassTerrainHeight(ro.xz) + 0.55;
    if (ro.y < minCamY) { ro.y = minCamY; }

    let cam = cameraMatrix(ro, ta, 0.0);
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let rd = cameraRay(cam, uv, 1.75);

    let sunDir = normalize(vec3f(
        cos(SUN_ELEVATION) * sin(SUN_AZIMUTH),
        sin(SUN_ELEVATION),
        cos(SUN_ELEVATION) * cos(SUN_AZIMUTH)
    ));
    let sunColor = vec3f(2.85, 2.38, 1.82);
    let skyFill = vec3f(0.42, 0.58, 0.78);

    let lodStart = max(LOD_BOUNDARY - 2.4, 0.5);
    let lodEnd = max(LOD_BOUNDARY + 2.4, lodStart + 1.0);

    let hitProbe = iSphere(ro, rd, probeCenter, PROBE_RADIUS);
    let tGround = traceGround(ro, rd, 85.0);

    if (tGround < 0.0 && hitProbe.x < 0.0) {
        var sky = shadeSky(rd, sunDir);
        if (DEBUG_MODE == 2) {
            sky = debugNormal(vec3f(0.0, 1.0, 0.0));
        } else if (DEBUG_MODE == 3 || DEBUG_MODE == 5 || DEBUG_MODE == 6) {
            sky = vec3f(0.04, 0.05, 0.07);
        }
        fragColor = vec4f(linearToSrgb(tonemapAgX(sky)), 1.0);
        return fragColor;
    }

    var maxSurfaceT = select(85.0, tGround, tGround > 0.0);
    if (hitProbe.x > 0.0 && hitProbe.x < maxSurfaceT) { maxSurfaceT = hitProbe.x; }

    var tSlabEnter = 0.02;
    if (ro.y > TERRAIN_MAX_Y + BLADE_MAX_H) {
        tSlabEnter = select(1e9, max(0.02, (TERRAIN_MAX_Y + BLADE_MAX_H - ro.y) / rd.y), rd.y < -1e-4);
    }
    var bladeHit: vec4f;
    var bladeNormal: vec3f;
    var bladeDisp: vec2f;
    var hitBlade = false;
    if (tSlabEnter < min(maxSurfaceT, lodEnd)) {
        hitBlade = traceNearBlades(ro, rd, tSlabEnter, min(maxSurfaceT, lodEnd), simTime,
                                   originCell, gridDim, lodStart, lodEnd, probeCenter,
                                   &bladeHit, &bladeNormal, &bladeDisp);
    }

    var col = vec3f(0.0);
    var outNormal = vec3f(0.0, 1.0, 0.0);
    var outKey = vec3f(0.0);
    var outFill = vec3f(0.0);
    var outAO = 1.0;
    var nearMask = 0.0;
    var coverMask = 0.0;
    var contactVis = 0.0;
    var contactDiag = vec3f(0.5, 0.5, 0.0);

    if (hitProbe.x > 0.0 && (!hitBlade || hitProbe.x < bladeHit.x) && (tGround < 0.0 || hitProbe.x < tGround)) {
        let p = ro + rd * hitProbe.x;
        let n = normalize(p - probeCenter);
        // Subtle brushed bronze/stone sphere grain + basal collar occlusion near grass
        let grain = fbm2d(vec2f(atan2(n.z, n.x) * 4.5, n.y * 10.0), 3);
        let nBrush = normalize(n + vec3f(0.0, 0.04 * (grain - 0.5), 0.0));
        outNormal = nBrush;
        let NoL = max(dot(nBrush, sunDir), 0.0);
        let grassCollarAO = mix(0.55, 1.0, smoothstep(-0.85, 0.10, n.y));
        let albedo = mix(vec3f(0.36, 0.29, 0.21), vec3f(0.54, 0.41, 0.25), 0.5 + 0.5 * grain);
        let spec = specularGGX(nBrush, -rd, sunDir, mix(0.34, 0.24, 0.5 + 0.5 * grain), vec3f(0.75, 0.60, 0.38));
        let key = (albedo * NoL + spec) * sunColor * grassCollarAO;
        let fill = albedo * hemisphereLight(nBrush, skyFill, vec3f(0.08, 0.13, 0.04)) * 0.78 * grassCollarAO;
        col = key + fill;
        outKey = key; outFill = fill; outAO = grassCollarAO;
    } else {
        var groundCol = shadeSky(rd, sunDir);
        var nCover = vec3f(0.0, 1.0, 0.0);
        var keyG = groundCol;
        var fillG = vec3f(0.0);
        var coverAO = 1.0;

        if (tGround > 0.0) {
            let pg = ro + rd * tGround;
            let nGround = grassTerrainNormal(pg.xz);
            let contactG = foliageSampleContact(iChannel0, pg.xz, originCell, CONTACT_CELL_SIZE, gridDim);
            let windG = grassWindVector(pg.xz, simTime);
            let poseG = foliageCombineWindContact(windG, 0.0, contactG.xy, contactG.z);

            let footprint = (2.0 * tGround / (frame.resolution.y * 1.75)) / max(abs(dot(nGround, rd)), 0.06);
            let tuftNoise = fbmLod(pg.xz * 3.2, 3, footprint * 3.2);
            // World-anchored anisotropic turf streaks (no rotating-frame UV swirls) + dry thatch flecks
            let strandDir = select(normalize(vec2f(0.86, 0.51)), normalize(poseG.xy), length(poseG.xy) > 1e-4);
            let strandPerp = vec2f(-strandDir.y, strandDir.x);
            let turfUV = mat2x2f(0.86, -0.51, 0.51, 0.86) * (pg.xz - poseG.xy * 0.45) * vec2f(18.0, 6.5);
            let fineTurf = fbmLod(turfUV, 3, footprint * 14.0);
            let microClump = fbmLod(turfUV * 1.8 + vec2f(3.7, 1.9), 2, footprint * 26.0);
            let thatch = smoothstep(0.28, 0.72, fbmLod(pg.xz * 8.5 + vec2f(5.1, 2.3), 2, footprint * 8.5));
            let lodBlend = smoothstep(lodStart, lodEnd, tGround);

            // Basal turf pocket AO & probe contact shadow collar on ground
            let pocketAO = mix(0.64, 1.04, smoothstep(-0.45, 0.45, fineTurf));
            let probeCollarAO = 1.0 - 0.58 * exp(-3.5 * max(length(pg.xz - probeCenter.xz) - PROBE_RADIUS * 0.65, 0.0));

            let turfNormal = normalize(nGround + vec3f(strandPerp.x, 0.0, strandPerp.y) * (0.28 * microClump)
                                                + vec3f(strandDir.x, 0.0, strandDir.y) * (0.14 * fineTurf));
            nCover = foliageCoverNormal(turfNormal, poseG.xy, contactG.z, 2.75);
            coverAO = foliageCoverAO(contactG.z, 0.38) * pocketAO * probeCollarAO * mix(0.76, 0.85, lodBlend);
            let probeShaG = sphereShadow(pg, sunDir, probeCenter, PROBE_RADIUS);

            var lushCover = mix(vec3f(0.056, 0.130, 0.030), vec3f(0.145, 0.222, 0.052), 0.5 + 0.5 * tuftNoise);
            lushCover = mix(lushCover, vec3f(0.155, 0.165, 0.052), 0.28 * thatch);
            let crushedSoil = vec3f(0.095, 0.102, 0.034);
            let coverAlbedo = mix(lushCover, crushedSoil, 0.48 * contactG.z);

            let sheenAlign = max(dot(normalize(vec3f(strandDir.x, 0.22, strandDir.y)), sunDir), 0.0);
            let grazingSheen = pow(max(1.0 - max(dot(nCover, -rd), 0.0), 0.0), 2.1);
            let rimWake = smoothstep(0.06, 0.42, length(contactG.xy)) * (1.0 - 0.45 * contactG.z);
            let wrapNoL = wrapDiffuse(nCover, sunDir, 0.36);

            keyG = coverAlbedo * sunColor * (wrapNoL + (0.30 + 0.34 * rimWake) * sheenAlign * grazingSheen) * probeShaG * coverAO;
            fillG = coverAlbedo * hemisphereLight(nCover, skyFill, vec3f(0.05, 0.07, 0.02)) * coverAO * 0.88;
            groundCol = keyG + fillG;

            outNormal = nCover;
            outKey = keyG; outFill = fillG; outAO = coverAO;
            coverMask = lodBlend;
            contactVis = contactG.z;
            contactDiag = vec3f(saturate(0.5 + 0.5 * contactG.xy / CONTACT_MAX_DISP), contactG.z);
        }

        if (hitBlade) {
            let pb = ro + rd * bladeHit.x;
            let hFrac = bladeHit.y;
            let cWeight = bladeHit.z;
            let seed = bladeHit.w;
            let bladeLOD = smoothstep(lodStart, lodEnd, bladeHit.x);

            let probeShaB = sphereShadow(pb, sunDir, probeCenter, PROBE_RADIUS);
            // Smooth basal root shading without dark-notch discontinuity against understory
            let rootShadow = mix(0.46, 1.04, pow(hFrac, 0.55));
            let bladeAO = rootShadow * mix(1.0, 0.42, cWeight);

            let rootCol = vec3f(0.058, 0.128, 0.030);
            let tipCol = mix(vec3f(0.142, 0.226, 0.050), vec3f(0.218, 0.260, 0.062), fract(seed * 2.0));
            var bladeAlbedo = mix(rootCol, tipCol, hFrac);
            bladeAlbedo = mix(bladeAlbedo, vec3f(0.098, 0.105, 0.034), 0.42 * cWeight);

            let wrapB = wrapDiffuse(bladeNormal, sunDir, 0.55);
            let trans = translucency(bladeNormal, -rd, sunDir, 0.38, 2.4, 0.20) * mix(0.45, 1.0, hFrac);
            let keyB = bladeAlbedo * sunColor * (wrapB + 0.72 * trans) * probeShaB * bladeAO;
            let fillB = bladeAlbedo * hemisphereLight(bladeNormal, skyFill, vec3f(0.06, 0.08, 0.025)) * bladeAO * 0.90;
            let bladeCol = keyB + fillB;

            col = mix(bladeCol, groundCol, bladeLOD);
            outNormal = normalize(mix(bladeNormal, nCover, bladeLOD));
            outKey = mix(keyB, keyG, bladeLOD);
            outFill = mix(fillB, fillG, bladeLOD);
            outAO = mix(bladeAO, coverAO, bladeLOD);
            nearMask = 1.0 - bladeLOD;
            coverMask = bladeLOD;
            contactVis = mix(cWeight, contactVis, bladeLOD);
            contactDiag = mix(vec3f(saturate(0.5 + 0.5 * bladeDisp / CONTACT_MAX_DISP), cWeight),
                              contactDiag, bladeLOD);
        } else {
            col = groundCol;
        }

        let fogT = 1.0 - exp(-0.012 * max(maxSurfaceT - 4.0, 0.0));
        let fogSky = shadeSky(normalize(vec3f(rd.x, max(rd.y, 0.02), rd.z)), sunDir);
        col = mix(col, fogSky, clamp(fogT, 0.0, 0.85));
    }

    if (DEBUG_MODE == 2) {
        col = debugNormal(outNormal);
        fragColor = vec4f(col, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 3) {
        fragColor = vec4f(nearMask, coverMask, contactVis, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 5) {
        fragColor = vec4f(contactDiag, 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 6) {
        fragColor = vec4f(luminance(outKey), luminance(outFill), outAO, 1.0);
        return fragColor;
    }

    fragColor = vec4f(linearToSrgb(tonemapAgX(col * 1.15)) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
