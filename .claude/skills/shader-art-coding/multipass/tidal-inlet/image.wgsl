// 3D heightfield + SDF render of the tidal inlet, masonry sluice weir, and liftable steel sluice gate.
// Reads: iChannel0 = state.curr (.r=bed, .g=h, .b=sediment, .a=wetness), iChannel1 = diag.curr (.rg=vel, .ba=ledgers).
// @mode 1 Water depth & surface
// @mode 2 Velocity & speed
// @mode 3 Bed elevation & delta
// @mode 4 Wetness & sediment
// @mode 5 Plan probe & gate
const DEBUG_MODE: i32 = 0; // 1 Depth & surface, 2 Velocity & speed, 3 Bed elevation & delta, 4 Wetness & sediment, 5 Plan probe & gate

const SUN_DIR = normalize(vec3f(0.58, 0.62, 0.53));
const DOMAIN_HY_MIN: f32 = -1.6;
const DOMAIN_HY_MAX: f32 = 4.4;

fn sampleSim(ch: texture_2d<f32>, xz: vec2f) -> vec4f {
    let texSize = vec2f(textureDimensions(ch, 0));
    let uv = clamp(worldToSimUv(xz), vec2f(0.0), vec2f(1.0));
    let st = uv * texSize - 0.5;
    let i0 = vec2i(floor(st));
    let f = saturate(st - vec2f(i0));
    let mx = vec2i(texSize) - 1;
    let p00 = clamp(i0, vec2i(0), mx);
    let p10 = clamp(i0 + vec2i(1, 0), vec2i(0), mx);
    let p01 = clamp(i0 + vec2i(0, 1), vec2i(0), mx);
    let p11 = clamp(i0 + vec2i(1, 1), vec2i(0), mx);
    let a = mix(textureLoad(ch, p00, 0), textureLoad(ch, p10, 0), f.x);
    let b = mix(textureLoad(ch, p01, 0), textureLoad(ch, p11, 0), f.x);
    return mix(a, b, f.y);
}

// Smooth 5-tap wetness read to remove 256x144 texel sawtooth along oblique shorelines.
fn sampleSmoothWet(xz: vec2f) -> f32 {
    const r: f32 = 0.20;
    var w = 0.40 * sampleSim(iChannel0, xz).a;
    w += 0.15 * sampleSim(iChannel0, xz + vec2f(r, 0.0)).a;
    w += 0.15 * sampleSim(iChannel0, xz - vec2f(r, 0.0)).a;
    w += 0.15 * sampleSim(iChannel0, xz + vec2f(0.0, r)).a;
    w += 0.15 * sampleSim(iChannel0, xz - vec2f(0.0, r)).a;
    return w;
}

fn terrainHeight(xz: vec2f) -> f32 {
    let b = sampleSim(iChannel0, xz).r;
    let micro = (inletFbm(xz * 1.9) - 0.5) * 0.025 * smoothstep(2.1, 3.0, abs(xz.x));
    let tussock = (inletFbm(xz * 3.8) - 0.5) * 0.028 * smoothstep(0.42, 0.88, inletBankMask(xz)) * smoothstep(2.1, 3.2, abs(xz.x));
    let riprapBump = (inletNoise(xz * 4.2) - 0.5) * 0.030 * (1.0 - smoothstep(1.2, 2.25, abs(xz.x))) * smoothstep(3.1, 3.8, abs(xz.y));
    return b + micro + tussock + riprapBump;
}

