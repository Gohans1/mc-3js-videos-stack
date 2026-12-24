// the accumulation: Temporal reprojection & accumulation (RGB = accumulated linear HDR, A = history age).
// iChannel0 = the raw pass (raw RGB, depth)
// iChannel1 = the previous accumulation (accumulated RGB, age)
// iChannel2 = the motion pass (featureId, expectedPrevDepth, prevTexUv.xy)
// iChannel3 = the previous raw pass (prev raw RGB, prevDepth)
fn mainImage(fragCoord: vec2f) -> vec4f {
    let tc = getTemporalCam();
    let px = vec2i(fragCoord);
    let size = vec2i(frame.resolution);

    let curRaw = textureLoad(iChannel0, px, 0);
    let meta_ = textureLoad(iChannel2, px, 0);
    let prevUv = meta_.zw;
    let expectedDepth = meta_.y;

    let reset = (tc.cut > 0.5 || frame.index == 0);
    let inBounds = temporalInBounds(prevUv);

    var histRGB = curRaw.rgb;
    var prevAge = 0.0;
    var valid = false;

    if (!reset && inBounds) {
        let fpos = prevUv * vec2f(size) - 0.5;
        let base = vec2i(floor(fpos));
        let frac = fpos - vec2f(base);
        var wSum = 0.0;
        var cSum = vec3f(0.0);
        var aSum = 0.0;
        for (var dy = 0; dy <= 1; dy++) {
            for (var dx = 0; dx <= 1; dx++) {
                let sp = clamp(base + vec2i(dx, dy), vec2i(0), size - 1);
                let prevDepth = textureLoad(iChannel3, sp, 0).a;
                if (temporalDepthValid(expectedDepth, prevDepth, 0.06, 0.04)) {
                    let w = select(frac.x, 1.0 - frac.x, dx == 0) * select(frac.y, 1.0 - frac.y, dy == 0);
                    let hTap = textureLoad(iChannel1, sp, 0);
                    cSum += hTap.rgb * w;
                    aSum += hTap.a * w;
                    wSum += w;
                }
            }
        }
        if (wSum > 1e-4) {
            histRGB = cSum / wSum;
            prevAge = aSum / wSum;
            valid = (prevAge >= 0.5);
        }
    }

    // 3x3 neighborhood variance clamping in compressed YCoCg space (relaxed when camera is still)
    if (valid) {
        var m1 = vec3f(0.0);
        var m2 = vec3f(0.0);
        for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
                let tap = textureLoad(iChannel0, clamp(px + vec2i(dx, dy), vec2i(0), size - 1), 0).rgb;
                let yc = temporalRgbToYCoCg(temporalToneCompress(tap));
                m1 += yc;
                m2 += yc * yc;
            }
        }
        let meanY = m1 / 9.0;
        let sigmaY = sqrt(max(m2 / 9.0 - meanY * meanY, vec3f(0.0)));
        let gamma = select(1.35, 4.0, length(tc.ro - tc.prevRo) < 1e-5 && abs(tc.animTime - tc.prevAnimTime) < 1e-5);
        let histY = temporalRgbToYCoCg(temporalToneCompress(histRGB));
        let clampedY = temporalClipVariance(histY, meanY, sigmaY, gamma);
        histRGB = temporalToneExpand(temporalYCoCgToRgb(clampedY));
    }

    let age = temporalHistoryAge(prevAge, valid, reset, 32.0);
    let alpha = temporalBlendWeight(age, HISTORY_BLEND, valid, reset);
    let accum = mix(histRGB, curRaw.rgb, alpha);
    return vec4f(accum, age);
}
