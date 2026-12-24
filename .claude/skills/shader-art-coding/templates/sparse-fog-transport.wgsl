// Sparse volumetric transport: a sun shaft crossing two narrow fog strands separated by a wide empty gap.
// Compares brick-DDA ratio tracking, naive global-majorant ratio tracking, and deterministic fine-step quadrature.
// @render time=1.2
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
// @variant DEBUG_MODE=6
// @knob TRANSPORT_MODE 0 2 1 Transport (0 Brick 1 Naive 2 Quad)
// @knob WORK_CAP 16 128 16 Work cap
// @knob SIGMA_SCALE 0.25 2 0.05 Extinction scale
// @knob SHAFT_GAIN 0.2 2.5 0.05 Sun shaft

const DEBUG_MODE: i32 = 0; // 0 final | 4 traversal cost | 5 optical depth | 6 estimator diff vs quadrature

const TRANSPORT_MODE: f32 = 0.0; // 0 brick-DDA ratio tracking, 1 naive majorant ratio tracking, 2 quadrature
const WORK_CAP: f32 = 64.0;      // finite step cap per tracking or quadrature ray
const SIGMA_SCALE: f32 = 1.0;    // extinction scale multiplier
const SHAFT_GAIN: f32 = 1.0;     // sun shaft intensity multiplier

const VOL_MIN = vec3f(-2.4, -0.8, -1.2);
const VOL_MAX = vec3f(2.4, 1.6, 1.2);
const BRICK_DIMS = vec3i(16, 8, 8);
const SIGMA_T_MAX: f32 = 6.5;
const SUN_DIR = normalize(vec3f(-0.96, 0.25, -0.08));
const SHAFT_ORIGIN = vec3f(-1.42, 0.62, -0.04);
const SHAFT_RADIUS: f32 = 0.52;
const SUN_COLOR = vec3f(7.2, 5.4, 3.6);
const FLOOR_Y: f32 = -0.84;

fn strandCenter1(y: f32, ang: f32) -> vec2f {
    return vec2f(-1.42 + 0.10 * (y - 0.50) + 0.10 * sin(2.2 * y + 0.5 + ang),
                -0.04 + 0.11 * sin(1.8 * y - 0.4 - ang));
}

fn strandCenter2(y: f32, ang: f32) -> vec2f {
    return vec2f(1.42 + 0.10 * (y - 0.25) - 0.10 * sin(2.0 * y + 0.9 - ang),
                0.18 + 0.11 * cos(1.9 * y + 0.2 + ang));
}

fn sparseFogDensityExact(p: vec3f, t: f32) -> f32 {
    if (any(p < VOL_MIN) || any(p > VOL_MAX)) { return 0.0; }
    if (abs(p.x) <= 0.82) { return 0.0; }
    let ang = TAU * fract(t / 3.0);
    let rad1 = 1.0 - smoothstep(0.03, 0.36, length(p.xz - strandCenter1(p.y, ang)));
    let yWin1 = smoothstep(-0.60, -0.25, p.y) * (1.0 - smoothstep(1.05, 1.45, p.y));
    let rad2 = 1.0 - smoothstep(0.03, 0.36, length(p.xz - strandCenter2(p.y, ang)));
    let yWin2 = smoothstep(-0.65, -0.30, p.y) * (1.0 - smoothstep(0.95, 1.35, p.y));
    let env = max(rad1 * yWin1, rad2 * yWin2);
    if (env <= 0.0) { return 0.0; }

    let drift = 0.22 * vec3f(cos(ang), 0.8 * sin(ang), sin(ang + 1.1));
    let qa = vec3f(p.x * 2.35, p.y * 1.45 - 0.55 * p.x, p.z * 2.35) + drift;
    let w1 = fbm3dWith(qa * 0.78 + vec3f(1.7, -2.3, 0.9), 2, 2.02, 0.5);
    let w2 = fbm3dWith(qa * 0.78 + vec3f(-3.1, 1.4, 2.6), 2, 2.02, 0.5);
    let qWarped = qa + 0.85 * vec3f(w1, 0.6 * (w1 - w2), w2);
    let n = fbm3dWith(qWarped * 1.55, 3, 2.02, 0.5);
    let wisp = smoothstep(0.42, 0.72, 0.5 + 1.18 * n + 0.18 * (env - 0.5));
    return SIGMA_T_MAX * env * wisp;
}

