// GPU procedural baker for curled-leaf directional irradiance transfer (512 x 64 RGBA16F).
// Packs colored indirect crease-bounce irradiance in .rgb and scalar direct self-shadowed irradiance in .a
// across real Spherical Harmonics basis index shIdx in 0..15 for front (side=0) and back (side=1).
// Storing direct-shadow and colored bounce in separate channels prevents direct-shadow Gibbs negative lobes
// from cancelling chlorophyll-green indirect bounce deep inside the shadowed fold under grazing light.

fn evalSHBasisIndex(d: vec3f, idx: i32) -> f32 {
    var b0: vec4f;
    var b1: vec4f;
    var b3a: vec4f;
    var b2: f32;
    var b3b: vec3f;
    shBasisL2(d, &b0, &b1, &b2);
    if (idx < 4) { return select(select(select(b0.w, b0.z, idx == 2), b0.y, idx == 1), b0.x, idx == 0); }
    if (idx < 8) { return select(select(select(b1.w, b1.z, idx == 6), b1.y, idx == 5), b1.x, idx == 4); }
    if (idx == 8) { return b2; }
    shBasisL3(d, &b3a, &b3b);
    if (idx < 13) { return select(select(select(b3a.w, b3a.z, idx == 11), b3a.y, idx == 10), b3a.x, idx == 9); }
    return select(select(b3b.z, b3b.y, idx == 14), b3b.x, idx == 13);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let px = vec2i(fragCoord);
    if (px.x >= 512 || px.y >= 64) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let shIdx = px.x / 32;
    let iu = px.x % 32;
    let side = px.y / 32;
    let iv = px.y % 32;

    let u = (f32(iu) + 0.5) / 32.0;
    let v = -1.0 + 2.0 * (f32(iv) + 0.5) / 32.0;
    let p = leafPos(u, v);
    let nFront = leafNormal(u, v);
    let nBack = -nFront;

    // Pre-trace 16 deterministic stratified cosine-weighted hemisphere bounce hits on the front crease ONCE per texel.
    // Smooth shared orientation avoids per-texel MC blotchiness in the baked SH atlas.
    const N_BOUNCE: i32 = 16;
    const GOLDEN: f32 = 2.39996323;
    var hitPos: array<vec3f, N_BOUNCE>;
    var hitNorm: array<vec3f, N_BOUNCE>;
    var hitRhoF: array<vec3f, N_BOUNCE>;
    var hitRhoB: array<vec3f, N_BOUNCE>;
    var hitTau: array<vec3f, N_BOUNCE>;
    var hitFrontFlag: array<i32, N_BOUNCE>;
    var nHits = 0;

    if (side == 0) {
        var tF: vec3f;
        var bF: vec3f;
        leafTangentBasis(nFront, &tF, &bF);
        for (var i = 0; i < N_BOUNCE; i++) {
            let u1 = (f32(i) + 0.5) / f32(N_BOUNCE);
            let phiH = f32(i) * GOLDEN + 0.37;
            let r = sqrt(u1);
            let rdH = tF * (r * cos(phiH)) + bF * (r * sin(phiH)) + nFront * sqrt(max(1.0 - u1, 0.0));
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
                hitPos[nHits] = ph;
                hitNorm[nHits] = nh;
                hitRhoF[nHits] = rfH;
                hitRhoB[nHits] = rbH;
                hitTau[nHits] = tauH;
                hitFrontFlag[nHits] = select(0, 1, hFront);
                nHits++;
            }
        }
    }

    // Integrate spherical direct-shadow (.a) and colored bounce (.rgb) over 64 Fibonacci-sphere light directions
    const N_LIGHTS: i32 = 64;
    var coeff = vec4f(0.0);
    let dOmega = (4.0 * PI) / f32(N_LIGHTS);

    for (var m = 0; m < N_LIGHTS; m++) {
        let fm = f32(m) + 0.5;
        let zy = 1.0 - 2.0 * fm / f32(N_LIGHTS);
        let rr = sqrt(max(1.0 - zy * zy, 0.0));
        let ph = GOLDEN * fm;
        let lDir = vec3f(rr * cos(ph), zy, rr * sin(ph));

        var dirIrrad = 0.0;
        var bounceIrrad = vec3f(0.0);
        if (side == 0) {
            let ndlF = max(dot(nFront, lDir), 0.0);
            var visF: f32;
            if (ndlF > 1e-4) { visF = leafVisibility(p, nFront, lDir, 24); } else { visF = 0.0; }
            dirIrrad = ndlF * visF;
            for (var h = 0; h < N_BOUNCE; h++) {
                if (h >= nHits) { break; }
                let nh = hitNorm[h];
                let hNdlF = max(dot(nh, lDir), 0.0);
                let hNdlB = max(dot(-nh, lDir), 0.0);
                var hVisF: f32;
                if (hNdlF > 1e-4) { hVisF = leafVisibility(hitPos[h], nh, lDir, 18); } else { hVisF = 0.0; }
                var hVisB: f32;
                if (hNdlB > 1e-4) { hVisB = leafVisibility(hitPos[h], -nh, lDir, 18); } else { hVisB = 0.0; }
                let bOut = select(hitRhoB[h] * (hNdlB * hVisB) + hitTau[h] * (hNdlF * hVisF), hitRhoF[h] * (hNdlF * hVisF) + hitTau[h] * (hNdlB * hVisB), hitFrontFlag[h] == 1);
                bounceIrrad += bOut * 1.20;
            }
            bounceIrrad /= f32(N_BOUNCE);
        } else {
            let ndlB = max(dot(nBack, lDir), 0.0);
            var visB: f32;
            if (ndlB > 1e-4) { visB = leafVisibility(p, nBack, lDir, 24); } else { visB = 0.0; }
            dirIrrad = ndlB * visB;
        }

        let wY = evalSHBasisIndex(lDir, shIdx) * dOmega;
        coeff += vec4f(bounceIrrad, dirIrrad) * wY;
    }

    return coeff;
}
