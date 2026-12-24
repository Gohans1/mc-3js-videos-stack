// Image pass: Tonemapped output + DEBUG_MODE inspection for temporal-slate-reed.
// iChannel0 = the accumulation (accumulated HDR RGB, history age)
// iChannel1 = the raw pass (raw HDR RGB, primary depth)
// iChannel2 = the motion pass (featureId, expectedPrevDepth, prevTexUv.xy)
// iChannel3 = the previous raw pass (previous raw HDR RGB, previous depth)
// @mode 1 Raw (unaccumulated)
// @mode 2 Per-feature motion / correspondence
// @mode 3 Feature IDs (sky/slate/refl/reed)
// @mode 4 Depth & virtual reflection depth
// @mode 5 History age
// @mode 6 Rejection / disocclusion mask
const DEBUG_MODE: i32 = 0; // 0=accumulated, 1=raw, 2=motion, 3=featureId, 4=depth+reflDepth, 5=historyAge, 6=rejectionMask

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let px = vec2i(fragCoord);
    let curUv = fragCoord / frame.resolution;

    let accumData = textureLoad(iChannel0, px, 0);
    let rawData = textureLoad(iChannel1, px, 0);
    let meta_ = textureLoad(iChannel2, px, 0);

    var outCol: vec3f;
    if (DEBUG_MODE == 1) {
        outCol = linearToSrgb(tonemapAgX(rawData.rgb)) + ditherTPDF(fragCoord, frame.index);
    } else if (DEBUG_MODE == 2) {
        let motion = meta_.zw - curUv;
        let enc = saturate(0.5 + motion * 18.0);
        let featTint = saturate(meta_.x / 3.0);
        outCol = vec3f(enc.x, enc.y, 0.25 + 0.65 * featTint);
    } else if (DEBUG_MODE == 3) {
        if (meta_.x < 0.5) { outCol = vec3f(0.12, 0.26, 0.54); } else if (meta_.x < 1.5) { outCol = vec3f(0.46, 0.34, 0.22); } else if (meta_.x < 2.5) { outCol = vec3f(0.10, 0.68, 0.72); } else { outCol = vec3f(0.28, 0.82, 0.24); }
    } else if (DEBUG_MODE == 4) {
        let tc = getTemporalCam();
        let suv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
        let rd = cameraRay(tc.mat, suv, tc.focal);
        let primD = select(saturate(rawData.a / 12.0), 1.0, rawData.a < 0.0);
        var reflD = 0.0;
        if (meta_.x > 1.5 && meta_.x < 2.5) {
            let h = traceScene(tc.ro, rd, tc.animTime, true);
            if (h.feature == FEAT_WATER) {
                var curv: f32;
                let n = waterNormal(h.pos.xz, tc.animTime, &curv);
                let R = normalize(reflect(rd, n));
                let rh = traceScene(h.pos + vec3f(0.0, 0.004, 0.0), R, tc.animTime, false);
                reflD = select(saturate(rh.t / 8.0), 0.95, rh.feature == FEAT_SKY);
            }
        }
        let validBit = select(0.0, 1.0, accumData.a > 1.5 || frame.index == 0);
        outCol = vec3f(primD, reflD, validBit);
    } else if (DEBUG_MODE == 5) {
        outCol = debugHeat(saturate((accumData.a - 1.0) / 31.0));
    } else if (DEBUG_MODE == 6) {
        let rejected = (accumData.a <= 1.25);
        outCol = select(vec3f(0.08, 0.26, 0.30), vec3f(0.95, 0.14, 0.36), rejected);
    } else {
        outCol = linearToSrgb(tonemapAgX(accumData.rgb)) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(saturate(outCol), 1.0);
    return fragColor;
}
