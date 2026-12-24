// the motion pass: Per-feature ID (R), expected previous forward depth (G), and reprojected previous UV (BA).
// iChannel0 = the raw pass, iChannel1 = the previous raw pass (for water surface disocclusion check).
fn mainImage(fragCoord: vec2f) -> vec4f {
    let tc = getTemporalCam();
    let size = vec2i(frame.resolution);
    let invSize = 1.0 / vec2f(size);
    let aspect = frame.resolution.x / max(frame.resolution.y, 1.0);
    let curJitter = temporalFrameJitter(frame.index);
    let prevJitter = temporalFrameJitter(max(frame.index - 1, 0));
    let uv = (2.0 * (fragCoord + curJitter) - frame.resolution) / frame.resolution.y;
    let rd = cameraRay(tc.mat, uv, tc.focal);
    let hit = traceScene(tc.ro, rd, tc.animTime, true);

    var prevTexUv = vec2f(-1.0);
    var expectedPrevDepth = -1.0;

    if (hit.feature == FEAT_SKY) {
        let proj = temporalProjectDirection(rd, tc.prevMat, tc.prevFocal, aspect);
        prevTexUv = proj.xy - prevJitter * invSize;
        expectedPrevDepth = -1.0;
    } else if (hit.feature == FEAT_SLATE) {
        let proj = temporalProjectUV(hit.pos, tc.prevRo, tc.prevMat, tc.prevFocal, aspect);
        prevTexUv = proj.xy - prevJitter * invSize;
        expectedPrevDepth = proj.z;
    } else if (hit.feature == FEAT_REED && hit.reedId >= 0) {
        // Foliage reprojection: evaluate previous-frame deformed world position.
        let prevCenter = reedDeformedPoint(hit.reedId, hit.reedS, tc.prevAnimTime);
        let prevPos = prevCenter + hit.reedLocalOffset;
        let proj = temporalProjectUV(prevPos, tc.prevRo, tc.prevMat, tc.prevFocal, aspect);
        prevTexUv = proj.xy - prevJitter * invSize;
        expectedPrevDepth = proj.z;
    } else if (hit.feature == FEAT_WATER) {
        let surfProj = temporalProjectUV(hit.pos, tc.prevRo, tc.prevMat, tc.prevFocal, aspect);
        let surfUv = surfProj.xy - prevJitter * invSize;
        var surfValid = temporalInBounds(surfUv);
        if (surfValid) {
            // Check nearest texel in prevBufferA (exact since buffer-a and buffer-b share curJitter)
            // so newly uncovered water pixels behind moving reeds immediately trigger disocclusion rejection.
            let sp = clamp(vec2i(floor(surfUv * vec2f(size))), vec2i(0), size - 1);
            let pd = textureLoad(iChannel1, sp, 0).a;
            surfValid = temporalDepthValid(surfProj.z, pd, 0.06, 0.04);
        }
        if (surfValid) {
            var curv: f32;
            let n = waterNormal(hit.pos.xz, tc.animTime, &curv);
            var R = reflect(rd, n);
            R.y = max(R.y, 0.015);
            R = normalize(R);
            let refl = traceScene(hit.pos + vec3f(0.0, 0.004, 0.0), R, tc.animTime, false);
            var candUnjittered = surfProj.xy;
            var isReflReed = false;
            if (refl.feature == FEAT_SKY) {
                if (temporalReflectionValid(curv, 10.0, 0.08)) { candUnjittered = temporalProjectDirection(rd, tc.prevMat, tc.prevFocal, aspect).xy; } else { candUnjittered = surfProj.xy; }
            } else if (refl.feature == FEAT_REED && refl.reedId >= 0 && temporalReflectionValid(curv, refl.t, 0.08)) {
                let prevReed = reedDeformedPoint(refl.reedId, refl.reedS, tc.prevAnimTime) + refl.reedLocalOffset;
                let virtPrev = vec3f(prevReed.x, -prevReed.y, prevReed.z);
                candUnjittered = temporalProjectUV(virtPrev, tc.prevRo, tc.prevMat, tc.prevFocal, aspect).xy;
                isReflReed = true;
            } else if (temporalReflectionValid(curv, refl.t, 0.08)) {
                let virt = temporalVirtualReflectionHit(tc.ro, hit.pos, refl.t);
                candUnjittered = temporalProjectUV(virt, tc.prevRo, tc.prevMat, tc.prevFocal, aspect).xy;
            }
            let candUv = candUnjittered - prevJitter * invSize;

            // Validate that candUv in the previous frame sampled the water plane (not a foreground reed/bank/sky).
            var candOk = false;
            if (temporalInBounds(candUv)) {
                let prevScreenUv = (candUnjittered * 2.0 - 1.0) * vec2f(aspect, 1.0);
                let prevRd = cameraRay(tc.prevMat, prevScreenUv, tc.prevFocal);
                if (prevRd.y < -1e-4) {
                    let tW = -tc.prevRo.y / prevRd.y;
                    if (tW > 0.0) {
                        let expZ = tW * dot(prevRd, tc.prevMat[2]);
                        let cp = clamp(vec2i(floor(candUv * vec2f(size))), vec2i(0), size - 1);
                        let prevCandDepth = textureLoad(iChannel1, cp, 0).a;
                        if (temporalDepthValid(expZ, prevCandDepth, 0.08, 0.06)) {
                            prevTexUv = candUv;
                            expectedPrevDepth = expZ;
                            candOk = true;
                        }
                    }
                }
            }
            if (!candOk && !isReflReed) {
                prevTexUv = surfUv;
                expectedPrevDepth = surfProj.z;
            }
        }
    }

    return vec4f(hit.feature, expectedPrevDepth, prevTexUv);
}