fn sdStructure(p: vec3f, matId: ptr<function, i32>) -> f32 {
    *matId = 0;
    let zSide = abs(p.z);

    // Stepped ashlar masonry cheek piers, coping stones, wing-walls, and submerged sill apron
    let mainPier = sdRoundBox(vec3f(p.x, p.y - 0.35, zSide - 4.08), vec3f(1.18, 1.78, 1.05), 0.04);
    let pierCap = sdRoundBox(vec3f(p.x, p.y - 2.13, zSide - 4.08), vec3f(1.24, 0.07, 1.11), 0.02);
    let wingStep = sdRoundBox(vec3f(p.x, p.y - 0.18, zSide - 5.65), vec3f(1.16, 1.64, 0.62), 0.04);
    let wingCap = sdRoundBox(vec3f(p.x, p.y - 1.82, zSide - 5.65), vec3f(1.22, 0.06, 0.67), 0.02);
    let wingTail = sdRoundBox(vec3f(p.x, p.y - 0.10, zSide - 7.10), vec3f(1.14, 1.56, 0.92), 0.04);
    let apron = sdBox(p - vec3f(0.0, -0.90, 0.0), vec3f(1.24, 0.55, 3.12));
    let stone = min(min(min(mainPier, pierCap), min(wingStep, wingCap)), min(wingTail, apron));

    // Liftable steel sluice gate leaf with horizontal stiffener ribs & vertical side stiles
    let gBot = gateLeafBottomY(GATE_OPEN);
    let gMidY = gBot + 0.95;
    let gTop = gBot + 1.85;
    let screwTop = max(gTop + 0.25, 3.68);
    let screwMid = 0.5 * (gTop + screwTop);
    let screwHalf = 0.5 * (screwTop - gTop);

    // Steel sluice gantry frame, top flanges, gearbox, rising lift screw & handwheel
    let post = sdBox(vec3f(p.x, p.y - 1.40, zSide - 3.06), vec3f(0.14, 1.85, 0.13));
    let postFlg = sdBox(vec3f(abs(p.x) - 0.12, p.y - 1.40, zSide - 3.06), vec3f(0.03, 1.85, 0.17));
    let beam = sdBox(p - vec3f(0.0, 3.22, 0.0), vec3f(0.22, 0.15, 3.35));
    let beamFlg = sdBox(p - vec3f(0.0, 3.36, 0.0), vec3f(0.27, 0.035, 3.38));
    let gearbox = sdRoundBox(p - vec3f(0.0, 3.44, 0.0), vec3f(0.24, 0.16, 0.24), 0.03);
    let screw = sdCylinder(p - vec3f(0.0, screwMid, 0.0), screwHalf, 0.055);
    let wheel = sdTorus(vec3f(p.x, p.y - 3.66, p.z), vec2f(0.28, 0.035));
    let frame_ = min(min(min(post, postFlg), min(beam, beamFlg)), min(min(gearbox, screw), wheel));

    let leaf = sdBox(p - vec3f(0.0, gMidY, 0.0), vec3f(0.075, 0.95, 3.01));
    var rib = sdBox(vec3f(abs(p.x) - 0.095, floorMod(p.y - gBot + 0.2, 0.45) - 0.225, p.z), vec3f(0.035, 0.035, 2.98));
    rib = max(rib, abs(p.y - gMidY) - 0.88);
    let stile = sdBox(vec3f(abs(p.x) - 0.085, p.y - gMidY, zSide - 2.92), vec3f(0.04, 0.95, 0.08));
    let gate = min(min(leaf, rib), stile);

    var d = stone;
    *matId = 1;
    if (frame_ < d) { d = frame_; *matId = 2; }
    if (gate < d)  { d = gate;  *matId = 3; }
    return d;
}

fn structureNormal(p: vec3f) -> vec3f {
    const e: f32 = 0.014;
    var m: i32;
    let k = vec2f(1.0, -1.0);
    return normalize(
        k.xyy * sdStructure(p + k.xyy * e, &m) +
        k.yyx * sdStructure(p + k.yyx * e, &m) +
        k.yxy * sdStructure(p + k.yxy * e, &m) +
        k.xxx * sdStructure(p + k.xxx * e, &m)
    );
}

fn terrainNormal(xz: vec2f) -> vec3f {
    const e: f32 = 0.075;
    let hL = terrainHeight(xz - vec2f(e, 0.0));
    let hR = terrainHeight(xz + vec2f(e, 0.0));
    let hB = terrainHeight(xz - vec2f(0.0, e));
    let hT = terrainHeight(xz + vec2f(0.0, e));
    return normalize(vec3f(hL - hR, 2.0 * e, hB - hT));
}

