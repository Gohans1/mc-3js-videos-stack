// Image pass: Raymarches the baked 128 x 64 x 64 SDF slice atlas stored in iChannel0 using sampleSdfAtlas() and
// conservative stepping with zero-crossing bisection refinement (raymarchRefined vs naive raymarch).
// iChannel0 = the atlas, linear filtering.
// @knob STEP_MODE 0 1 1 Refined stepping
// @knob CAMERA_AZIMUTH 0 6.28 0.02 Camera orbit
// @knob CAMERA_ELEV 0.15 1.25 0.02 Camera elevation
// @knob LIGHT_ANGLE 0 6.28 0.02 Light azimuth

const DEBUG_MODE: i32 = 0;   // 0 final | 1 atlas slice contours | 2 normals | 3 sign disagreement | 4 steps | 5 world error & missed wall | 6 lighting terms
const AA: i32 = 1;

const STEP_MODE: f32 = 1.0;         // 1 conservative + bisection refinement | 0 naive sphere trace
const CAMERA_AZIMUTH: f32 = 0.46;   // camera orbit angle (radians)
const CAMERA_ELEV: f32 = 0.38;      // camera elevation angle (radians)
const LIGHT_ANGLE: f32 = 0.78;      // key sun azimuth (radians)
const EXPOSURE: f32 = 1.05;
const FOCAL: f32 = 2.25;

fn mapStage(p: vec3f) -> vec2f {
    var res = vec2f(p.y + 0.24, MAT_FLOOR);
    let plinth = sdRoundBox(p - vec3f(0.0, -0.10, 0.0), vec3f(1.42, 0.14, 0.96), 0.025);
    if (plinth < res.x) { res = vec2f(plinth, MAT_PLINTH); }
    return res;
}

fn map(p: vec3f) -> vec2f {
    var res = mapStage(p);
    let dVol = sampleSdfAtlas(iChannel0, iChannel0Sampler, p, VOL_MIN, VOL_MAX, VOL_DIMS, VOL_TILES_PER_ROW);
    if (dVol < res.x) {
        let id = select(MAT_CAPSULE, MAT_TORUS, p.x < 0.0);
        res = vec2f(dVol, id);
    }
    return res;
}

fn mapAnalytic(p: vec3f) -> vec2f {
    var res = mapStage(p);
    let subj = analyticSubjects(p);
    if (subj.x < res.x) { res = subj; }
    return res;
}

fn traceAnalytic(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32) -> vec3f {
    var t = tmin;
    for (var i = 0; i < 160; i++) {
        let h = mapAnalytic(ro + rd * t);
        if (abs(h.x) < max(0.0002 * t, 1e-5)) { return vec3f(t, h.y, f32(i)); }
        t += h.x;
        if (t > tmax) { break; }
    }
    return vec3f(-1.0, -1.0, 160.0);
}

// Naive forward unrefined sampled-SDF stepper: no narrow-band sub-voxel cap and no zero-crossing bisection.
fn raymarchNaiveSampled(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32, voxelSize: f32) -> vec3f {
    var t = tmin;
    for (var i = 0; i < RAYMARCH_MAX_STEPS; i++) {
        let h = map(ro + rd * t);
        let hitEps = max(0.0002 * t, 1e-5);
        if (h.x <= hitEps) { return vec3f(t, h.y, f32(i)); }
        let inVol = (h.y == MAT_TORUS || h.y == MAT_CAPSULE);
        let minStep = select(hitEps, max(0.60 * voxelSize, hitEps), inVol);
        t += max(h.x, minStep);
        if (t > tmax) { break; }
    }
    return vec3f(-1.0, -1.0, f32(RAYMARCH_MAX_STEPS));
}

// Clearance-to-travel soft shadow immune to slight Lipschitz > 1 gradients in trilinearly sampled 3D SDFs.
fn sampledSoftShadow(ro: vec3f, rd: vec3f, tmin: f32, tmax: f32, k: f32) -> f32 {
    var res = 1.0;
    var t = tmin;
    for (var i = 0; i < 64; i++) {
        let d = map(ro + rd * t).x;
        if (d < 0.0002) { return 0.0; }
        res = min(res, k * d / t);
        t += clamp(d * 0.8, 0.008, 0.4);
        if (res < 0.005 || t > tmax) { break; }
    }
    res = saturate(res);
    return res * res * (3.0 - 2.0 * res);
}

