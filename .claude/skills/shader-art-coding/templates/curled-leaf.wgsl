// Relightable transfer for a curled botanical leaf with rolled margins, 3-tier sculpted venation,
// self-shadowing, chlorophyll green crease bounce, and thin-leaf front/back translucent transmission.
// @render time=1.2
// @variant DEBUG_MODE=1
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=6
// @mode 1 Direct-only
// @mode 2 Indirect-only (bounce + trans)
// @mode 3 Reference (multi-ray)
// @mode 4 Analytic SH-L2
// @mode 5 Normals & veins
// @mode 6 Bounce & SH diagnostic
// @knob LAMP_ANGLE -3.15 3.15 0.05 Lamp angle
// @knob LAMP_POWER 0.5 5 0.1 Lamp intensity
// @knob CAMERA_ARC -3.12 3.12 0.04 Camera orbit
const DEBUG_MODE: i32 = 0; // 1 direct-only, 2 indirect-only, 3 reference, 4 coarse proxy, 5 order-3 SH, 6 error heatmap

const LAMP_ANGLE: f32 = 0.0;
const LAMP_POWER: f32 = 2.2;
const CAMERA_ARC: f32 = 0.72;
const SH_WINDOW: f32 = 1.0;

// ---- Canonical curled-leaf geometry & optics (Detailing Loop 03 shared contract) ----

fn leafXMid(u: f32) -> f32 {
    return 0.035 * sin(u * PI * 1.25 - 0.25);
}

fn leafYArch(u: f32) -> f32 {
    let du = u - 0.42;
    return -0.20 * du * du + 0.045 * sin(u * PI * 1.4);
}

fn leafHalfWidth(u: f32) -> f32 {
    let uc = saturate(u);
    let s = max(sin(pow(max(uc, 1e-6), 0.78) * PI), 0.0);
    return 0.48 * pow(s, 0.80) * (1.0 + 0.03 * sin(uc * 12.0));
}

fn leafCurlFactor(u: f32) -> f32 {
    return 0.58 + 0.42 * sin(saturate(u) * PI);
}

fn leafYFold(lx: f32, u: f32, v: f32) -> f32 {
    const rc: f32 = 0.048;
    let curl = leafCurlFactor(u);
    let ax = abs(lx);
    let q = abs(v);
    let roll = smoothstep(0.74, 1.0, q);
    let crease = 0.98 * (sqrt(lx * lx + rc * rc) - rc);
    let involute = 0.34 * pow(max(ax / 0.48, 1e-6), 2.7);
    let asym = 0.045 * (lx / 0.48) * smoothstep(0.0, 0.35, ax);
    let rimRoll = 0.042 * roll * roll * (1.0 - 0.35 * roll);
    let sgn = select(-1.0, 1.0, lx >= 0.0);
    let wave = 0.018 * sin(u * 13.0 + 0.7 * sgn) * v * v;
    return curl * (crease + involute + asym + rimRoll) + wave;
}

fn leafSheetY(xz: vec2f, u: ptr<function, f32>, v: ptr<function, f32>, inside: ptr<function, bool>) -> f32 {
    *u = saturate((xz.y + 0.80) / 1.60);
    let w = leafHalfWidth((*u));
    let lx = xz.x - leafXMid((*u));
    *v = clamp(lx / max(w, 1e-4), -1.0, 1.0);
    *inside = (xz.y >= -0.80) && (xz.y <= 0.80) && (abs(lx) <= w) && (w > 1e-4);
    return leafYArch((*u)) + leafYFold(lx, (*u), (*v));
}

fn leafPos(u: f32, v: f32) -> vec3f {
    let w = leafHalfWidth(u);
    let lx = v * w;
    return vec3f(leafXMid(u) + lx, leafYArch(u) + leafYFold(lx, u, v), -0.80 + 1.60 * u);
}

fn leafNormal(u: f32, v: f32) -> vec3f {
    const e: f32 = 1e-3;
    var du = leafPos(min(u + e, 1.0), v) - leafPos(max(u - e, 0.0), v);
    var dv = leafPos(u, min(v + e, 1.0)) - leafPos(u, max(v - e, -1.0));
    du *= inverseSqrt(max(dot(du, du), 1e-12));
    dv *= inverseSqrt(max(dot(dv, dv), 1e-12));
    let n = cross(du, dv);
    return n * inverseSqrt(max(dot(n, n), 1e-12));
}