fn sparseFogDensity(p: vec3f) -> f32 {
    return sparseFogDensityExact(p, frame.time) * SIGMA_SCALE;
}

// Conservative tight analytical majorant for a 0.30^3 brick around the animated curling strand envelopes.
fn sparseBrickMajorant(brick: vec3i) -> f32 {
    let brickSize = (VOL_MAX - VOL_MIN) / vec3f(BRICK_DIMS);
    let bMin = VOL_MIN + vec3f(brick) * brickSize;
    let bMax = bMin + brickSize;
    if (bMax.y < -0.65 || bMin.y > 1.45) { return 0.0; }
    if (bMin.x >= -0.82 && bMax.x <= 0.82) { return 0.0; }
    let ang = TAU * fract(frame.time / 3.0);
    let c = 0.5 * (bMin + bMax);

    let dBox1 = max(abs(c.xz - strandCenter1(c.y, ang)) - 0.5 * brickSize.xz - vec2f(0.052, 0.035), vec2f(0.0));
    let yMax1 = smoothstep(-0.60, -0.25, bMax.y) * (1.0 - smoothstep(1.05, 1.45, bMin.y));
    let envMax1 = (1.0 - smoothstep(0.03, 0.36, length(dBox1))) * yMax1;

    let dBox2 = max(abs(c.xz - strandCenter2(c.y, ang)) - 0.5 * brickSize.xz - vec2f(0.052, 0.035), vec2f(0.0));
    let yMax2 = smoothstep(-0.65, -0.30, bMax.y) * (1.0 - smoothstep(0.95, 1.35, bMin.y));
    let envMax2 = (1.0 - smoothstep(0.03, 0.36, length(dBox2))) * yMax2;

    let envMax = max(envMax1, envMax2);
    if (envMax <= 1e-6) { return 0.0; }
    return SIGMA_T_MAX * SIGMA_SCALE * envMax;
}

fn sparseBrickDensity(p: vec3f, brick: vec3i) -> f32 {
    return sparseFogDensity(p);
}

// Radial beam profile around the sun shaft axis passing through SHAFT_ORIGIN along -SUN_DIR.
fn sunShaftProfile(p: vec3f) -> f32 {
    let rel = p - SHAFT_ORIGIN;
    let axial = dot(rel, -SUN_DIR);
    let perp = rel + axial * SUN_DIR;
    let r = length(perp);
    let radial = 1.0 - smoothstep(0.10 * SHAFT_RADIUS, SHAFT_RADIUS, r);
    let entryFade = smoothstep(-1.45, -0.35, axial);
    let exitFade = 1.0 - smoothstep(VOL_MAX.x - 0.20, VOL_MAX.x + 0.55, p.x);
    return radial * radial * entryFade * exitFade;
}

// Ray intersection against the infinite sun shaft cylinder around (SHAFT_ORIGIN, -SUN_DIR).
fn shaftCylinderBounds(ro: vec3f, rd: vec3f) -> vec2f {
    let oc = ro - SHAFT_ORIGIN;
    let dPerp = rd - dot(rd, SUN_DIR) * SUN_DIR;
    let oPerp = oc - dot(oc, SUN_DIR) * SUN_DIR;
    let a = dot(dPerp, dPerp);
    if (a < 1e-8) { return vec2f(-1.0); }
    let b = dot(oPerp, dPerp);
    let c = dot(oPerp, oPerp) - SHAFT_RADIUS * SHAFT_RADIUS;
    let disc = b * b - a * c;
    if (disc <= 0.0) { return vec2f(-1.0); }
    let s = sqrt(disc);
    return vec2f((-b - s) / a, (-b + s) / a);
}

// Blue-noise IGN stratified uniform random sample in [0,1) for low-grain stochastic tracking.
fn stratifiedTrackSample(seed: vec2f, stepIdx: i32) -> f32 {
    let ign = interleavedGradientNoiseFrame(floor(seed), frame.index);
    let jitter = hash12(floor(seed * 0.25) + vec2f(f32(stepIdx), f32(frame.index % 64)));
    return fract(ign + f32(stepIdx) * 0.61803398875 + 0.35 * jitter);
}

