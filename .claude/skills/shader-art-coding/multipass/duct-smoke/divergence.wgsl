// Discrete MAC velocity divergence pass.
// frame.index == 0 (pre-projection):
//   iChannel0 = vel, iChannel1 = mask level 0 -> outputs vec4f(-div, div, 0.0, 1.0) into rhsLevels[0].
// frame.index == 1 (post-projection diagnostic pack):
//   iChannel0 = projected vel, iChannel1 = mask level 0, iChannel2 = p, iChannel3 = rhs (with preDiv in .g)
//   -> outputs vec4f(p, residual, preDiv, postDiv) into diag.

fn computeDiv(velTex: texture_2d<f32>, maskTex: texture_2d<f32>, ij: vec2i, size: vec2i) -> f32 {
    let cellType = textureLoad(maskTex, ij, 0).a;
    if (cellType < 0.5 || cellType > 1.5) { return 0.0; }

    var uL = textureLoad(velTex, ij, 0).r;
    var vB = textureLoad(velTex, ij, 0).g;

    let rightIj = ij + vec2i(1, 0);
    var kR: f32;
    if (rightIj.x < size.x) { kR = textureLoad(maskTex, rightIj, 0).a; } else { kR = 0.0; }
    var uR: f32;
    if (kR > 0.5) { uR = textureLoad(velTex, rightIj, 0).r; } else { uR = 0.0; }

    let topIj = ij + vec2i(0, 1);
    var kT: f32;
    if (topIj.y < size.y) { kT = textureLoad(maskTex, topIj, 0).a; } else { kT = 0.0; }
    var vT: f32;
    if (kT > 0.5) { vT = textureLoad(velTex, topIj, 0).g; } else { vT = 0.0; }

    var kL: f32;
    if (ij.x > 0) { kL = textureLoad(maskTex, ij - vec2i(1, 0), 0).a; } else { kL = 1.0; }
    if (ij.x > 0 && kL < 0.5) { uL = 0.0; }

    var kB: f32;
    if (ij.y > 0) { kB = textureLoad(maskTex, ij - vec2i(0, 1), 0).a; } else { kB = 0.0; }
    if (kB < 0.5) { vB = 0.0; }

    let invH = f32(size.x);
    return invH * ((uR - uL) + (vT - vB));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let div = computeDiv(iChannel0, iChannel1, ij, size);

    if (frame.index == 0) {
        return vec4f(-div, div, 0.0, 1.0);
    }

    let m = textureLoad(iChannel1, ij, 0);
    let pC = textureLoad(iChannel2, ij, 0).r;
    let rhs = textureLoad(iChannel3, ij, 0);
    var res = 0.0;
    if (m.a > 0.5 && m.a < 1.5 && m.b > 1e-6) {
        var wW: f32;
        if (ij.x > 0) { wW = textureLoad(iChannel1, ij - vec2i(1, 0), 0).r; } else { wW = 0.0; }
        var wS: f32;
        if (ij.y > 0) { wS = textureLoad(iChannel1, ij - vec2i(0, 1), 0).g; } else { wS = 0.0; }
        var pW: f32;
        if (ij.x > 0) { pW = textureLoad(iChannel2, ij - vec2i(1, 0), 0).r; } else { pW = 0.0; }
        var pE: f32;
        if (ij.x + 1 < size.x) { pE = textureLoad(iChannel2, ij + vec2i(1, 0), 0).r; } else { pE = 0.0; }
        var pS: f32;
        if (ij.y > 0) { pS = textureLoad(iChannel2, ij - vec2i(0, 1), 0).r; } else { pS = 0.0; }
        var pN: f32;
        if (ij.y + 1 < size.y) { pN = textureLoad(iChannel2, ij + vec2i(0, 1), 0).r; } else { pN = 0.0; }
        let invH2 = f32(size.x) * f32(size.x);
        let Ap = invH2 * (m.b * pC - wW * pW - m.r * pE - wS * pS - m.g * pN);
        res = rhs.r - Ap;
    }
    return vec4f(pC, res, rhs.g, div);
}