// Fast venation & optics for indirect bounce rays and GPU baker (no Voronoi cell loops)
fn leafOpticsBounce(u: f32, v: f32, rhoFront: ptr<function, vec3f>, rhoBack: ptr<function, vec3f>, tau: ptr<function, vec3f>) {
    let w = leafHalfWidth(u);
    let lx = v * w;
    let q = abs(v);
    let sgnV = select(-1.0, 1.0, v >= 0.0);
    let bladeEnv = smoothstep(0.02, 0.11, u) * (1.0 - smoothstep(0.89, 0.99, u));
    let midW = mix(0.032, 0.0065, pow(saturate(u), 0.85));
    let midrib = exp(-(lx * lx) / max(midW * midW, 1e-7)) * smoothstep(-0.01, 0.04, u) * (1.0 - smoothstep(0.94, 1.01, u));
    let archPhase = u * 11.0 - 0.92 * pow(max(q, 1e-5), 1.32) - 0.14 * sgnV;
    let secDist = abs(fract(archPhase) - 0.5);
    let secW = mix(0.056, 0.024, q);
    let secVein = exp(-(secDist * secDist) / max(secW * secW, 1e-7))
        * bladeEnv * smoothstep(0.03, 0.12, q) * (1.0 - smoothstep(0.84, 0.97, q));
    let rimBead = exp(-pow((1.0 - q) / 0.072, 2.0)) * smoothstep(0.01, 0.08, u) * (1.0 - smoothstep(0.94, 1.0, u));
    let veinMask = saturate(max(midrib, 0.68 * secVein));
    let veinOpt = clamp(midrib * 1.15 + secVein * 0.68 + rimBead * 0.32, 0.0, 1.45);
    let marginShade = 1.0 - 0.12 * smoothstep(0.62, 0.96, q);
    let mottle = 0.965 + 0.035 * sin(u * 23.0 + v * 17.0) * cos(u * 13.0 - v * 19.0);
    let tint = marginShade * mottle;
    let fBase = mix(vec3f(0.088, 0.39, 0.044), vec3f(0.22, 0.45, 0.082), veinMask);
    *rhoFront = mix(fBase, vec3f(0.15, 0.41, 0.062), 0.32 * rimBead) * tint;
    let bBase = mix(vec3f(0.15, 0.39, 0.105), vec3f(0.25, 0.46, 0.135), veinMask);
    *rhoBack = mix(bBase, vec3f(0.19, 0.41, 0.095), 0.28 * rimBead) * tint;
    *tau = leafBeerTransmittance(vec3f(0.17, 0.44, 0.042), vec3f(2.1, 1.55, 2.7), veinOpt);
}

// Smooth macro/meso vein + C-infinity bullate pillow + rolled rim height (zero Voronoi; cheap to differentiate)
fn leafMacroRelief(u: f32, v: f32, isFront: bool, midrib: ptr<function, f32>, secVein: ptr<function, f32>, loopVein: ptr<function, f32>, rimBead: ptr<function, f32>) -> f32 {
    let w = leafHalfWidth(u);
    let lx = v * w;
    let q = abs(v);
    let sgnV = select(-1.0, 1.0, v >= 0.0);
    let bladeEnv = smoothstep(0.02, 0.11, u) * (1.0 - smoothstep(0.89, 0.99, u));

    let midW = mix(0.032, 0.0065, pow(saturate(u), 0.85));
    *midrib = exp(-(lx * lx) / max(midW * midW, 1e-7)) * smoothstep(-0.01, 0.04, u) * (1.0 - smoothstep(0.94, 1.01, u));
    let dGroove = abs(lx) - midW * 1.18;
    let midGroove = exp(-(dGroove * dGroove) / max(0.30 * midW * midW, 1e-7)) * bladeEnv;

    let archPhase = u * 11.0 - 0.92 * pow(max(q, 1e-5), 1.32) - 0.14 * sgnV;
    let fPhase = fract(archPhase);
    let secDist = abs(fPhase - 0.5);
    let secW = mix(0.056, 0.024, q);
    let secEnv = bladeEnv * smoothstep(0.03, 0.12, q) * (1.0 - smoothstep(0.84, 0.97, q));
    *secVein = exp(-(secDist * secDist) / max(secW * secW, 1e-7)) * secEnv;
    let loopDist = abs(q - 0.86 - 0.018 * sin(archPhase * TAU));
    *loopVein = exp(-(loopDist * loopDist) / 0.00075) * bladeEnv * 0.24;
    let pillow = (0.5 + 0.5 * cos(fPhase * TAU)) * secEnv;

    *rimBead = exp(-pow((1.0 - q) / 0.072, 2.0)) * smoothstep(0.01, 0.08, u) * (1.0 - smoothstep(0.94, 1.0, u));
    let rimTuck = exp(-pow((q - 0.885) / 0.042, 2.0)) * bladeEnv;

    let hFront = 0.013 * (*midrib) - 0.0065 * midGroove + 0.0045 * pillow - 0.0040 * (*secVein) - 0.0012 * (*loopVein)
        + 0.0125 * (*rimBead) - 0.0030 * rimTuck;
    let hBack = 0.022 * (*midrib) + 0.0075 * (*secVein) + 0.0020 * (*loopVein) - 0.0020 * pillow + 0.010 * (*rimBead);
    return select(hBack, hFront, isFront);
}

