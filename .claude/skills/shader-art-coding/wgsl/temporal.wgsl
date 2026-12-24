//! temporal: pinhole reprojection, virtual reflection hits, disocclusion validity, and history clamping/accumulation.
//! Original MIT implementations informed by SamG-Coder and 0beqz.

/// Project a world-space point into normalized texture UV [0,1]^2 and positive forward depth z.
/// Returns vec3f(texUv, forwardDepth); forwardDepth <= 0 means the point is behind the camera.
/// @use temporal reprojection, motion vectors, shadow/reflection validation
/// @see cameraMatrix, fovToFocal
fn temporalProjectUV(worldPos: vec3f, ro: vec3f, cam: mat3x3f, focal: f32, aspect: f32) -> vec3f {
    let q = worldPos - ro;
    let z = dot(q, cam[2]);
    if (z <= 1e-5) { return vec3f(-1.0, -1.0, z); }
    let screenUv = focal * vec2f(dot(q, cam[0]), dot(q, cam[1])) / z;
    let texUv = 0.5 + 0.5 * vec2f(screenUv.x / max(aspect, 1e-5), screenUv.y);
    return vec3f(texUv, z);
}

/// Reconstruct a world-space point from normalized texture UV [0,1]^2 and positive forward depth z.
/// Exact inverse of temporalProjectUV for points with forwardDepth > 0.
/// @use reconstructing world/previous positions from a depth buffer
/// @see temporalProjectUV
fn temporalUnprojectZ(texUv: vec2f, forwardDepth: f32, ro: vec3f, cam: mat3x3f, focal: f32, aspect: f32) -> vec3f {
    let screenUv = (texUv * 2.0 - 1.0) * vec2f(aspect, 1.0);
    return ro + (forwardDepth / max(focal, 1e-5)) * (cam * vec3f(screenUv, focal));
}

/// Project an infinitely distant ray direction (e.g. sky) into normalized texture UV [0,1]^2.
/// Returns vec3f(texUv, dot(rd, cam[2])); z <= 0 means the direction is behind the camera.
/// @use reprojecting sky pixels and infinitely distant backgrounds
fn temporalProjectDirection(rd: vec3f, cam: mat3x3f, focal: f32, aspect: f32) -> vec3f {
    let z = dot(rd, cam[2]);
    if (z <= 1e-5) { return vec3f(-1.0, -1.0, z); }
    let screenUv = focal * vec2f(dot(rd, cam[0]), dot(rd, cam[1])) / z;
    let texUv = 0.5 + 0.5 * vec2f(screenUv.x / max(aspect, 1e-5), screenUv.y);
    return vec3f(texUv, z);
}

/// Virtual 3D hit position for specular reflection reprojection using reflected ray length.
/// Places the virtual image at hitPos + normalize(hitPos - ro) * reflRayLen, which equals the
/// mirror reflection of (hitPos + reflect(V, n) * reflRayLen) across the tangent plane at hitPos.
/// @use planar water reflections, wet slate reflections, glossy mirror reprojection
/// @see 0beqz realism-effects (virtual reflection hit via ray length)
fn temporalVirtualReflectionHit(ro: vec3f, hitPos: vec3f, reflRayLen: f32) -> vec3f {
    let delta = hitPos - ro;
    let len = length(delta);
    let dir = select(vec3f(0.0, 0.0, 1.0), delta / len, len > 1e-6);
    return hitPos + dir * max(reflRayLen, 0.0);
}

/// Check whether a reflection ray is flat and long enough for virtual-hit reprojection.
/// High surface curvature breaks planar virtual-image parallax.
/// @use gating reflection reprojection vs surface-hit fallback
fn temporalReflectionValid(curvature: f32, reflRayLen: f32, maxCurvature: f32) -> bool {
    return curvature <= maxCurvature && reflRayLen > 0.01;
}

/// True when normalized texture UV lies inside the [0, 1]^2 viewport.
/// @use screen-bounds rejection during temporal reprojection
fn temporalInBounds(texUv: vec2f) -> bool {
    return texUv.x >= 0.0 && texUv.x <= 1.0 && texUv.y >= 0.0 && texUv.y <= 1.0;
}