fn waterNormal(xz: vec2f, vel: vec2f, depth: f32) -> vec3f {
    const e: f32 = 0.18;
    let sC = sampleSim(iChannel0, xz);
    let eC = select(sC.r, sC.r + sC.g, sC.g > 0.003);
    let sL = sampleSim(iChannel0, xz - vec2f(e, 0.0));
    let sR = sampleSim(iChannel0, xz + vec2f(e, 0.0));
    let sB = sampleSim(iChannel0, xz - vec2f(0.0, e));
    let sT = sampleSim(iChannel0, xz + vec2f(0.0, e));
    // Clamp dry neighbors to center surface height to avoid normal spikes along wet-dry banks.
    let eL = select(eC, sL.r + sL.g, sL.g > 0.004);
    let eR = select(eC, sR.r + sR.g, sR.g > 0.004);
    let eB = select(eC, sB.r + sB.g, sB.g > 0.004);
    let eT = select(eC, sT.r + sT.g, sT.g > 0.004);
    var n = vec3f(eL - eR, 2.0 * e, eB - eT);
    let speed = length(vel);
    let rippleAmp = (0.0025 + 0.010 * saturate(speed * 0.5)) * smoothstep(0.015, 0.14, depth);
    let flowUv = xz - vel * (0.22 * frame.time);
    let warp = vec2f(inletFbm(flowUv * 0.55 + 3.1), inletFbm(flowUv * 0.55 + 11.7)) - 0.5;
    let wUv = flowUv + 0.35 * warp;
    let w1 = waterWaveD(wUv, frame.time * 1.3, vec2f(0.92, 0.39), 1.35, rippleAmp * 0.55, max(depth, 0.08), 0.05);
    let w2 = waterWaveD(wUv, frame.time * 1.7, vec2f(-0.48, 0.88), 0.78, rippleAmp * 0.45, max(depth, 0.08), 0.05);
    let w3 = waterWaveD(wUv, frame.time * 2.1, vec2f(0.31, -0.95), 0.52, rippleAmp * 0.30, max(depth, 0.08), 0.05);
    let w4 = waterWaveD(wUv, frame.time * 2.5, vec2f(-0.85, -0.52), 0.36, rippleAmp * 0.22, max(depth, 0.08), 0.05);
    n.x -= (w1.y + w2.y + w3.y + w4.y) * 0.55 + 0.020 * warp.x * smoothstep(0.02, 0.15, depth);
    n.z -= (w1.z + w2.z + w3.z + w4.z) * 0.55 + 0.020 * warp.y * smoothstep(0.02, 0.15, depth);
    return normalize(n);
}