// Primary-hit 3-tier botanical optics + single-pass Voronoi tertiary/areole gradient (1 Voronoi call per tier)
fn leafOpticsPrimary(u: f32, v: f32, isFront: bool,
                     rhoFront: ptr<function, vec3f>, rhoBack: ptr<function, vec3f>, tau: ptr<function, vec3f>, veinMask: ptr<function, f32>, rimMask: ptr<function, f32>, hMacro: ptr<function, f32>, areoleGrad: ptr<function, vec2f>
) {
    var midrib: f32;
    var secVein: f32;
    var loopVein: f32;
    var rimBead: f32;
    *hMacro = leafMacroRelief(u, v, isFront, &midrib, &secVein, &loopVein, &rimBead);
    let q = abs(v);
    let bladeEnv = smoothstep(0.02, 0.11, u) * (1.0 - smoothstep(0.89, 0.99, u));
    let tertEnv = bladeEnv * smoothstep(0.05, 0.16, q) * (1.0 - smoothstep(0.86, 0.98, q));

    // Single voronoiBorder call per tier returns both edge distance (.x) and cell center vector (.yz)
    let c1 = voronoiBorder(vec2f(u * 26.0, v * 15.0 + 0.35 * sin(u * 9.0)), 0.85);
    let c2 = voronoiBorder(vec2f(u * 52.0 + 3.7, v * 30.0 - 2.1), 0.80);
    let tertVein = (1.0 - smoothstep(0.0, 0.095, c1.x)) * tertEnv;
    let areoleVein = (1.0 - smoothstep(0.0, 0.085, c2.x)) * tertEnv * 0.38;
    // Analytic micro-dome tilt directly from cell vector c1.yz (zero extra Voronoi calls!)
    *areoleGrad = c1.yz * (smoothstep(0.02, 0.25, c1.x) * (1.0 - smoothstep(0.30, 0.70, c1.x)) * tertEnv * select(-0.04, 0.085, isFront));

    *veinMask = saturate(max(midrib, max(0.68 * secVein, loopVein)));
    *rimMask = rimBead;
    let veinOpt = clamp(midrib * 1.15 + secVein * 0.68 + loopVein * 0.38 + tertVein * 0.30 + areoleVein * 0.16 + rimBead * 0.32, 0.0, 1.45);

    let marginShade = 1.0 - 0.12 * smoothstep(0.62, 0.96, q);
    let mottle = 0.965 + 0.035 * sin(u * 23.0 + v * 17.0) * cos(u * 13.0 - v * 19.0);
    let micro = 0.975 + 0.025 * gradientNoise2d(vec2f(u * 24.0, v * 16.0));
    let tint = marginShade * mottle * micro;

    var fBase = mix(vec3f(0.088, 0.39, 0.044), vec3f(0.22, 0.45, 0.082), (*veinMask));
    fBase = mix(fBase, vec3f(0.15, 0.41, 0.062), 0.32 * rimBead);
    *rhoFront = fBase * tint;

    var bBase = mix(vec3f(0.15, 0.39, 0.105), vec3f(0.25, 0.46, 0.135), (*veinMask));
    bBase = mix(bBase, vec3f(0.19, 0.41, 0.095), 0.28 * rimBead);
    *rhoBack = bBase * tint;

    *tau = leafBeerTransmittance(vec3f(0.17, 0.44, 0.042), vec3f(2.1, 1.55, 2.7), veinOpt);
}

