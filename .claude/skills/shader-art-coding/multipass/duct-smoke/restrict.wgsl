// Baffle-aware active-child restriction of fine residual r_f (iChannel0) -> coarse rhs_c.
// iChannel0 = fine residual (.r), iChannel1 = coarse mgMask[l+1], iChannel2 = fine mgMask[l]

fn restrictSameSide(pf: vec2f, pc: vec2f) -> bool {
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
    let cSize = vec2i(frame.resolution);
    let mc = textureLoad(iChannel1, ij, 0);
    if (mc.a < 0.5 || mc.a > 1.5) {
        return vec4f(0.0, 0.0, 0.0, 1.0);
    }

    let fineSize = vec2i(textureDimensions(iChannel0, 0));
    let pc = uvToDuct((vec2f(ij) + 0.5) / vec2f(cSize));
    let base = ij * 2;
    var sumR = 0.0;
    var count = 0.0;
    for (var dy = 0; dy < 2; dy++) {
        for (var dx = 0; dx < 2; dx++) {
            let f = clamp(base + vec2i(dx, dy), vec2i(0), fineSize - 1);
            let af = textureLoad(iChannel2, f, 0).a;
            if (af > 0.5 && af < 1.5) {
                let pf = uvToDuct((vec2f(f) + 0.5) / vec2f(fineSize));
                if (restrictSameSide(pf, pc)) {
                    sumR += textureLoad(iChannel0, f, 0).r;
                    count += 1.0;
                }
            }
        }
    }
    let val = select(0.0, sumR / count, count > 0.5);
    return vec4f(val, 0.0, 0.0, 1.0);
}