fn material(id: f32, p: vec3f, footprint: f32, albedo: ptr<function, vec3f>, rough: ptr<function, f32>, metal: ptr<function, f32>) {
    *rough = 0.55;
    *metal = 0.0;
    if (id == MAT_FLOOR) {
        let majorG = filteredGrid(p.xz * 1.0, vec2f(footprint * 1.0), 40.0);
        let minorG = filteredGrid(p.xz * 4.0, vec2f(footprint * 4.0), 28.0);
        var base = srgbToLinear(vec3f(0.14, 0.16, 0.19));
        base = mix(base, srgbToLinear(vec3f(0.19, 0.22, 0.26)), 0.45 * minorG);
        *albedo = mix(base, srgbToLinear(vec3f(0.30, 0.34, 0.38)), 0.70 * majorG);
        *rough = 0.78;
    } else if (id == MAT_PLINTH) {
        let h = sdfVoxelSpacing();
        let voxGrid = filteredGrid(p.xz / h, vec2f(footprint / h), 18.0);
        let topMask = smoothstep(0.02, 0.039, p.y);
        let stone = srgbToLinear(vec3f(0.70, 0.68, 0.63));
        let lines = srgbToLinear(vec3f(0.46, 0.50, 0.48));
        *albedo = mix(stone, lines, 0.32 * voxGrid * topMask);
        *rough = 0.72;
    } else if (id == MAT_TORUS) {
        let grainFade = 1.0 - smoothstep(0.004, 0.020, footprint);
        let glazeVar = 0.035 * gradientNoise2d(p.xz * 14.0 + p.y * 9.0) * grainFade;
        *albedo = srgbToLinear(vec3f(0.80, 0.37, 0.24)) * (1.0 + glazeVar);
        *rough = clamp(0.27 - 0.04 * glazeVar, 0.20, 0.36);
    } else {
        var pc = p - CAPSULE_POS;
        let lanes1 = rot2(-0.38) * pc.xz;
        pc = vec3f(lanes1.x, pc.y, lanes1.y);
        let rShell = select(length(pc.xz), length(pc - vec3f(0.0, -CAPSULE_HALF_H, 0.0)), pc.y < -CAPSULE_HALF_H);
        let innerMask = 1.0 - smoothstep(CAPSULE_MID_R - 0.006, CAPSULE_MID_R + 0.006, rShell);
        var cutFace = 0.0;
        if (CUTAWAY > 0.01) {
            let angle = mix(0.02, 1.12, saturate(CUTAWAY));
            let wedge = abs(pc.x) * cos(angle) - pc.z * sin(angle);
            let cutFloor = -0.34 - pc.y;
            let cutRegion = smaxCut(wedge, cutFloor, 0.028);
            cutFace = 1.0 - smoothstep(0.002, 0.010, abs(cutRegion));
        }
        let grainFade = 1.0 - smoothstep(0.004, 0.022, footprint);
        let fineGrain = gradientNoise2d(pc.xz * 26.0 + vec2f(pc.y * 18.0)) * grainFade;
        let outerCol = srgbToLinear(vec3f(0.58, 0.50, 0.35)) * (1.0 + 0.045 * fineGrain);
        let innerCol = srgbToLinear(vec3f(0.30, 0.26, 0.20)) * (1.0 + 0.055 * fineGrain);
        let cutCol = srgbToLinear(vec3f(0.74, 0.68, 0.54)) * (1.0 + 0.03 * fineGrain);
        *albedo = mix(mix(outerCol, innerCol, innerMask), cutCol, 0.85 * cutFace);
        *rough = mix(mix(0.38, 0.68, innerMask), 0.54, cutFace);
        *metal = mix(0.08, 0.0, cutFace);
    }
}