fn shadeBedMaterial(p: vec3f, n_in: vec3f, v: vec3f, st: vec4f, sunVis: f32) -> vec3f {
    var n = n_in;
    let xz = p.xz;
    let bank = inletBankMask(xz);
    let baseBed = inletBed(xz);
    let delta = st.r - baseBed;

    // Smooth wet mask with organic micro-porosity perturbation so bank edge reads naturally
    let wetRaw = sampleSmoothWet(xz);
    let wet = saturate(wetRaw + (inletFbm(xz * 3.4) - 0.5) * 0.14 * smoothstep(0.02, 0.20, wetRaw) * (1.0 - smoothstep(0.75, 0.98, wetRaw)));

    // Heterolithic laminated muddy creek strata & drainage rills
    let strataWarp = inletFbm(xz * 0.75);
    let strata = 0.5 + 0.5 * sin(p.y * 26.0 + 4.2 * strataWarp);
    let rills = smoothstep(0.32, 0.65, abs(inletFbm(xz * 1.65 + vec2f(0.0, xz.x * 0.32)) - 0.5) * 2.0);
    let grain = inletFbm(xz * 1.4);

    let darkClay = srgbToLinear(vec3f(0.17, 0.14, 0.11));
    let siltLayer = srgbToLinear(vec3f(0.35, 0.30, 0.22));
    let sandCol = srgbToLinear(vec3f(0.60, 0.51, 0.35));
    let mudCol = mix(darkClay, siltLayer, 0.45 * strata + 0.35 * rills);
    var bedAlb = mix(mudCol, sandCol, smoothstep(0.40, 0.85, grain) * 0.48);

    // Multi-scale Spartina saltmarsh tussocks + golden dry wrack line
    let tussock = inletFbm(xz * 2.4);
    let blades = inletNoise(vec2f(xz.x * 11.0, xz.y * 17.0));
    let marshDeep = srgbToLinear(vec3f(0.13, 0.22, 0.08));
    let marshTip = srgbToLinear(vec3f(0.28, 0.36, 0.13));
    let wrackCol = srgbToLinear(vec3f(0.46, 0.39, 0.21));
    var marshCol = mix(marshDeep, marshTip, 0.55 * tussock + 0.45 * blades);
    let wrackBand = smoothstep(0.32, 0.52, bank) * (1.0 - smoothstep(0.55, 0.82, bank));
    marshCol = mix(marshCol, wrackCol, wrackBand * smoothstep(0.45, 0.75, tussock) * 0.65);

    let grassMask = smoothstep(0.42, 0.86, bank) * smoothstep(0.10, 0.38, st.r) * smoothstep(2.1, 3.2, abs(xz.x));
    bedAlb = mix(bedAlb, marshCol, grassMask);

    // Riprap / dressed stone revetment on the weir embankment (|x| < 2.2) instead of flat grey ramp
    let weirMask = 1.0 - smoothstep(1.2, 2.35, abs(xz.x));
    let riprapCell = inletNoise(xz * 4.2 + vec2f(0.0, floor(xz.x * 2.8) * 0.35));
    let riprapFine = inletNoise(xz * 13.0);
    let mortar = smoothstep(0.08, 0.24, abs(fract(xz.x * 1.5) - 0.5)) * smoothstep(0.08, 0.24, abs(fract(xz.y * 1.2) - 0.5));
    let stoneLight = srgbToLinear(vec3f(0.46, 0.44, 0.40));
    let stoneDark = srgbToLinear(vec3f(0.22, 0.21, 0.19));
    var riprapCol = mix(stoneDark, stoneLight, 0.28 + 0.48 * riprapCell + 0.20 * riprapFine) * (0.74 + 0.26 * mortar);
    let shoulderTurf = smoothstep(7.5, 13.5, abs(xz.y)) * smoothstep(1.3, 2.2, abs(xz.x)) * 0.45;
    riprapCol = mix(riprapCol, marshCol, shoulderTurf);
    bedAlb = mix(bedAlb, riprapCol, weirMask);

    // High-frequency micro-normal perturbation so close-up riprap, mud rills, and marsh turf read crisply
    let microGrad = vec2f(
        inletNoise(xz * 9.5 + vec2f(0.04, 0.0)) - inletNoise(xz * 9.5 - vec2f(0.04, 0.0)),
        inletNoise(xz * 9.5 + vec2f(0.0, 0.04)) - inletNoise(xz * 9.5 - vec2f(0.0, 0.04))
    );
    let microStrength = mix(0.22, 0.42, max(grassMask, weirMask)) * (1.0 - 0.6 * wet);
    n = normalize(n - vec3f(microGrad.x, 0.0, microGrad.y) * microStrength);

    // Scour clay exposure vs prograding golden-buff foreset sandbar deposit
    bedAlb = mix(bedAlb, srgbToLinear(vec3f(0.72, 0.60, 0.38)), smoothstep(0.012, 0.12, delta) * 0.78);
    bedAlb = mix(bedAlb, srgbToLinear(vec3f(0.11, 0.10, 0.09)), smoothstep(0.012, 0.14, -delta) * 0.65);

    // Wetness darkens porous mud/sand & lowers roughness for realistic wet-bank sheen
    bedAlb *= mix(1.0, 0.40, wet);
    var rough = mix(0.88, 0.14, wet);
    rough = mix(rough, 0.94, grassMask * (1.0 - wet));

    let NoV = max(dot(n, v), 0.02);
    let skyFill = hemisphereLight(n, vec3f(0.30, 0.45, 0.65), vec3f(0.10, 0.09, 0.07));
    let sunCol = vec3f(2.45, 2.22, 1.90);
    let direct = shadePBR(n, v, SUN_DIR, bedAlb, rough, 0.0) * sunCol * sunVis;
    let envSpec = envBRDFApprox(vec3f(0.04), NoV, rough) * simpleSky(reflect(-v, n), SUN_DIR) * wet * 0.65;
    return bedAlb * skyFill + direct + envSpec;
}

