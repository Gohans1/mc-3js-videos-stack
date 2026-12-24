// Velocity projection u_new = u - grad(p) with strict no-through-flow on walls/baffle.
// iChannel0 = vel (RGBA32F), iChannel1 = p (RGBA32F), iChannel2 = mask level 0 (RGBA32F)

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let vOld = textureLoad(iChannel0, ij, 0);

    let mC = textureLoad(iChannel2, ij, 0).a;
    var mL: f32;
    if (ij.x > 0) { mL = textureLoad(iChannel2, ij - vec2i(1, 0), 0).a; } else { mL = 0.0; }
    var mB: f32;
    if (ij.y > 0) { mB = textureLoad(iChannel2, ij - vec2i(0, 1), 0).a; } else { mB = 0.0; }

    let pC = textureLoad(iChannel1, ij, 0).r;
    var pL: f32;
    if (ij.x > 0) { pL = textureLoad(iChannel1, ij - vec2i(1, 0), 0).r; } else { pL = 0.0; }
    var pB: f32;
    if (ij.y > 0) { pB = textureLoad(iChannel1, ij - vec2i(0, 1), 0).r; } else { pB = 0.0; }

    let invH = f32(size.x);
    var uNew = 0.0;
    if (ij.x == 0 && mC > 0.5 && mC < 1.5) {
        uNew = vOld.r;
    } else if (ij.x > 0 && mC > 0.5 && mC < 1.5 && mL > 0.5 && mL < 1.5) {
        uNew = vOld.r - invH * (pC - pL);
    }

    var vNew = 0.0;
    if (ij.y > 0 && mB > 0.5 && mB < 1.5) {
        if (mC > 0.5 && mC < 1.5) {
            vNew = vOld.g - invH * (pC - pB);
        } else if (mC > 1.5) {
            vNew = vOld.g - invH * (0.0 - pB);
        }
    }

    return vec4f(uNew, vNew, 0.0, 1.0);
}