// Deterministic fine-step quadrature reference for shadow or view transmittance.
fn traceQuadrature(ro: vec3f, rd: vec3f, tMax: f32, steps: i32, opticalDepth: ptr<function, f32>, evals: ptr<function, i32>) -> f32 {
    *opticalDepth = 0.0;
    *evals = 0;
    let span = volumeBoxBounds(ro, rd, VOL_MIN, VOL_MAX, tMax);
    if (span.y <= span.x) { return 1.0; }
    let nSteps = clamp(steps, 1, 256);
    let ds = (span.y - span.x) / f32(nSteps);
    var T = 1.0;
    let zero = min(frame.index, 0);
    for (var i = zero; i < 256; i++) {
        if (i >= nSteps) { break; }
        let t = span.x + (f32(i) + 0.5) * ds;
        let sigma = sparseFogDensity(ro + rd * t);
        T = quadratureStep(opticalDepth, sigma, ds);
        *evals += 1;
    }
    return T;
}

// Ratio tracking using a single global majorant (no empty-brick skipping).
fn traceNaiveRatio(ro: vec3f, rd: vec3f, tMax: f32, cap: i32, seed: vec2f,
                   evals: ptr<function, i32>, randomEvents: ptr<function, i32>, boundViolations: ptr<function, i32>, capExits: ptr<function, i32>) -> f32 {
    *evals = 0;
    *randomEvents = 0;
    *boundViolations = 0;
    *capExits = 0;
    let span = volumeBoxBounds(ro, rd, VOL_MIN, VOL_MAX, tMax);
    if (span.y <= span.x) { return 1.0; }
    let maj = max(SIGMA_T_MAX * SIGMA_SCALE, 1e-4);
    var t = span.x;
    var T = 1.0;
    let maxCap = clamp(cap, 1, 256);
    let zero = min(frame.index, 0);
    for (var i = zero; i < 256; i++) {
        if (i >= maxCap) {
            *capExits += 1;
            break;
        }
        let u = stratifiedTrackSample(seed, i);
        t += deltaTrackFreeFlight(maj, u);
        if (t >= span.y) { break; }
        let sigma = sparseFogDensity(ro + rd * t);
        *evals += 1;
        ratioTrackStep(&T, sigma, maj, randomEvents, boundViolations);
        if (T < 0.002) {
            T = 0.0;
            break;
        }
    }
    return T;
}

// Ratio tracking accelerated with 3D DDA traversal and per-brick majorants.
fn traceBrickRatio(ro: vec3f, rd: vec3f, tMax: f32, cap: i32, seed: vec2f,
                   evals: ptr<function, i32>, randomEvents: ptr<function, i32>, boundViolations: ptr<function, i32>, capExits: ptr<function, i32>, skippedBricks: ptr<function, i32>) -> f32 {
    *evals = 0;
    *randomEvents = 0;
    *boundViolations = 0;
    *capExits = 0;
    *skippedBricks = 0;
    let span = volumeBoxBounds(ro, rd, VOL_MIN, VOL_MAX, tMax);
    if (span.y <= span.x) { return 1.0; }

    var brick: vec3i;
    var stepDir: vec3i;
    var tNext: vec3f;
    var tDelta: vec3f;
    brickDdaInit(ro, rd, span.x, VOL_MIN, VOL_MAX, BRICK_DIMS, &brick, &stepDir, &tNext, &tDelta);

    var t = span.x;
    var T = 1.0;
    var budget = clamp(cap, 1, 256);
    let zero = min(frame.index, 0);
    for (var iter = zero; iter < 32; iter++) {
        if (!brickInBounds(brick, BRICK_DIMS) || t >= span.y) { break; }
        let tExit = min(brickDdaNextT(tNext), span.y);
        let maj = sparseBrickMajorant(brick);
        if (maj <= 1e-6) {
            *skippedBricks += 1;
            t = tExit;
        } else {
            for (var k = zero; k < 256; k++) {
                if (budget <= 0) {
                    *capExits += 1;
                    return T;
                }
                budget -= 1;
                let u = stratifiedTrackSample(seed, iter * 48 + k);
                t += deltaTrackFreeFlight(maj, u);
                if (t >= tExit) {
                    t = tExit;
                    break;
                }
                let sigma = sparseBrickDensity(ro + rd * t, brick);
                *evals += 1;
                ratioTrackStep(&T, sigma, maj, randomEvents, boundViolations);
                if (T < 0.002) { return 0.0; }
            }
        }
        brickDdaStep(&brick, stepDir, &tNext, tDelta);
    }
    return T;
}