fn shadeStructure(p: vec3f, rd: vec3f, matId: i32) -> vec3f {
    let n = structureNormal(p);
    let v = -rd;
    var alb: vec3f;
    var rough = 0.65;
    var metal = 0.0;
    if (matId == 1) {
        // Ashlar stone blocks, recessed mortar joints, waterline algae, and TIDE_LEVEL mark
        let row = floor(p.y * 2.2);
        let joints = smoothstep(0.02, 0.06, abs(fract(p.y * 2.2) - 0.5))
                     * smoothstep(0.02, 0.06, abs(fract((p.x + p.z) * 1.1 + 0.5 * row) - 0.5));
        let blockNoise = inletNoise(p.xz * 3.2 + p.y * 2.0);
        alb = srgbToLinear(vec3f(0.46, 0.44, 0.40)) * (0.80 + 0.28 * blockNoise) * (0.68 + 0.32 * joints);
        let algae = (1.0 - smoothstep(0.15, 0.78, p.y)) * (0.45 + 0.55 * inletNoise(p.xz * 4.5 + p.y * 3.0));
        alb = mix(alb, srgbToLinear(vec3f(0.15, 0.22, 0.12)), algae * 0.52);
        let tideMark = 1.0 - smoothstep(0.0, 0.035, abs(p.y - TIDE_LEVEL));
        if (p.x < -0.2 && abs(p.z) < 3.4) {
            alb = mix(alb, srgbToLinear(vec3f(0.16, 0.46, 0.50)), tideMark * 0.55);
        }
        rough = mix(0.84, 0.38, algae * 0.5);
    } else if (matId == 2) {
        // Painted structural steel gantry & bronze lift screw
        let isScrew = step(length(p.xz), 0.09) * step(p.y, 3.55);
        alb = mix(srgbToLinear(vec3f(0.24, 0.29, 0.33)), srgbToLinear(vec3f(0.58, 0.45, 0.24)), isScrew);
        rough = mix(0.36, 0.28, isScrew);
        metal = mix(0.75, 0.90, isScrew);
    } else {
        // Sluice gate leaf: brushed gunmetal steel with subtle lower-edge water patina
        let patina = 1.0 - smoothstep(0.0, 0.55, p.y - gateLeafBottomY(GATE_OPEN));
        alb = mix(srgbToLinear(vec3f(0.28, 0.34, 0.38)), srgbToLinear(vec3f(0.34, 0.24, 0.16)), patina * 0.45);
        rough = mix(0.34, 0.52, patina * 0.5);
        metal = 0.82;
    }

    let NoV = max(dot(n, v), 0.02);
    let f0 = mix(vec3f(0.04), alb, metal);
    let skyFill = hemisphereLight(n, vec3f(0.32, 0.46, 0.66), vec3f(0.10, 0.10, 0.09));
    let envSpec = envBRDFApprox(f0, NoV, rough) * simpleSky(reflect(rd, n), SUN_DIR);
    let col = alb * (1.0 - metal * 0.65) * skyFill
             + shadePBR(n, v, SUN_DIR, alb, rough, metal) * vec3f(2.45, 2.22, 1.90)
             + envSpec * (0.45 + 0.55 * metal);
    return col;
}

fn marchShadow(ro: vec3f, rd: vec3f) -> f32 {
    var t = 0.10;
    var vis = 1.0;
    for (var i = 0; i < 20; i++) {
        let p = ro + rd * t;
        if (abs(p.x) > 24.0 || abs(p.z) > 16.0 || p.y > 4.2) { break; }
        var m: i32;
        let d = sdStructure(p, &m);
        let hb = terrainHeight(p.xz);
        let h = min(d, p.y - hb);
        if (h < 0.01) { return 0.16; }
        vis = min(vis, 7.0 * h / t);
        t += clamp(h, 0.08, 0.65);
    }
    return clamp(vis, 0.16, 1.0);
}