/// Disocclusion test comparing expected reprojected depth with sampled previous-frame depth.
/// Negative depths represent sky; sky-to-geometry or geometry-to-sky transitions are rejected.
/// @use disocclusion detection, rejecting stale foreground/background history
/// @see SamG-Coder SmartImposter-WebGPU temporal.wgsl
fn temporalDepthValid(expectedDepth: f32, prevDepth: f32, relTol: f32, absTol: f32) -> bool {
    let curSky = expectedDepth < 0.0;
    let prevSky = prevDepth < 0.0;
    if (curSky != prevSky) { return false; }
    if (curSky && prevSky) { return true; }
    return abs(prevDepth - expectedDepth) <= relTol * expectedDepth + absTol;
}

/// Feature/material ID match test with tolerance for floating-point render-target storage.
/// @use preventing history bleeding across distinct materials (e.g. reed vs water reflection)
fn temporalFeatureValid(curId: f32, prevId: f32) -> bool {
    return abs(curId - prevId) < 0.25;
}

/// Update temporal history age in frames, clamping to [1, maxAge] and resetting to 1 on cuts or invalid history.
/// @use tracking convergence age and visualizing disocclusion recovery
fn temporalHistoryAge(prevAge: f32, valid: bool, reset: bool, maxAge: f32) -> f32 {
    if (reset || !valid) { return 1.0; }
    return clamp(prevAge + 1.0, 1.0, max(maxAge, 1.0));
}

/// Current-frame blend alpha in [clamp(minAlpha, 0, 1), 1]: 1/age while ramping, floored at minAlpha.
/// Returns 1.0 on cut or invalid history so stale frames contribute zero weight.
/// @use exponential moving average with fast cold-start convergence
fn temporalBlendWeight(age: f32, minAlpha: f32, valid: bool, reset: bool) -> f32 {
    if (reset || !valid || age <= 1.0) { return 1.0; }
    return saturate(max(1.0 / age, minAlpha));
}

/// Compress linear HDR color by max channel (Reinhard-style) before neighborhood variance clamping.
/// @use preventing bright specular highlights from distorting temporal clamping bounds
/// @see SamG-Coder SmartImposter-WebGPU temporal.wgsl
fn temporalToneCompress(c: vec3f) -> vec3f {
    let safe = max(c, vec3f(0.0));
    let m = max(safe.r, max(safe.g, safe.b));
    return safe / (1.0 + m);
}

/// Exact inverse of temporalToneCompress for clamped HDR colors.
/// @use restoring linear HDR radiance after temporal clamping and blending
fn temporalToneExpand(c: vec3f) -> vec3f {
    let safe = max(c, vec3f(0.0));
    let m = max(safe.r, max(safe.g, safe.b));
    return safe / max(1.0 - m, 1e-4);
}

/// Convert linear RGB to YCoCg for tighter chroma-preserving neighborhood bounds.
/// @use temporal anti-aliasing and variance clamping
fn temporalRgbToYCoCg(c: vec3f) -> vec3f {
    let co = c.r - c.b;
    let tmp = c.b + 0.5 * co;
    let cg = c.g - tmp;
    let y = tmp + 0.5 * cg;
    return vec3f(y, co, cg);
}

/// Convert YCoCg back to linear RGB.
/// @use temporal anti-aliasing and variance clamping
fn temporalYCoCgToRgb(ycocg: vec3f) -> vec3f {
    let tmp = ycocg.x - 0.5 * ycocg.z;
    let g = ycocg.z + tmp;
    let b = tmp - 0.5 * ycocg.y;
    let r = b + ycocg.y;
    return vec3f(r, g, b);
}

/// Clamp history color against a 3x3 neighborhood mean and standard deviation (variance clipping).
/// @use suppressing ghosting trails during wind motion or subpixel parallax
fn temporalClipVariance(hist: vec3f, meanVal: vec3f, sigmaVal: vec3f, gamma: f32) -> vec3f {
    let lo = meanVal - gamma * max(sigmaVal, vec3f(0.0));
    let hi = meanVal + gamma * max(sigmaVal, vec3f(0.0));
    return clamp(hist, lo, hi);
}

/// Rec.709 linear luminance for motion-compensated shimmer and flicker evaluation.
/// @use temporal stability metrics, LOD shimmer comparison
fn temporalLuminance(linearRgb: vec3f) -> f32 {
    return dot(linearRgb, vec3f(0.2126, 0.7152, 0.0722));
}
