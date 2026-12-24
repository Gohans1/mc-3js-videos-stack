// Staggered MAC velocity advection (RK2 semi-Lagrangian) + inlet jet + mild vorticity confinement.
// iChannel0 = previous vel (RGBA32F: .r = u at left face, .g = v at bottom face)
// iChannel1 = previous dye (RGBA32F)
// iChannel2 = mask level 0 (RGBA32F)

fn bilerpChannel(tex: texture_2d<f32>, coord: vec2f, ch: i32, size: vec2i) -> f32 {
    let c = clamp(coord, vec2f(0.0), vec2f(size - 1));
    let i0 = vec2i(floor(c));
    let i1 = min(i0 + 1, size - 1);
    let f = c - vec2f(i0);
    let v00 = textureLoad(tex, i0, 0);
    let v10 = textureLoad(tex, vec2i(i1.x, i0.y), 0);
    let v01 = textureLoad(tex, vec2i(i0.x, i1.y), 0);
    let v11 = textureLoad(tex, i1, 0);
    let a = select(mix(v00.g, v10.g, f.x), mix(v00.r, v10.r, f.x), ch == 0);
    let b = select(mix(v01.g, v11.g, f.x), mix(v01.r, v11.r, f.x), ch == 0);
    return mix(a, b, f.y);
}

fn cubicVelChannel(tex: texture_2d<f32>, coord: vec2f, ch: i32, size: vec2i) -> f32 {
    let c = clamp(coord, vec2f(0.0), vec2f(size - 1));
    let i0 = vec2i(floor(c));
    let f = c - vec2f(i0);
    let f2 = f * f;
    let f3 = f2 * f;
    var wx: array<f32, 4>;
    var wy: array<f32, 4>;
    wx[0] = -0.5 * f.x + f2.x - 0.5 * f3.x;
    wx[1] = 1.0 - 2.5 * f2.x + 1.5 * f3.x;
    wx[2] = 0.5 * f.x + 2.0 * f2.x - 1.5 * f3.x;
    wx[3] = -0.5 * f2.x + 0.5 * f3.x;
    wy[0] = -0.5 * f.y + f2.y - 0.5 * f3.y;
    wy[1] = 1.0 - 2.5 * f2.y + 1.5 * f3.y;
    wy[2] = 0.5 * f.y + 2.0 * f2.y - 1.5 * f3.y;
    wy[3] = -0.5 * f2.y + 0.5 * f3.y;
    var acc = 0.0;
    var minV = 1e9;
    var maxV = -1e9;
    for (var dy = -1; dy <= 2; dy++) {
        let py = clamp(i0.y + dy, 0, size.y - 1);
        var row = 0.0;
        for (var dx = -1; dx <= 2; dx++) {
            let px = clamp(i0.x + dx, 0, size.x - 1);
            let texv = textureLoad(tex, vec2i(px, py), 0);
            let s = select(texv.g, texv.r, ch == 0);
            row += wx[dx + 1] * s;
            if ((dx == 0 || dx == 1) && (dy == 0 || dy == 1)) {
                minV = min(minV, s);
                maxV = max(maxV, s);
            }
        }
        acc += wy[dy + 1] * row;
    }
    return clamp(acc, minV, maxV);
}

fn sampleMAC(tex: texture_2d<f32>, uv: vec2f, size: vec2i) -> vec2f {
    let n = vec2f(size);
    let u = bilerpChannel(tex, uv * n - vec2f(0.0, 0.5), 0, size);
    let v = bilerpChannel(tex, uv * n - vec2f(0.5, 0.0), 1, size);
    return vec2f(u, v);
}

fn sampleMACCubic(tex: texture_2d<f32>, uv: vec2f, size: vec2i) -> vec2f {
    let n = vec2f(size);
    let u = cubicVelChannel(tex, uv * n - vec2f(0.0, 0.5), 0, size);
    let v = cubicVelChannel(tex, uv * n - vec2f(0.5, 0.0), 1, size);
    return vec2f(u, v);
}