fn render(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let az = CAMERA_AZIMUTH + 0.18 * frame.time;
    let el = clamp(CAMERA_ELEV, 0.10, 1.35);
    let dist = 2.68;
    let ta = vec3f(-0.02, 0.48, 0.02);
    let ro = ta + dist * vec3f(cos(el) * sin(az), sin(el), cos(el) * cos(az));
    let cam = cameraMatrix(ro, ta, 0.0);
    let rd = cameraRay(cam, uv, FOCAL);

    let sunDir = normalize(vec3f(cos(LIGHT_ANGLE) * 0.82, 0.76, sin(LIGHT_ANGLE) * 0.82));
    let sunCol = vec3f(3.1, 2.75, 2.35);
    let skyFill = vec3f(0.34, 0.44, 0.58);
    let groundFill = vec3f(0.18, 0.16, 0.13);
    let h = sdfVoxelSpacing();

    if (DEBUG_MODE == 1) {
        let sp = vec3f(uv.x * 1.45, uv.y * 0.95 + 0.58, 0.0);
        let dS = sampleSdfAtlas(iChannel0, iChannel0Sampler, sp, VOL_MIN, VOL_MAX, VOL_DIMS, VOL_TILES_PER_ROW);
        let dA = analyticSubjects(sp).x;
        let c = debugDistance(dS);
        let analyticContour = 1.0 - smoothstep(0.0, 0.008, abs(dA));
        return mix(c, vec3f(0.05, 0.95, 0.55), 0.75 * analyticContour);
    }

    let sky = mix(srgbToLinear(vec3f(0.12, 0.15, 0.19)), srgbToLinear(vec3f(0.28, 0.36, 0.46)), saturate(0.5 + 0.8 * rd.y));
    var hit: vec3f;
    if (STEP_MODE >= 0.5) { hit = raymarchRefined(ro, rd, 0.05, 18.0, 0.75, h, 8); } else { hit = raymarchNaiveSampled(ro, rd, 0.05, 18.0, h); }

    if (DEBUG_MODE == 4) {
        return debugHeat(hit.z / f32(RAYMARCH_MAX_STEPS));
    }

    var hitA: vec3f;
    if (DEBUG_MODE == 3 || DEBUG_MODE == 5) {
        hitA = traceAnalytic(ro, rd, 0.05, 18.0);
    }

    if (DEBUG_MODE == 3) {
        let stripY = 0.22 * frame.resolution.y;
        if (fragCoord.y < stripY) {
            let suv = vec2f((fragCoord.x / frame.resolution.x - 0.5) * 2.5, (fragCoord.y / stripY) * 1.15 + 0.04);
            let sp3 = vec3f(suv.x, suv.y, 0.0);
            let dS3 = sampleSdfAtlas(iChannel0, iChannel0Sampler, sp3, VOL_MIN, VOL_MAX, VOL_DIMS, VOL_TILES_PER_ROW);
            let dA3 = analyticSubjects(sp3).x;
            let signBad = (dS3 < 0.0) != (dA3 < 0.0);
            var base = select(vec3f(0.10, 0.14, 0.17), vec3f(0.18, 0.45, 0.70), dA3 < 0.0);
            if (signBad) { base = vec3f(1.0, 0.12, 0.42); }
            base = mix(base, vec3f(1.0), 1.0 - smoothstep(0.0, 0.008, abs(dA3)));
            let div = 1.0 - smoothstep(0.5, 1.8, abs(fragCoord.y - stripY));
            return mix(base, vec3f(0.95), div);
        }
        var col3 = vec3f(0.08, 0.10, 0.13);
        if (hitA.x > 0.0 && (hitA.y == MAT_TORUS || hitA.y == MAT_CAPSULE) && (hit.x < 0.0 || abs(hit.x - hitA.x) > 1.8 * h)) {
            col3 = vec3f(1.0, 0.12, 0.44);
        } else if (hit.x > 0.0) {
            let p3 = ro + rd * hit.x;
            let eps3 = select(max(0.0005 * hit.x, 1e-4), max(0.0015 * hit.x, 0.48 * h), hit.y == MAT_TORUS || hit.y == MAT_CAPSULE);
            let n3 = calcNormal(p3, eps3);
            let lit3 = 0.35 + 0.65 * max(dot(n3, sunDir), 0.0);
            if (hit.y == MAT_TORUS || hit.y == MAT_CAPSULE) {
                let dErr3 = mapAnalytic(p3).x;
                let signFlip = select(0.0, 1.0, abs(dErr3) > 0.35 * h);
                let errTint = select(mix(vec3f(0.16, 0.72, 0.66), vec3f(0.24, 0.48, 1.0), saturate(-dErr3 / max(0.6 * h, 1e-4))), mix(vec3f(0.16, 0.72, 0.66), vec3f(1.0, 0.66, 0.14), saturate(dErr3 / max(0.6 * h, 1e-4))), dErr3 >= 0.0);
                col3 = mix(errTint * lit3, vec3f(1.0, 0.14, 0.42), 0.7 * signFlip);
            } else {
                let neutral = select(vec3f(0.13, 0.15, 0.18), vec3f(0.26, 0.28, 0.31), hit.y == MAT_PLINTH);
                col3 = neutral * lit3;
            }
        }
        let divTop = 1.0 - smoothstep(0.5, 1.8, abs(fragCoord.y - stripY));
        return mix(col3, vec3f(0.95), divTop);
    }

    if (DEBUG_MODE == 5) {
        let missedWall = (hitA.x > 0.0 && (hitA.y == MAT_TORUS || hitA.y == MAT_CAPSULE))
                       && (hit.x < 0.0 || abs(hit.x - hitA.x) > 1.8 * h);
        if (missedWall) { return vec3f(0.06, 0.96, 0.26); }
        if (hit.x < 0.0) { return vec3f(0.08, 0.10, 0.14); }
        let p5 = ro + rd * hit.x;
        let eps5 = select(max(0.0005 * hit.x, 1e-4), max(0.0015 * hit.x, 0.48 * h), hit.y == MAT_TORUS || hit.y == MAT_CAPSULE);
        let n5 = calcNormal(p5, eps5);
        let lit5 = 0.30 + 0.70 * max(dot(n5, sunDir), 0.0);
        if (hit.y != MAT_TORUS && hit.y != MAT_CAPSULE) {
            let stageCol = select(vec3f(0.12, 0.14, 0.17), vec3f(0.22, 0.24, 0.27), hit.y == MAT_PLINTH);
            return stageCol * lit5;
        }
        let worldErr = abs(mapAnalytic(p5).x);
        // Fixed world-space error scale (0.015 units) matching templates/mesh-sdf-baker.wgsl.
        let errNorm = saturate(worldErr / 0.015);
        let thinWarn = select(0.0, 1.0 - smoothstep(0.6, 1.5, WALL_THICKNESS / h), hit.y == MAT_CAPSULE);
        let base5 = vec3f(0.16, 0.18, 0.22) * lit5;
        return saturate(base5 + vec3f(0.85 * errNorm, 0.12 * errNorm, 0.78 * thinWarn));
    }

    if (hit.x < 0.0) { return sky; }

    let t = hit.x;
    let p = ro + rd * t;
    let normEps = select(max(0.0005 * t, 1e-4), max(0.0015 * t, 0.48 * h), hit.y == MAT_TORUS || hit.y == MAT_CAPSULE);
    let n = calcNormal(p, normEps);
    let v = -rd;

    var albedo: vec3f;
    var rough: f32;
    var metal: f32;
    material(hit.y, p, t * 2.0 / (frame.resolution.y * FOCAL), &albedo, &rough, &metal);

    if (DEBUG_MODE == 2) {
        return debugNormal(n);
    }

    let sha = sampledSoftShadow(p + n * max(0.012, 0.35 * h), sunDir, max(0.02, 0.45 * h), 7.0, 10.0);
    let ao = calcAO(p, n, 0.18);
    let refl = reflect(rd, n);
    let f0 = mix(vec3f(0.04), albedo, metal);

    let key = shadePBR(n, v, sunDir, albedo, rough, metal) * sunCol * sha;
    let fill = albedo * (1.0 - metal) * hemisphereLight(n, skyFill, groundFill) * ao;
    let spec = envBRDFApprox(f0, max(dot(n, v), 0.0), rough)
              * mix(groundFill, skyFill * 1.4, smoothstep(-0.2, 0.4, refl.y)) * ao;
    let bounceDir = normalize(vec3f(-sunDir.x, 0.15, -sunDir.z));
    var bounce = albedo * (1.0 - metal) * vec3f(0.26, 0.22, 0.17) * saturate(dot(n, bounceDir)) * ao;
    if (hit.y == MAT_CAPSULE) {
        bounce += albedo * vec3f(0.28, 0.23, 0.16) * (1.0 - ao) * (0.45 + 0.55 * saturate(n.y * 0.5 + 0.5));
    }

    if (DEBUG_MODE == 6) {
        return vec3f(luminance(key), luminance(fill + bounce), luminance(spec));
    }

    let col = key + fill + spec + bounce;
    return mix(col, sky, distanceFog(t, 0.035));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var acc = vec3f(0.0);
    for (var i = 0; i < AA; i++) {
        var pick1: vec2f;
        if (AA > 1) { pick1 = aaOffset(i); } else { pick1 = vec2f(0.0); }
        var c = render(fragCoord + pick1);
        if (DEBUG_MODE == 0) {
            c = tonemapAgX(c * EXPOSURE);
        }
        acc += c;
    }
    var col = acc / f32(AA);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(col) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