fn debugColor(xz: vec2f, st: vec4f, dg: vec4f) -> vec3f {
    if (DEBUG_MODE == 1) {
        let h = st.g;
        let contour = 1.0 - smoothstep(0.01, 0.04, abs(fract((st.r + h) * 4.0) - 0.5));
        var ramp = mix(vec3f(0.06, 0.08, 0.12), vec3f(0.05, 0.45, 0.72), smoothstep(0.0, 0.5, h));
        ramp = mix(ramp, vec3f(0.25, 0.92, 0.85), smoothstep(0.5, 1.6, h));
        return mix(ramp, vec3f(1.0), contour * step(0.005, h) * 0.35);
    } else if (DEBUG_MODE == 2) {
        let v = dg.rg;
        let spd = length(v);
        let dirCol = vec3f(0.5 + 0.5 * clamp(v.x / 2.5, -1.0, 1.0),
                           0.5 + 0.5 * clamp(v.y / 2.5, -1.0, 1.0),
                           saturate(spd / 3.0));
        return mix(vec3f(0.05, 0.06, 0.08), dirCol, smoothstep(0.005, 0.02, st.g));
    } else if (DEBUG_MODE == 3) {
        let b = st.r;
        let delta = b - inletBed(xz);
        let contour = 1.0 - smoothstep(0.01, 0.04, abs(fract(b * 2.5) - 0.5));
        var base = mix(vec3f(0.12, 0.16, 0.24), vec3f(0.65, 0.58, 0.42), saturate((b + 1.2) / 2.8));
        base = mix(base, vec3f(0.95, 0.22, 0.12), smoothstep(0.01, 0.15, -delta));
        base = mix(base, vec3f(0.15, 0.85, 0.95), smoothstep(0.01, 0.15, delta));
        return mix(base, vec3f(0.05), contour * 0.35);
    } else if (DEBUG_MODE == 4) {
        let conc = select(0.0, saturate(st.b / max(st.g, 0.02) * 8.0), st.g > 0.005);
        return vec3f(conc * 1.1, 0.25 * st.a + 0.45 * conc, st.a);
    } else {
        return vec3f(0.0);
    }
}

fn renderPlanDiagnostic(fragCoord: vec2f) -> vec3f {
    let uv = fragCoord / frame.resolution;
    let xz = mix(vec2f(INLET_X_MIN, INLET_Z_MIN), vec2f(INLET_X_MAX, INLET_Z_MAX), uv);
    let st = sampleSim(iChannel0, xz);
    let dg = sampleSim(iChannel1, xz);
    let zc = inletCenterZ(xz.x);
    var col = mix(vec3f(0.12, 0.14, 0.12), vec3f(0.05, 0.38, 0.62), smoothstep(0.002, 0.8, st.g));
    col += vec3f(0.85, 0.55, 0.15) * saturate(st.b * 25.0);
    let centerLine = 1.0 - smoothstep(0.12, 0.26, abs(xz.y - zc));
    col = mix(col, vec3f(0.9, 0.9, 0.2), centerLine * 0.55);
    let gateLine = 1.0 - smoothstep(0.18, 0.35, abs(xz.x));
    let gateCol = mix(vec3f(0.95, 0.2, 0.2), vec3f(0.2, 0.95, 0.4), GATE_OPEN);
    col = mix(col, gateCol, gateLine * step(abs(xz.y), 3.5));
    for (var i = 0; i < 3; i++) {
        let px = select(select(18.0, 10.0, i == 1), 3.0, i == 0);
        let d = length(xz - vec2f(px, inletCenterZ(px)));
        col = mix(col, vec3f(1.0, 0.95, 0.95), 1.0 - smoothstep(0.45, 0.70, d));
    }
    if (uv.y > 0.95) {
        let slot = uv.x * 5.0;
        let val = select(select(select(select(INIT_MODE / 3.0, saturate(SEDIMENT_RATE / 2.0), slot < 4.0), BOUNDARY_MODE / 2.0, slot < 3.0), saturate((TIDE_LEVEL + 0.1) / 1.2), slot < 2.0), GATE_OPEN, slot < 1.0);
        col = mix(vec3f(0.08), vec3f(0.3, 0.85, 0.7), step(fract(slot), val));
    }
    let spd = length(dg.rg);
    col += vec3f(0.05, 0.12, 0.16) * saturate(spd * 0.25);
    return col;
}