fn estimateShadow(p: vec3f, seed: vec2f, mode: i32, cap: i32,
                  evals: ptr<function, i32>, randomEvents: ptr<function, i32>, boundViolations: ptr<function, i32>, capExits: ptr<function, i32>, skippedBricks: ptr<function, i32>) -> f32 {
    var e = 0;
    var r = 0;
    var b = 0;
    var c = 0;
    var s = 0;
    var T = 1.0;
    if (mode == 2) {
        var od = 0.0;
        T = traceQuadrature(p, SUN_DIR, 12.0, cap, &od, &e);
    } else if (mode == 1) {
        T = traceNaiveRatio(p, SUN_DIR, 12.0, cap, seed, &e, &r, &b, &c);
    } else {
        T = traceBrickRatio(p, SUN_DIR, 12.0, cap, seed, &e, &r, &b, &c, &s);
    }
    *evals += e;
    *randomEvents += r;
    *boundViolations += b;
    *capExits += c;
    *skippedBricks += s;
    return T;
}

fn renderScene(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let ro = vec3f(0.08, 0.52, 4.05);
    let cam = cameraMatrix(ro, vec3f(0.0, 0.22, 0.0), 0.0);
    let rd = cameraRay(cam, uv, 1.82);

    let mode = i32(floor(TRANSPORT_MODE + 0.5));
    let cap = clamp(i32(floor(WORK_CAP + 0.5)), 8, 256);
    let zero = min(frame.index, 0);

    // Deep twilight background with subtle directional sun scatter.
    let bgGrad = saturate(0.5 + 0.5 * rd.y);
    let sunGlow = pow(max(dot(rd, SUN_DIR), 0.0), 6.0);
    var col = mix(vec3f(0.015, 0.022, 0.036), vec3f(0.048, 0.068, 0.105), bgGrad)
             + vec3f(0.12, 0.08, 0.04) * sunGlow;
    let tFloor = iPlane(ro, rd, vec3f(0.0, 1.0, 0.0), -FLOOR_Y);
    var tSceneMax = 30.0;

    var evals = 0;
    var randomEvents = 0;
    var boundViolations = 0;
    var capExits = 0;
    var skippedBricks = 0;

    if (tFloor > 0.0) {
        tSceneMax = tFloor;
        let fp = ro + rd * tFloor;
        let distFade = slabTransmittance(0.022, tFloor);
        let fw = vec2f(tFloor * 0.005 / max(abs(rd.y), 0.12));
        let checker = filteredChecker(fp.xz / 0.30, fw);
        let gridLine = filteredGrid(fp.xz / 0.30, fw * 1.2, 14.0);
        var floorAlbedo = mix(vec3f(0.045, 0.052, 0.064), vec3f(0.075, 0.086, 0.102), checker);
        floorAlbedo = mix(floorAlbedo, vec3f(0.12, 0.14, 0.17), 0.35 * gridLine);
        let beam = sunShaftProfile(fp) * SHAFT_GAIN;
        var shadowT = 1.0;
        if (DEBUG_MODE != 5 && DEBUG_MODE != 6) {
            if (beam > 0.002) {
                var sSum = 0.0;
                for (var k = 0; k < 2; k++) {
                    sSum += estimateShadow(fp + vec3f(0.0, 0.01, 0.0), fragCoord + vec2f(37.0 + 19.0 * f32(k), 91.0 + 23.0 * f32(k)),
                                           mode, cap, &evals, &randomEvents, &boundViolations, &capExits, &skippedBricks);
                }
                shadowT = 0.5 * sSum;
            }
        }
        let floorDirect = SUN_COLOR * max(SUN_DIR.y, 0.0) * (0.06 + 3.2 * beam * shadowT);
        let floorAmbient = vec3f(0.10, 0.14, 0.21);
        col = mix(col, floorAlbedo * (floorDirect + floorAmbient), distFade);
    }

    let boxSpan = volumeBoxBounds(ro, rd, VOL_MIN, VOL_MAX, tSceneMax);
    var radiance = vec3f(0.0);
    var transmittance = vec3f(1.0);
    var viewOpticalDepth = 0.0;
    var tFogFirst = 1e9;
    var tFogLast = -1.0;

    if (boxSpan.y > boxSpan.x) {
        var brick: vec3i;
        var stepDir: vec3i;
        var tNext: vec3f;
        var tDelta: vec3f;
        brickDdaInit(ro, rd, boxSpan.x, VOL_MIN, VOL_MAX, BRICK_DIMS, &brick, &stepDir, &tNext, &tDelta);

        let mu = dot(rd, SUN_DIR);
        let phase = 4.0 * PI * phaseDualHG(mu, 0.72, -0.20, 0.78);
        let jitter = interleavedGradientNoiseFrame(floor(fragCoord), frame.index);
        var t = boxSpan.x;
        const DS: f32 = 0.05;

        for (var bIter = zero; bIter < 32; bIter++) {
            if (!brickInBounds(brick, BRICK_DIMS) || t >= boxSpan.y) { break; }
            let tExit = min(brickDdaNextT(tNext), boxSpan.y);
            let maj = sparseBrickMajorant(brick);
            if (maj <= 1e-6) {
                skippedBricks += 1;
                t = tExit;
            } else {
                var tCur = t + jitter * min(DS, 0.5 * (tExit - t));
                for (var sIter = zero; sIter < 12; sIter++) {
                    if (tCur >= tExit) { break; }
                    let stepLen = min(DS, tExit - tCur);
                    let tMid = tCur + 0.5 * stepLen;
                    let p = ro + rd * tMid;
                    let sigma = sparseBrickDensity(p, brick);
                    evals += 1;
                    if (DEBUG_MODE == 5 || DEBUG_MODE == 6) {
                        viewOpticalDepth += sigma * stepLen;
                    } else {
                        if (sigma > 0.001) {
                            tFogFirst = min(tFogFirst, tMid);
                            tFogLast = max(tFogLast, tMid);
                            viewOpticalDepth += sigma * stepLen;
                            let shaft = sunShaftProfile(p) * SHAFT_GAIN;
                            let fSeed = fragCoord + vec2f(f32(bIter * 29 + sIter * 7), 19.0);
                            var shadowT = estimateShadow(p, fSeed, mode, cap, &evals, &randomEvents, &boundViolations, &capExits, &skippedBricks);
                            if (mode != 2 && shaft > 0.05) {
                                shadowT = 0.5 * (shadowT + estimateShadow(p, fSeed + vec2f(17.0, 31.0),
                                                                          mode, cap, &evals, &randomEvents, &boundViolations, &capExits, &skippedBricks));
                            }
                            let sunTerm = SUN_COLOR * phase * (0.16 + 2.25 * shaft) * shadowT;
                            let ambientTerm = mix(vec3f(0.05, 0.08, 0.13), vec3f(0.15, 0.21, 0.30),
                                                   saturate((p.y - VOL_MIN.y) / (VOL_MAX.y - VOL_MIN.y)));
                            volumeStep(&radiance, &transmittance, vec3f(sigma), sigma * (sunTerm + ambientTerm), stepLen);
                            if (transmittance.x < 0.015) { break; }
                        }
                    }
                    tCur += stepLen;
                }
                t = tExit;
                if (transmittance.x < 0.015) { break; }
            }
            brickDdaStep(&brick, stepDir, &tNext, tDelta);
        }
    }

    if (DEBUG_MODE == 0) {
        // Decoupled smooth multi-substep crepuscular sun shaft across the beam cylinder (zero brick-grid lines).
        let cylSpan = shaftCylinderBounds(ro, rd);
        if (cylSpan.y > cylSpan.x) {
            let tB0 = max(cylSpan.x, 0.0);
            let tB1 = min(cylSpan.y, tSceneMax);
            if (tB1 > tB0) {
                const BEAM_STEPS: i32 = 8;
                let dsBeam = (tB1 - tB0) / f32(BEAM_STEPS);
                let beamJitter = interleavedGradientNoiseFrame(floor(fragCoord) + vec2f(11.0, 29.0), frame.index);
                let mu = dot(rd, SUN_DIR);
                let beamPhase = 4.0 * PI * phaseDualHG(mu, 0.72, -0.20, 0.78);
                var bE = 0;
                var bR = 0;
                var bB = 0;
                var bC = 0;
                var bS = 0;
                for (var k = zero; k < BEAM_STEPS; k++) {
                    let tb = tB0 + (f32(k) + 0.5 + 0.25 * (beamJitter - 0.5)) * dsBeam;
                    let pb = ro + rd * tb;
                    let shaft = sunShaftProfile(pb) * SHAFT_GAIN;
                    if (shaft > 0.004) {
                        let bSeed = fragCoord + vec2f(f32(k) * 23.0 + 71.0, 13.0);
                        let s0 = estimateShadow(pb, bSeed, mode, cap, &bE, &bR, &bB, &bC, &bS);
                        var s1: f32;
                        if (mode == 2) { s1 = s0; } else { s1 = estimateShadow(pb, bSeed + vec2f(17.0, 31.0), mode, cap, &bE, &bR, &bB, &bC, &bS); }
                        let beamShadow = 0.5 * (s0 + s1);
                        let viewT = select(1.0, mix(1.0, transmittance.x, smoothstep(tFogFirst, tFogLast, tb)), tFogLast > tFogFirst);
                        let airScatter = SUN_COLOR * (0.044 * shaft * beamShadow * (0.4 + 0.6 * beamPhase));
                        radiance += viewT * airScatter * dsBeam;
                    }
                }
            }
        }
    } else if (DEBUG_MODE == 4) {
        var heat = debugHeat(f32(evals) / 140.0);
        if (boundViolations > 0) { heat = vec3f(1.0, 0.0, 0.2); } else if (capExits > 0) { heat = mix(heat, vec3f(0.2, 0.9, 1.0), 0.55); }
        return heat;
    } else if (DEBUG_MODE == 5) {
        let opacity = 1.0 - exp(-viewOpticalDepth);
        let depthNorm = 1.0 - exp(-0.45 * viewOpticalDepth);
        var backdrop = mix(vec3f(0.03, 0.045, 0.07), vec3f(0.05, 0.08, 0.12), saturate(0.5 + 0.5 * rd.y));
        if (boxSpan.y > boxSpan.x) { backdrop += vec3f(0.03, 0.04, 0.06); }
        let odColor = mix(vec3f(0.08, 0.45, 0.78), vec3f(1.0, 0.88, 0.55), depthNorm);
        return mix(backdrop, odColor, opacity);
    } else if (DEBUG_MODE == 6) {
        let shaftHit = volumeBoxBounds(ro, rd, VOL_MIN, VOL_MAX, 30.0);
        if (shaftHit.y <= shaftHit.x) { return vec3f(0.04, 0.05, 0.08); }
        var odRef = 0.0;
        var eRef = 0;
        let tRef = traceQuadrature(ro, rd, 30.0, 64, &odRef, &eRef);
        var tEst = exp(-viewOpticalDepth);
        if (mode != 2) {
            var eEst = 0;
            var rEst = 0;
            var bEst = 0;
            var cEst = 0;
            var sEst = 0;
            if (mode == 1) { tEst = traceNaiveRatio(ro, rd, 30.0, cap, fragCoord + vec2f(3.0, 11.0), &eEst, &rEst, &bEst, &cEst); } else { tEst = traceBrickRatio(ro, rd, 30.0, cap, fragCoord + vec2f(3.0, 11.0), &eEst, &rEst, &bEst, &cEst, &sEst); }
            boundViolations += bEst;
            capExits += cEst;
        }
        let diff = abs(tEst - tRef);
        var vis = mix(vec3f(0.05, 0.07, 0.11), vec3f(0.95, 0.72, 0.15), saturate(diff * 8.0));
        if (boundViolations > 0) { vis = vec3f(1.0, 0.05, 0.15); }
        return vis;
    }

    return col * transmittance + radiance;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = renderScene(fragCoord);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(tonemapAgX(col * 1.15)) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
