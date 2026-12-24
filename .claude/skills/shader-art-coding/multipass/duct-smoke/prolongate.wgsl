// Baffle-aware masked bilinear prolongation: p_f += P(e_c).
// Prevents interpolating coarse corrections across solid walls or the interior baffle.
// iChannel0 = fine p, iChannel1 = coarse e_c, iChannel2 = fine mgMask[l], iChannel3 = coarse mgMask[l+1]

fn sameBaffleSide(pf: vec2f, pc: vec2f) -> bool {
    if (BAFFLE_LEN <= 0.005) { return true; }
    const nBaf = vec2f(0.70710678, 0.70710678);
    const dirBaf = vec2f(0.70710678, -0.70710678);
    let rTip = clamp(1.0 - BAFFLE_LEN, 0.44, 0.99);
    let rf = dot(pf - DUCT_BEND_CENTER, dirBaf);
    let rc = dot(pc - DUCT_BEND_CENTER, dirBaf);
    if (rf > rTip - 0.06 && rc > rTip - 0.06) {
        let sf = dot(pf - DUCT_BEND_CENTER, nBaf);
        let sc = dot(pc - DUCT_BEND_CENTER, nBaf);
        if (sf * sc < 0.0) { return false; }
    }
    return true;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let fSize = vec2i(frame.resolution);
    let mf = textureLoad(iChannel2, ij, 0);
    if (mf.a < 0.5 || mf.a > 1.5) {
        return vec4f(0.0, 0.0, 0.0, 1.0);
    }

    let pF = textureLoad(iChannel0, ij, 0).r;
    let cSize = vec2i(textureDimensions(iChannel1, 0));
    let pf = uvToDuct((vec2f(ij) + 0.5) / vec2f(fSize));
    let pos = (vec2f(ij) + 0.5) * 0.5 - 0.5;
    let i0 = vec2i(floor(pos));
    let f = pos - vec2f(i0);

    var acc = 0.0;
    var wSum = 0.0;
    for (var dy = 0; dy <= 1; dy++) {
        let wy = select(f.y, 1.0 - f.y, dy == 0);
        for (var dx = 0; dx <= 1; dx++) {
            let wx = select(f.x, 1.0 - f.x, dx == 0);
            let c = i0 + vec2i(dx, dy);
            if (c.x >= 0 && c.x < cSize.x && c.y >= 0 && c.y < cSize.y) {
                let ac = textureLoad(iChannel3, c, 0).a;
                if (ac > 0.5 && ac < 1.5) {
                    let pc = uvToDuct((vec2f(c) + 0.5) / vec2f(cSize));
                    if (sameBaffleSide(pf, pc)) {
                        let w = wx * wy;
                        acc += w * textureLoad(iChannel1, c, 0).r;
                        wSum += w;
                    }
                }
            }
        }
    }

    let corr = select(0.0, acc / wSum, wSum > 1e-6);
    return vec4f(pF + corr, 0.0, 0.0, 1.0);
}
