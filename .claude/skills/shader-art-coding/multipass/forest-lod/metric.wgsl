// Follows every pixel to where it was a frame ago and measures how much its brightness changed there.
@group(1) @binding(0) var hdrTreeTex: texture_2d<f32>;
@group(1) @binding(1) var normalDepthTex: texture_2d<f32>;
@group(1) @binding(2) var prevWorldRepTex: texture_2d<f32>;
@group(1) @binding(3) var prevMetricTex: texture_2d<f32>;

struct Metric {
    @location(0) kept: vec4f, // brightness, depth, representation, written
    @location(1) diag: vec4f, // shimmer, newly seen, tree in both frames, brightness
}

@fragment
fn metricFragment(in: Fill) -> Metric {
    let hdrTree = textureLoad(hdrTreeTex, vec2i(in.position.xy), 0);
    let normDepth = textureLoad(normalDepthTex, vec2i(in.position.xy), 0);
    let prevWRep = textureLoad(prevWorldRepTex, vec2i(in.position.xy), 0);

    let repId = prevWRep.w;
    let curDepth = normDepth.w;
    let disp = linearToSrgb(tonemapAgX(hdrTree.rgb));
    let curLum = luminance(disp);

    var shimmerErr = 0.0;
    var disoccluded = 0.0;
    var mutuallyVisibleTree = 0.0;

    if (view.hasHistory > 0.5) {
        let prevPt = select(prevWRep.xyz, view.prevCamPos + prevWRep.xyz * 500.0, repId < 0.5);
        let prevClip = view.prevViewProj * vec4f(prevPt, 1.0);
        if (prevClip.w > 1e-4) {
            let prevUv = (prevClip.xy / prevClip.w) * 0.5 + 0.5;
            if (prevUv.x >= 0.0 && prevUv.x <= 1.0 && prevUv.y >= 0.0 && prevUv.y <= 1.0) {
                let curIsSky = repId < 0.5;
                let expectedPrevDist = select(length(prevPt - view.prevCamPos), 10000.0, curIsSky);

                // Depth-aware 2x2 bilinear filter on prevMetricTex avoids subpixel nearest-neighbor edge quantization
                let texSize = vec2f(textureDimensions(prevMetricTex, 0));
                let fCoord = prevUv * texSize - 0.5;
                let p0 = vec2i(floor(fCoord));
                let frac = fCoord - vec2f(p0);
                let maxCoord = vec2i(texSize) - 1;

                var accLum = 0.0;
                var wSum = 0.0;
                var prevTree = false;
                for (var dy = 0; dy <= 1; dy++) {
                    for (var dx = 0; dx <= 1; dx++) {
                        let tp = clamp(p0 + vec2i(dx, dy), vec2i(0), maxCoord);
                        let s = textureLoad(prevMetricTex, tp, 0);
                        let prevWasSky = s.b < 0.5;
                        if (s.a > 0.5 && prevWasSky == curIsSky) {
                            let depthOk = curIsSky || (abs(s.g - expectedPrevDist) <= (0.10 * expectedPrevDist + 0.45));
                            if (depthOk) {
                                let bw = select(frac.x, 1.0 - frac.x, dx == 0) * select(frac.y, 1.0 - frac.y, dy == 0);
                                accLum += s.r * bw;
                                wSum += bw;
                                if (s.b >= 1.5) { prevTree = true; }
                            }
                        }
                    }
                }
                if (wSum > 0.05) {
                    let prevLum = accLum / wSum;
                    shimmerErr = abs(curLum - prevLum);
                    mutuallyVisibleTree = select(0.0, 1.0, repId >= 1.5 && prevTree);
                } else {
                    disoccluded = 1.0;
                }
            } else {
                disoccluded = 1.0;
            }
        } else {
            disoccluded = 1.0;
        }
    }

    return Metric(
        vec4f(curLum, curDepth, repId, 1.0),
        vec4f(shimmerErr, disoccluded, mutuallyVisibleTree, curLum));
}
