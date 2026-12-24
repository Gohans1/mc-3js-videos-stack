// Compute Poisson residual r = b - A * p at any multigrid level.
// iChannel0 = p, iChannel1 = rhs, iChannel2 = mgMask[level]
// Output: .r = r, .g = r * r, .b = abs(r), .a = active flag (1 if interior fluid)
// @see https://github.com/vassvik/vertex-grid-multigrid/blob/a074401020db3eab256111a3e2ae11ee92a8f5a2/main.odin#L522

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let m = textureLoad(iChannel2, ij, 0);
    if (m.a < 0.5 || m.a > 1.5 || m.b < 1e-6) {
        return vec4f(0.0);
    }

    let pC = textureLoad(iChannel0, ij, 0).r;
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

    let invH2 = f32(size.x) * f32(size.x);
    let Ap = invH2 * (m.b * pC - wW * pW - m.r * pE - wS * pS - m.g * pN);
    let r = textureLoad(iChannel1, ij, 0).r - Ap;
    return vec4f(r, r * r, abs(r), 1.0);
}