// ---- Exact AABB-bounded ray-sheet intersection + bisection ----

fn leafAABB(ro: vec3f, rd: vec3f) -> vec2f {
    let inv = 1.0 / (rd + vec3f(abs(rd) < vec3f(1e-7)) * 1e-7);
    let t0 = (vec3f(-0.56, -0.18, -0.81) - ro) * inv;
    let t1 = (vec3f(0.59, 0.92, 0.81) - ro) * inv;
    let tsm = min(t0, t1);
    let tbg = max(t0, t1);
    return vec2f(max(max(tsm.x, tsm.y), tsm.z), min(min(tbg.x, tbg.y), tbg.z));
}

fn intersectLeaf(ro: vec3f, rd: vec3f, tMin: f32, steps: i32, tHit: ptr<function, f32>, uHit: ptr<function, f32>, vHit: ptr<function, f32>, isFront: ptr<function, bool>) -> bool {
    let box = leafAABB(ro, rd);
    let tStart = max(box.x, tMin);
    if (box.y <= tStart + 1e-5) { return false; }
    let dt = (box.y - tStart) / f32(steps);
    var u0: f32;
    var v0: f32;
    var ins0: bool;
    let pPrev = ro + rd * tStart;
    var gPrev = pPrev.y - leafSheetY(pPrev.xz, &u0, &v0, &ins0);
    var tPrev = tStart;
    for (var i = 1; i <= 48; i++) {
        if (i > steps) { break; }
        let tCur = tStart + dt * f32(i);
        let pCur = ro + rd * tCur;
        var uc: f32;
        var vc: f32;
        var insc: bool;
        let gCur = pCur.y - leafSheetY(pCur.xz, &uc, &vc, &insc);
        if (gPrev * gCur <= 0.0 || abs(gCur) < 1e-5) {
            var a = tPrev;
            var b = tCur;
            var ga = gPrev;
            var um = uc;
            var vm = vc;
            var insm = insc;
            for (var k = 0; k < 6; k++) {
                let m = 0.5 * (a + b);
                let pm = ro + rd * m;
                let gm = pm.y - leafSheetY(pm.xz, &um, &vm, &insm);
                if (ga * gm <= 0.0) {
                    b = m;
                } else {
                    a = m;
                    ga = gm;
                }
            }
            let tm = 0.5 * (a + b);
            let pm = ro + rd * tm;
            leafSheetY(pm.xz, &um, &vm, &insm);
            if (insm) {
                *tHit = tm;
                *uHit = um;
                *vHit = vm;
                *isFront = dot(rd, leafNormal(um, vm)) < 0.0;
                return true;
            }
        }
        tPrev = tCur;
        gPrev = gCur;
    }
    return false;
}

fn leafVisibility(p: vec3f, n: vec3f, lDir: vec3f, steps: i32) -> f32 {
    var th: f32;
    var uh: f32;
    var vh: f32;
    var fr: bool;
    return select(1.0, 0.0, intersectLeaf(p + n * 0.011, lDir, 0.008, steps, &th, &uh, &vh, &fr));
}

// Graceful curved petiole stem joining the leaf base at z = -0.80
fn sdPetiole(p: vec3f) -> f32 {
    let a = vec3f(leafXMid(0.0), leafYArch(0.0) - 0.004, -0.78);
    let b = vec3f(leafXMid(0.0) - 0.025, leafYArch(0.0) - 0.14, -1.10);
    let s = saturate((-0.78 - p.z) / 0.32);
    let rad = mix(0.020, 0.015, s) + 0.004 * smoothstep(0.75, 1.0, s);
    return sdCapsule(p, a, b, rad);
}

