// Image pass: Visualizes the 2D JFA slice distance field and characterizes its pixel/world error vs the exact 2D slice.
// iChannel0 = the flooded seeds, 32-bit float, nearest.

const DEBUG_MODE: i32 = 0;   // 0 split JFA vs exact | 1 JFA contours | 2 nearest-seed vectors | 3 sign & seed check | 4 error heatmap | 5 >1px artifact mask

fn mainImage(fragCoord: vec2f) -> vec4f {
    let jfaSize = vec2i(textureDimensions(iChannel0, 0));
    let fSize = vec2f(jfaSize);
    let pxWorld = SLICE_SPAN / max(fSize.x, 1.0);

    // Map display canvas cleanly into the square slice domain (centered horizontally with a 16:9 viewport).
    let aspectUV = (fragCoord - 0.5 * frame.resolution) / frame.resolution.y + 0.5;
    let jfaCoord = clamp(aspectUV * fSize, vec2f(0.5), fSize - 0.5);
    let cell = clamp(vec2i(floor(jfaCoord)), vec2i(0), jfaSize - 1);
    let cellCenter = vec2f(cell) + 0.5;

    let jfaSample = textureLoad(iChannel0, cell, 0);
    let dJfa = jfaDistance2D(cellCenter, jfaSample, pxWorld);
    let dExact = exactSlice2D(slicePixelToWorld(cellCenter, fSize), SLICE_Z);
    let absErr = abs(dJfa - dExact);
    let pxErr = absErr / max(pxWorld, 1e-6);

    var col: vec3f;
    if (DEBUG_MODE == 1) {
        col = debugDistance(dJfa);
    } else if (DEBUG_MODE == 2) {
        let toSeed = jfaSample.xy - cellCenter;
        let lenS = length(toSeed);
        let dir = select(vec2f(0.0), toSeed / lenS, lenS > 1e-4);
        col = vec3f(0.5 + 0.5 * dir, saturate(lenS / (0.35 * fSize.x)));
        if (jfaSample.z <= 0.5) { col = vec3f(1.0, 0.0, 0.4); }
    } else if (DEBUG_MODE == 3) {
        // Compare stored JFA sign (.w) rather than dJfa < 0.0 so -0.0 on interior seed pixels keeps its negative sign.
        let signBad = (jfaSample.w < 0.0) != (dExact < 0.0);
        let missing = jfaSample.z <= 0.5;
        col = select(vec3f(0.14, 0.19, 0.23), vec3f(0.20, 0.48, 0.72), dExact < 0.0);
        if (signBad || missing) { col = vec3f(1.0, 0.12, 0.40); }
        col = mix(col, vec3f(1.0), 1.0 - smoothstep(0.0, 0.6 * pxWorld, abs(dExact)));
    } else if (DEBUG_MODE == 4) {
        col = debugHeat(saturate(pxErr / 2.5));
        col = mix(col, vec3f(0.2, 1.0, 0.55), 0.65 * (1.0 - smoothstep(0.0, 0.7 * pxWorld, abs(dExact))));
    } else if (DEBUG_MODE == 5) {
        let subRidge = smoothstep(0.50, 0.90, pxErr);
        let over1px = smoothstep(0.95, 1.25, pxErr);
        col = mix(vec3f(0.08, 0.11, 0.15), vec3f(0.32, 0.18, 0.45), 0.85 * subRidge);
        col = mix(col, vec3f(1.0, 0.22, 0.18), over1px);
        col = mix(col, vec3f(0.15, 0.95, 0.55), 1.0 - smoothstep(0.0, 0.7 * pxWorld, abs(dExact)));
    } else {
        // Split comparison: left = JFA 2D slice SDF, right = exact 2D slice SDF, bottom strip = error heatmap.
        let split = fragCoord.x / max(frame.resolution.x, 1.0);
        let dShow = select(dExact, dJfa, split < 0.5);
        col = debugDistance(dShow);
        let seam = 1.0 - smoothstep(0.0, 1.5 / max(frame.resolution.x, 1.0), abs(split - 0.5));
        col = mix(col, vec3f(0.95), seam);
        let barY = 0.14 * frame.resolution.y;
        if (fragCoord.y < barY) {
            col = debugHeat(saturate(pxErr / 2.5));
        }
        let hSeam = 1.0 - smoothstep(0.5, 1.8, abs(fragCoord.y - barY));
        col = mix(col, vec3f(0.95), hSeam);
    }

    // Subtle letterbox frame outside [0, 1] square slice domain
    if (aspectUV.x < 0.0 || aspectUV.x > 1.0 || aspectUV.y < 0.0 || aspectUV.y > 1.0) {
        col = vec3f(0.08, 0.10, 0.12);
    }
    return vec4f(col, 1.0);
}
