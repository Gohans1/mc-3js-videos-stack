// Pressure smoother for Jacobi baseline and Multigrid Red-Black Gauss-Seidel.
// iChannel0 = current p (RGBA32F .r)
// iChannel1 = rhs (RGBA32F .r)
// iChannel2 = mgMask[level] (RGBA32F: .r = wE, .g = wN, .b = wD, .a = active)
// frame.index == 0: Damped Jacobi (omega = 0.8)
// frame.index == 1: Red-Black GS Red sweep ((ij.x + ij.y) & 1) == 0
// frame.index == 2: Red-Black GS Black sweep ((ij.x + ij.y) & 1) == 1

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let m = textureLoad(iChannel2, ij, 0);
    let pC = textureLoad(iChannel0, ij, 0).r;

    if (m.a < 0.5 || m.a > 1.5 || m.b < 1e-6) {
        return vec4f(0.0, 0.0, 0.0, 1.0);
    }

    let parity = (ij.x + ij.y) & 1;
    if ((frame.index == 1 && parity != 0) || (frame.index == 2 && parity != 1)) {
        return vec4f(pC, 0.0, 0.0, 1.0);
    }

    var wW: f32;
    if (ij.x > 0) { wW = textureLoad(iChannel2, ij - vec2i(1, 0), 0).r; } else { wW = 0.0; }
    var wS: f32;
    if (ij.y > 0) { wS = textureLoad(iChannel2, ij - vec2i(0, 1), 0).g; } else { wS = 0.0; }
    var pW: f32;
    if (ij.x > 0) { pW = textureLoad(iChannel0, ij - vec2i(1, 0), 0).r; } else { pW = 0.0; }
    var pE: f32;
    if (ij.x + 1 < size.x) { pE = textureLoad(iChannel0, ij + vec2i(1, 0), 0).r; } else { pE = 0.0; }
    var pS: f32;
    if (ij.y > 0) { pS = textureLoad(iChannel0, ij - vec2i(0, 1), 0).r; } else { pS = 0.0; }
    var pN: f32;
    if (ij.y + 1 < size.y) { pN = textureLoad(iChannel0, ij + vec2i(0, 1), 0).r; } else { pN = 0.0; }

    let rhs = textureLoad(iChannel1, ij, 0).r;
    let h2 = 1.0 / (f32(size.x) * f32(size.x));
    let gs = (rhs * h2 + wW * pW + m.r * pE + wS * pS + m.g * pN) / m.b;

    let pNew = select(gs, mix(pC, gs, 0.8), frame.index == 0);
    return vec4f(pNew, 0.0, 0.0, 1.0);
}