fn tracePetiole(ro: vec3f, rd: vec3f, maxT: f32, tHit: ptr<function, f32>, nHit: ptr<function, vec3f>) -> bool {
    var t = 0.05;
    for (var i = 0; i < 36; i++) {
        let p = ro + rd * t;
        let d = sdPetiole(p);
        if (d < 0.0012) {
            *tHit = t;
            let e = vec2f(0.002, -0.002);
            *nHit = normalize(
                e.xyy * sdPetiole(p + e.xyy) + e.yyx * sdPetiole(p + e.yyx) +
                e.yxy * sdPetiole(p + e.yxy) + e.xxx * sdPetiole(p + e.xxx)
            );
            return true;
        }
        t += d;
        if (t > maxT) { break; }
    }
    return false;
}

fn leafLampDir(phi: f32) -> vec3f {
    return normalize(vec3f(sin(phi) * 0.92, 0.52 * cos(phi) + 0.18, 0.38 * cos(phi - 0.85)));
}

fn leafTangentBasis(n: vec3f, t: ptr<function, vec3f>, b: ptr<function, vec3f>) {
    let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.9);
    *t = normalize(cross(up, n));
    *b = cross(n, (*t));
}

// Compute surface tangents along leaf UV for physically oriented vein/rim bump mapping
fn leafUVFrame(u: f32, v: f32, tU: ptr<function, vec3f>, tV: ptr<function, vec3f>, nFront: ptr<function, vec3f>) {
    const e: f32 = 1e-3;
    let du = leafPos(min(u + e, 1.0), v) - leafPos(max(u - e, 0.0), v);
    let dv = leafPos(u, min(v + e, 1.0)) - leafPos(u, max(v - e, -1.0));
    *tU = normalize(du);
    *nFront = normalize(cross(du, dv));
    *tV = normalize(cross((*nFront), (*tU)));
}

// Stratified 24-ray cosine-hemisphere directly integrated physical transport
fn leafReferenceTransport(p: vec3f, nFront: vec3f, rhoFront: vec3f, rhoBack: vec3f, tau: vec3f, isFront: bool, lDir: vec3f, seed: f32,
                          directRefl: ptr<function, vec3f>, indirectAndTrans: ptr<function, vec3f>
) {
    let nBack = -nFront;
    let ndlF = max(dot(nFront, lDir), 0.0);
    let ndlB = max(dot(nBack, lDir), 0.0);
    var visF: f32;
    if (ndlF > 1e-4) { visF = leafVisibility(p, nFront, lDir, 32); } else { visF = 0.0; }
    var visB: f32;
    if (ndlB > 1e-4) { visB = leafVisibility(p, nBack, lDir, 32); } else { visB = 0.0; }
    let eF0 = ndlF * visF;
    let eB0 = ndlB * visB;

    let dirF = rhoFront * eF0;
    let dirB = rhoBack * eB0;
    let transF = tau * eB0;
    let transB = tau * eF0;

    // Stratified 24-ray cosine-weighted hemisphere integration across the fold
    var tF: vec3f;
    var bF: vec3f;
    leafTangentBasis(nFront, &tF, &bF);
    let ang = TAU * seed;
    let ca = cos(ang);
    let sa = sin(ang);
    let tr = tF * ca + bF * sa;
    let br = -tF * sa + bF * ca;

    var eBounceF = vec3f(0.0);
    const N_HEMI: i32 = 24;
    const GOLDEN: f32 = 2.39996323;
    for (var i = 0; i < N_HEMI; i++) {
        let u1 = (f32(i) + 0.5) / f32(N_HEMI);
        let phiH = f32(i) * GOLDEN;
        let r = sqrt(u1);
        let rdH = tr * (r * cos(phiH)) + br * (r * sin(phiH)) + nFront * sqrt(max(1.0 - u1, 0.0));
        var th: f32;
        var uh: f32;
        var vh: f32;
        var hFront: bool;
        if (intersectLeaf(p + nFront * 0.011, rdH, 0.012, 24, &th, &uh, &vh, &hFront)) {
            let ph = p + nFront * 0.011 + rdH * th;
            let nh = leafNormal(uh, vh);
            var rfH: vec3f;
            var rbH: vec3f;
            var tauH: vec3f;
            leafOpticsBounce(uh, vh, &rfH, &rbH, &tauH);
            let hNdlF = max(dot(nh, lDir), 0.0);
            let hNdlB = max(dot(-nh, lDir), 0.0);
            var hVisF: f32;
            if (hNdlF > 1e-4) { hVisF = leafVisibility(ph, nh, lDir, 20); } else { hVisF = 0.0; }
            var hVisB: f32;
            if (hNdlB > 1e-4) { hVisB = leafVisibility(ph, -nh, lDir, 20); } else { hVisB = 0.0; }
            let bOut = select(rbH * (hNdlB * hVisB) + tauH * (hNdlF * hVisF), rfH * (hNdlF * hVisF) + tauH * (hNdlB * hVisB), hFront);
            // 2nd+3rd bounce Neumann series in deep chlorophyll fold (~1.20)
            eBounceF += bOut * 1.20;
        }
    }
    eBounceF /= f32(N_HEMI);

    *directRefl = select(dirB, dirF, isFront);
    *indirectAndTrans = select(transB + tau * eBounceF, transF + rhoFront * eBounceF, isFront);
}