fn cellCurl(tex: texture_2d<f32>, ij: vec2i, size: vec2i, invH: f32) -> f32 {
    let xm = clamp(ij - vec2i(1, 0), vec2i(0), size - 1);
    let xp = clamp(ij + vec2i(1, 0), vec2i(0), size - 1);
    let ym = clamp(ij - vec2i(0, 1), vec2i(0), size - 1);
    let yp = clamp(ij + vec2i(0, 1), vec2i(0), size - 1);
    let vR = 0.5 * (textureLoad(tex, xp, 0).g + textureLoad(tex, clamp(xp + vec2i(0, 1), vec2i(0), size - 1), 0).g);
    let vL = 0.5 * (textureLoad(tex, xm, 0).g + textureLoad(tex, clamp(xm + vec2i(0, 1), vec2i(0), size - 1), 0).g);
    let uT = 0.5 * (textureLoad(tex, yp, 0).r + textureLoad(tex, clamp(yp + vec2i(1, 0), vec2i(0), size - 1), 0).r);
    let uB = 0.5 * (textureLoad(tex, ym, 0).r + textureLoad(tex, clamp(ym + vec2i(1, 0), vec2i(0), size - 1), 0).r);
    return 0.5 * invH * ((vR - vL) - (uT - uB));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let n = vec2f(size);

    let mC = textureLoad(iChannel2, ij, 0).a;
    var mL: f32;
    if (ij.x > 0) { mL = textureLoad(iChannel2, ij - vec2i(1, 0), 0).a; } else { mL = 0.0; }
    var mB: f32;
    if (ij.y > 0) { mB = textureLoad(iChannel2, ij - vec2i(0, 1), 0).a; } else { mB = 0.0; }

    if (frame.index == 0) {
        let uvU = (vec2f(ij) + vec2f(0.0, 0.5)) / n;
        var u0: f32;
        if (ij.x == 0 && mC > 0.5 && mC < 1.5) { u0 = ductInletVelocity(uvU, 0.0); } else { u0 = 0.0; }
        return vec4f(u0, 0.0, 0.0, 1.0);
    }

    var uNew = 0.0;
    var vNew = 0.0;

    let uInlet = (ij.x == 0 && mC > 0.5 && mC < 1.5);
    let uInterior = (ij.x > 0 && mC > 0.5 && mC < 1.5 && mL > 0.5 && mL < 1.5);

    if (uInlet) {
        let uvU = (vec2f(ij) + vec2f(0.0, 0.5)) / n;
        uNew = ductInletVelocity(uvU, frame.time);
    } else if (uInterior) {
        let posU = (vec2f(ij) + vec2f(0.0, 0.5)) / n;
        let v0 = sampleMAC(iChannel0, posU, size);
        let vMid = sampleMAC(iChannel0, posU - 0.5 * SOLVER_DT * v0, size);
        let src = posU - SOLVER_DT * vMid;
        uNew = sampleMACCubic(iChannel0, src, size).x;
    }

    let vOutlet = (mC > 1.5 && mB > 0.5 && mB < 1.5);
    let vInterior = (ij.y > 0 && mC > 0.5 && mC < 1.5 && mB > 0.5 && mB < 1.5);

    if (vOutlet) {
        vNew = max(0.0, textureLoad(iChannel0, ij - vec2i(0, 1), 0).g);
    } else if (vInterior) {
        let posV = (vec2f(ij) + vec2f(0.5, 0.0)) / n;
        let v0 = sampleMAC(iChannel0, posV, size);
        let vMid = sampleMAC(iChannel0, posV - 0.5 * SOLVER_DT * v0, size);
        let src = posV - SOLVER_DT * vMid;
        vNew = sampleMACCubic(iChannel0, src, size).y;
        if (ij.x <= 2) {
            let s = (uvToDuct(posV).y + 0.55) / DUCT_HALF_WIDTH;
            vNew += 0.05 * (INLET_SPEED / DUCT_DOMAIN_SIZE) * sin(7.5 * frame.time) * max(0.0, 1.0 - s * s);
        }
    }

    // Vorticity confinement inside interior fluid cells (>=3 cells from solid walls) to keep boundary layers clean.
    var vcSafe = ij.x > 3 && ij.x < size.x - 3 && ij.y > 3 && ij.y < size.y - 3;
    if (vcSafe) {
        let mR = textureLoad(iChannel2, ij + vec2i(2, 0), 0).a;
        let mL2 = textureLoad(iChannel2, ij - vec2i(2, 0), 0).a;
        let mT = textureLoad(iChannel2, ij + vec2i(0, 2), 0).a;
        let mB2 = textureLoad(iChannel2, ij - vec2i(0, 2), 0).a;
        vcSafe = (mR > 0.5 && mR < 1.5 && mL2 > 0.5 && mL2 < 1.5 && mT > 0.5 && mT < 1.5 && mB2 > 0.5 && mB2 < 1.5);
    }
    if (uInterior && vcSafe) {
        let wC = cellCurl(iChannel0, ij, size, n.x);
        let wL = abs(cellCurl(iChannel0, ij - vec2i(1, 0), size, n.x));
        let wR = abs(cellCurl(iChannel0, ij + vec2i(1, 0), size, n.x));
        let wD = abs(cellCurl(iChannel0, ij - vec2i(0, 1), size, n.x));
        let wU = abs(cellCurl(iChannel0, ij + vec2i(0, 1), size, n.x));
        let grad = 0.5 * n.x * vec2f(wR - wL, wU - wD);
        let gl = length(grad);
        if (gl > 1e-4) {
            let eta = grad / gl;
            let eps = 0.36 / n.x;
            uNew += SOLVER_DT * eps * (eta.y * wC);
        }
    }
    if (vInterior && vcSafe) {
        let wC = cellCurl(iChannel0, ij, size, n.x);
        let wL = abs(cellCurl(iChannel0, ij - vec2i(1, 0), size, n.x));
        let wR = abs(cellCurl(iChannel0, ij + vec2i(1, 0), size, n.x));
        let wD = abs(cellCurl(iChannel0, ij - vec2i(0, 1), size, n.x));
        let wU = abs(cellCurl(iChannel0, ij + vec2i(0, 1), size, n.x));
        let grad = 0.5 * n.x * vec2f(wR - wL, wU - wD);
        let gl = length(grad);
        if (gl > 1e-4) {
            let eta = grad / gl;
            let eps = 0.36 / n.x;
            vNew += SOLVER_DT * eps * (-eta.x * wC);
        }
    }

    return vec4f(uNew, vNew, 0.0, 1.0);
}