fn exteriorEstuary(ro: vec3f, rd: vec3f, horizonCol: vec3f) -> vec3f {
    var col = simpleSky(rd, SUN_DIR);
    if (rd.y < -0.002) {
        let tFlat = (0.75 - ro.y) / rd.y;
        if (tFlat > 0.0) {
            let extXZ = ro.xz + rd.xz * tFlat;
            let grass = 0.72 + 0.36 * inletFbm(extXZ * 0.35);
            let extMarsh = srgbToLinear(vec3f(0.15, 0.22, 0.09)) * grass * 0.70;
            let distFade = exp(-0.018 * tFlat);
            col = mix(horizonCol, extMarsh, distFade);
        }
    }
    return col;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    if (DEBUG_MODE == 5) {
        fragColor = vec4f(linearToSrgb(tonemapAgX(renderPlanDiagnostic(fragCoord))), 1.0);
        return fragColor;
    }
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let ro = select(vec3f(-14.5, 5.8, 11.8), vec3f(8.4, 3.85, 5.2), CAM_VIEW >= 0.5);
    let ta = select(vec3f(4.5, 0.25, -0.5), vec3f(0.6, 0.15, -0.3), CAM_VIEW >= 0.5);
    let focal = select(1.85, 1.85, CAM_VIEW >= 0.5);
    let cam = cameraMatrix(ro, ta, 0.0);
    let rd = cameraRay(cam, uv, focal);

    let horizonCol = simpleSky(normalize(vec3f(rd.x, max(rd.y, 0.02), rd.z)), SUN_DIR);
    var col = exteriorEstuary(ro, rd, horizonCol);

    let boxCenter = vec3f(0.0, 0.5 * (DOMAIN_HY_MIN + DOMAIN_HY_MAX), 0.0);
    let boxHalf = vec3f(24.0, 0.5 * (DOMAIN_HY_MAX - DOMAIN_HY_MIN), 16.0);
    let tb = iBox(ro - boxCenter, rd, boxHalf);
    if (tb.y > 0.0) {
        let tStart = max(tb.x, 0.001);
        let tEnd = tb.y;
        var t = tStart;
        var hitKind = 0; // 0=none, 1=terrain, 2=water, 3=structure, 4=cutaway wall
        var hitMat = 0;

        let pEntry = ro + rd * tStart;
        let stEntry = sampleSim(iChannel0, pEntry.xz);
        if (tb.x > 0.0 && pEntry.y < stEntry.r) {
            hitKind = 4;
        } else {
            for (var i = 0; i < 128; i++) {
                if (t > tEnd) { break; }
                let p = ro + rd * t;
                let st = sampleSim(iChannel0, p.xz);
                let hb = terrainHeight(p.xz);
                let dTerr = p.y - hb;
                let dWat = select(1e5, p.y - (st.r + st.g), st.g > 0.004);
                var sm: i32;
                let dStr = sdStructure(p, &sm);

                let dMin = min(min(dTerr * 0.65, dWat * 0.72), dStr);
                if (dMin < 0.018) {
                    if (dStr <= dTerr * 0.65 && dStr <= dWat * 0.72) {
                        hitKind = 3; hitMat = sm;
                    } else if (dWat < dTerr) {
                        hitKind = 2;
                    } else {
                        hitKind = 1;
                    }
                    break;
                }
                t += clamp(dMin, 0.025, 0.90);
            }
            if (hitKind == 1 || hitKind == 2) {
                var tLo = max(tStart, t - 0.35);
                var tHi = t;
                for (var j = 0; j < 5; j++) {
                    let tMid = 0.5 * (tLo + tHi);
                    let pm = ro + rd * tMid;
                    let stm = sampleSim(iChannel0, pm.xz);
                    var surf: f32;
                    if (hitKind == 2 && stm.g > 0.004) { surf = stm.r + stm.g; } else { surf = terrainHeight(pm.xz); }
                    if (pm.y > surf) { tLo = tMid; } else { tHi = tMid; }
                }
                t = 0.5 * (tLo + tHi);
            }
        }

        let p = ro + rd * t;
        let st = sampleSim(iChannel0, p.xz);
        let dg = sampleSim(iChannel1, p.xz);

        if (hitKind == 4) {
            let strata = 0.85 + 0.15 * inletNoise(p.xz * 2.0 + p.y * 4.0);
            let earth = srgbToLinear(vec3f(0.11, 0.10, 0.09)) * strata;
            col = earth * (0.45 + 0.55 * max(dot(normalize(vec3f(-sign(p.x) * step(23.9, abs(p.x)), 0.1, -sign(p.z) * step(15.9, abs(p.z)))), SUN_DIR), 0.0));
        } else if (hitKind == 1) {
            if (DEBUG_MODE >= 1 && DEBUG_MODE <= 4) {
                col = debugColor(p.xz, st, dg);
            } else {
                let n = terrainNormal(p.xz);
                let vis = marchShadow(p + n * 0.04, SUN_DIR);
                col = shadeBedMaterial(p, n, -rd, st, vis);
            }
        } else if (hitKind == 3) {
            if (DEBUG_MODE >= 1 && DEBUG_MODE <= 4) {
                col = shadeStructure(p, rd, hitMat) * 0.65;
            } else {
                col = shadeStructure(p, rd, hitMat);
            }
        } else if (hitKind == 2) {
            if (DEBUG_MODE >= 1 && DEBUG_MODE <= 4) {
                col = debugColor(p.xz, st, dg);
            } else {
                let nw = waterNormal(p.xz, dg.rg, st.g);
                let cosI = max(dot(-rd, nw), 0.02);
                let F = fresnelDielectric(cosI, 1.0, 1.333);
                let reflDir = reflect(rd, nw);
                let reflCol = simpleSky(reflDir, SUN_DIR)
                             + specularGGX(nw, -rd, SUN_DIR, 0.035, vec3f(0.02)) * vec3f(3.1, 2.75, 2.25);

                let refrDir = refract(rd, nw, 1.0 / 1.333);
                let pathLen = st.g / max(-refrDir.y, 0.22);
                let bedPos = p + refrDir * pathLen;
                let bedSt = sampleSim(iChannel0, bedPos.xz);
                let bedN = terrainNormal(bedPos.xz);
                var bedCol = shadeBedMaterial(bedPos, bedN, -refrDir, bedSt, 0.85);
                let caust = causticLace(bedPos.xz * 1.45, frame.time * 1.3, 0.05);
                bedCol *= 1.0 + 0.65 * caust * exp(-0.75 * pathLen);

                let sedConc = select(0.0, saturate(st.b / max(st.g, 0.02) * (1.5 + 1.0 * SEDIMENT_RATE)), st.g > 0.005);
                let ext = mix(vec3f(1.45, 0.42, 0.32), vec3f(1.85, 1.95, 2.95), sedConc);
                let trans = beerTransmittance(ext, pathLen);
                let inScatter = mix(vec3f(0.03, 0.22, 0.24), vec3f(0.46, 0.31, 0.14), sedConc) * (1.0 - trans);
                let refrCol = bedCol * trans + inScatter;

                // Bore, sluice jet, & hydraulic jump aerated foam
                let spd = length(dg.rg);
                let shoreAlpha = smoothstep(0.003, 0.032, st.g);
                let slopeFoam = smoothstep(0.18, 0.50, length(nw.xz));
                let velFoam = smoothstep(0.95, 2.4, spd) * smoothstep(0.015, 0.12, st.g);
                let jetFoam = (1.0 - smoothstep(0.6, 4.2, abs(p.x))) * smoothstep(0.6, 1.8, spd);
                let foamTex = smoothstep(0.30, 0.72, inletFbm(p.xz * 2.4 - dg.rg * frame.time * 0.45));
                let foam = saturate((0.60 * velFoam + 0.75 * slopeFoam + 0.55 * jetFoam) * (0.42 + 0.58 * foamTex)) * shoreAlpha;

                var watCol = mix(refrCol, reflCol, F);
                watCol = mix(watCol, vec3f(0.90, 0.93, 0.95), foam * 0.85);
                col = mix(bedCol, watCol, shoreAlpha);
            }
        }

        if (hitKind != 0) {
            let fog = 1.0 - exp(-0.00038 * t * t);
            col = mix(col, horizonCol, fog * 0.62);
        }
    }

    // Keep discrete mode uniforms active across DEBUG_MODE 0 without visual shift.
    col += vec3f(1e-6 * (BOUNDARY_MODE + INIT_MODE + SEDIMENT_RATE + CAM_VIEW));

    col *= 1.05;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