// What the leaf under a pixel is and how it is lit.
struct LeafHit {
    p: vec3f,
    nFront: vec3f,
    nSide: vec3f,
    rhoFront: vec3f,
    rhoBack: vec3f,
    tau: vec3f,
    isFront: bool,
    u: f32,
    v: f32,
    veinMask: f32,
    visSpec: f32,
    lDir: vec3f,
    lampCol: vec3f,
    skyFill: vec3f,
    gloss: vec3f,
    seed: f32,
}

// Diffuse, transmitted and glossy light of the leaf. multipass/curled-leaf replaces it with a baked atlas.
fn leafShade(h: LeafHit) -> vec3f {
    var directRefl = vec3f(0.0);
    var indirectAndTrans = vec3f(0.0);
    var leafCol = vec3f(0.0);
    leafReferenceTransport(h.p, h.nFront, h.rhoFront, h.rhoBack, h.tau, h.isFront, h.lDir, h.seed, &directRefl, &indirectAndTrans);
    var c0F: vec4f;
    var c1F: vec4f;
    var c0B: vec4f;
    var c1B: vec4f;
    var c2F: f32;
    var c2B: f32;
    shProjectLambertL2(h.nFront, &c0F, &c1F, &c2F);
    shProjectLambertL2(-h.nFront, &c0B, &c1B, &c2B);
    let shF = max(shEvalL2Windowed(h.lDir, c0F, c1F, c2F, SH_WINDOW), 0.0) * (0.18 + 0.82 * h.visSpec);
    let shB = max(shEvalL2Windowed(h.lDir, c0B, c1B, c2B, SH_WINDOW), 0.0);
    let frontResp = h.rhoFront * shF + h.tau * shB + indirectAndTrans;
    let backResp = h.rhoBack * shB + h.tau * shF + indirectAndTrans;
    let transferEst = shThinLeafTransfer(frontResp, backResp, h.isFront, 0.0);
    if (DEBUG_MODE == 0) {
        leafCol = (directRefl + indirectAndTrans) * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 1) {
        leafCol = directRefl * h.lampCol + h.gloss;
    } else if (DEBUG_MODE == 2) {
        leafCol = indirectAndTrans * h.lampCol;
    } else if (DEBUG_MODE == 3) {
        leafCol = (directRefl + indirectAndTrans) * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 4) {
        leafCol = transferEst * h.lampCol + select(h.rhoBack, h.rhoFront, h.isFront) * h.skyFill + h.gloss;
    } else if (DEBUG_MODE == 5) {
        leafCol = vec3f(0.5 + 0.5 * h.nSide.x, 0.5 + 0.5 * h.nSide.y, 0.25 + 0.75 * h.veinMask);
    } else if (DEBUG_MODE == 6) {
        let diff = abs(transferEst - (directRefl + indirectAndTrans)) * LAMP_POWER * 5.0;
        leafCol = vec3f(diff.r + diff.g * 0.5, length(indirectAndTrans) * LAMP_POWER * 2.2, diff.b + 0.15 * h.veinMask);
    }
    return leafCol;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;

    // Camera orbit: slider CAMERA_ARC + pointer drag
    var az = CAMERA_ARC;
    var elev = 0.60;
    if (frame.mouse.z > 0.0) {
        let m = frame.mouse.xy / max(frame.resolution, vec2f(1.0));
        az = (m.x - 0.5) * TAU + CAMERA_ARC;
        elev = mix(-0.42, 1.15, saturate(m.y));
    }
    let dist = 1.62;
    let target_ = vec3f(-0.02, 0.21, -0.02);
    let ro = target_ + dist * vec3f(cos(elev) * sin(az), sin(elev), cos(elev) * cos(az));
    let rd = cameraRay(cameraMatrix(ro, target_, 0.0), uv, 1.72);

    // Rotating lamp across the fold: 3.0s seamless loop, hero oblique pose at t = 1.2
    let phi = (frame.time - 1.2) * (TAU / 3.0) + 0.82 + LAMP_ANGLE;
    let lDir = leafLampDir(phi);
    let lampCol = vec3f(1.05, 0.99, 0.89) * LAMP_POWER;
    let skyFill = vec3f(0.024, 0.034, 0.032);

    // Clean botanical studio gradient with subtle directional lamp glow
    let vig = vignette(uv, 1.85);
    let lampGlow = pow(max(dot(rd, lDir), 0.0), 18.0);
    var bg = mix(vec3f(0.015, 0.021, 0.019), vec3f(0.030, 0.042, 0.036), saturate(rd.y * 0.5 + 0.5)) * (0.55 + 0.45 * vig);
    bg += vec3f(0.14, 0.12, 0.09) * lampGlow * (0.20 + 0.08 * LAMP_POWER);

    // Subtle dark slate studio surface below the leaf with soft projected shadow
    let tFloor = (-0.42 - ro.y) / select(1e-5, rd.y, abs(rd.y) > 1e-5);
    if (rd.y < -1e-4 && tFloor > 0.0 && tFloor < 10.0) {
        let pf = ro + rd * tFloor;
        let r2 = dot(pf.xz, pf.xz);
        let sh = leafVisibility(pf, vec3f(0.0, 1.0, 0.0), lDir, 22);
        let floorCol = vec3f(0.019, 0.024, 0.022) * (0.58 + 0.42 * sh);
        bg = mix(bg, floorCol, exp(-r2 * 0.55));
    }

    var tLeaf = 1e9;
    var uHit = 0.0;
    var vHit = 0.0;
    var isFront = true;
    let hitLeaf = intersectLeaf(ro, rd, 0.05, 44, &tLeaf, &uHit, &vHit, &isFront);

    var tStem = 1e9;
    var nStem = vec3f(0.0, 1.0, 0.0);
    let hitStem = tracePetiole(ro, rd, select(6.0, tLeaf, hitLeaf), &tStem, &nStem);

    var col = bg;

    if (hitStem && (!hitLeaf || tStem < tLeaf)) {
        let p = ro + rd * tStem;
        let vis = leafVisibility(p, nStem, lDir, 24);
        let stemAlb = vec3f(0.14, 0.22, 0.058);
        let ndl = max(dot(nStem, lDir), 0.0) * vis;
        let spec = specularGGX(nStem, -rd, lDir, 0.50, vec3f(0.03)) * vis;
        col = stemAlb * (skyFill + lampCol * ndl) + lampCol * spec;
        if (DEBUG_MODE == 2) {
            col = stemAlb * skyFill;
        } else if (DEBUG_MODE == 6) {
            col = vec3f(0.0);
        }
    } else if (hitLeaf) {
        let p = ro + rd * tLeaf;
        var tU: vec3f;
        var tV: vec3f;
        var nFront: vec3f;
        leafUVFrame(uHit, vHit, &tU, &tV, &nFront);
        var rhoFront: vec3f;
        var rhoBack: vec3f;
        var tau: vec3f;
        var veinMask: f32;
        var rimMask: f32;
        var hC: f32;
        var areoleGrad: vec2f;
        leafOpticsPrimary(uHit, vHit, isFront, &rhoFront, &rhoBack, &tau, &veinMask, &rimMask, &hC, &areoleGrad);

        // Sculpted macro/meso vein + C-infinity pillow + rolled rim bevel + analytic single-pass Voronoi micro-relief
        let du = 0.0026;
        let dv = 0.0044;
        var d1: f32;
        var d2: f32;
        var d3: f32;
        var d4: f32;
        let hU = leafMacroRelief(min(uHit + du, 1.0), vHit, isFront, &d1, &d2, &d3, &d4);
        let hV = leafMacroRelief(uHit, min(vHit + dv, 1.0), isFront, &d1, &d2, &d3, &d4);
        let gradU = (hU - hC) / (du * 1.60);
        let gradV = (hV - hC) / max(dv * leafHalfWidth(uHit), 0.0025);

        // Involute rolled-margin bead cylindrical normal bevel near q -> 1.0
        let q = abs(vHit);
        let sgnV = select(-1.0, 1.0, vHit >= 0.0);
        let rimRoll = smoothstep(0.80, 1.0, q);
        let rimTilt = sgnV * rimRoll * rimRoll * select(-0.46, 0.56, isFront);

        // Fine cellular cuticle micro-undulation
        let cellMicroU = (gradientNoise2d(vec2f(uHit * 34.0, vHit * 22.0)) - 0.5) * 0.014;
        let cellMicroV = (gradientNoise2d(vec2f(uHit * 34.0 + 7.3, vHit * 22.0 - 5.1)) - 0.5) * 0.014;

        let bumpG = vec2f(gradU * 0.85 + areoleGrad.x + cellMicroU, gradV * 0.85 + areoleGrad.y + cellMicroV);
        let nBase = select(-nFront, nFront, isFront);
        let nSide = normalize(nBase - tU * bumpG.x - tV * (bumpG.y + rimTilt));
        let vDir = -rd;

        // Silky waxy botanical cuticle roughness contrast with Toksvig-style gradient broadening
        let baseRough = select(mix(0.56, 0.44, rimMask), mix(mix(0.32, 0.48, veinMask), 0.23, 0.74 * rimMask), isFront);
        let roughness = sqrt(baseRough * baseRough + clamp(dot(bumpG, bumpG) * 0.16, 0.0, 0.15));
        let f0 = select(vec3f(0.020), vec3f(mix(0.030, 0.046, rimMask)), isFront);
        var visSpec: f32;
        if (max(dot(select(-nFront, nFront, isFront), lDir), 0.0) > 1e-4) { visSpec = leafVisibility(p, select(-nFront, nFront, isFront), lDir, 28); } else { visSpec = 0.0; }
        let spec = specularGGX(nSide, vDir, lDir, roughness, f0) * visSpec * lampCol;
        // Grazing rolled-margin cuticle catchlight (energy-conservative Fresnel grazing highlight)
        let rimFres = fresnelSchlick(max(dot(nSide, vDir), 0.0), f0).x;
        let rim = vec3f(rimFres) * (skyFill * 1.2 + lampCol * 0.095 * rimMask * visSpec * max(dot(nSide, lDir) + 0.45, 0.0));

        // Low-discrepancy R2 per-pixel phase avoids IGN diagonal striping in 24-ray reference close-ups
        let seed = fract(dot(floor(fragCoord), vec2f(0.75487767, 0.56984029)));
        var h: LeafHit;
        h.p = p; h.nFront = nFront; h.nSide = nSide;
        h.rhoFront = rhoFront; h.rhoBack = rhoBack; h.tau = tau;
        h.isFront = isFront; h.u = uHit; h.v = vHit;
        h.veinMask = veinMask; h.visSpec = visSpec;
        h.lDir = lDir; h.lampCol = lampCol; h.skyFill = skyFill;
        h.gloss = select(spec + rim, spec, DEBUG_MODE == 1);
        h.seed = seed;
        let leafCol = leafShade(h);
        // Subtle smooth silhouette antialiasing along the rolled leaf perimeter
        let edgeDist = min(1.0 - q, min(uHit, 1.0 - uHit));
        let edgeAA = smoothstep(0.0, 0.012, edgeDist);
        col = mix(bg, leafCol, 0.25 + 0.75 * edgeAA);
    }

    let outCol = linearToSrgb(tonemapAgX(col * 0.96)) + ditherTPDF(fragCoord, 0);
    return vec4f(saturate(outCol), 1.0);
}
