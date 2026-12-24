//! splat: anisotropic 3D Gaussian primitives, EWA covariance projection, finite eigenvalue validation,
//! minimum screen footprint clamping with energy-preserving opacity compensation, and near-plane guards.
//! Formulas follow Zwicker et al. (EWA Splatting, 2001/2002) and Kerbl et al. (3DGS, 2023), with
//! near-plane rejection and eigenvalue checks inspired by Michael Moroz (VRChatGaussianSplatting).

/// Build a symmetric 3D covariance matrix aligned to `axis` with longitudinal std-dev `sigmaAlong`
/// and transverse std-dev `sigmaAcross` (both in world units).
/// @use anisotropic filaments, grass blades, hair segments, stretched pollen grains
fn splatCov3DAxis(axis: vec3f, sigmaAlong: f32, sigmaAcross: f32) -> mat3x3f {
    let len2 = dot(axis, axis);
    let u = select(vec3f(0.0, 1.0, 0.0), axis * inverseSqrt(len2), len2 > 1e-12);
    let s1 = max(sigmaAlong, 1e-6);
    let s2 = max(sigmaAcross, 1e-6);
    let v1 = s1 * s1;
    let v2 = s2 * s2;
    return v2 * mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0)) + (v1 - v2) * mat3x3f(u * u.x, u * u.y, u * u.z);
}

/// Build a symmetric 3D covariance matrix from an orthonormal frame `basis` and per-axis std-devs `sigma`.
/// @use oriented 3D ellipsoids with three distinct semi-axes
fn splatCov3DRotated(basis: mat3x3f, sigma: vec3f) -> mat3x3f {
    let s = max(sigma, vec3f(1e-6));
    let m = mat3x3f(basis[0] * s.x, basis[1] * s.y, basis[2] * s.z);
    return m * transpose(m);
}

/// Eigenvalues (lambdaMax, lambdaMin) of a symmetric 2x2 covariance stored as vec3f(xx, xy, yy).
/// Uses the sum-of-squares discriminant to avoid catastrophic cancellation when eigenvalues are close.
/// @use ellipse semi-axis bounds, anisotropy diagnostics, footprint validation
fn splatEigenvalues2D(cov2D: vec3f) -> vec2f {
    let mid = 0.5 * (cov2D.x + cov2D.z);
    let halfDiff = 0.5 * (cov2D.x - cov2D.z);
    let rad = sqrt(max(halfDiff * halfDiff + cov2D.y * cov2D.y, 0.0));
    return vec2f(mid + rad, mid - rad);
}

/// Validate that a projected 2x2 covariance has finite entries, strictly positive eigenvalues,
/// and major variance at most `maxVarPx` (guarding against near-plane giant-quad blowups).
/// @use rejecting degenerate or exploding splats before rasterization
/// @see Michael Moroz, VRChatGaussianSplatting GSMath.cginc#L74 (original GLSL validation)
fn splatValidCov2D(cov2D: vec3f, maxVarPx: f32) -> bool {
    if (((bitcast<u32>(cov2D.x) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(cov2D.y) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(cov2D.z) & 0x7fffffffu) > 0x7f800000u) ||
        ((bitcast<u32>(cov2D.x) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(cov2D.y) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(cov2D.z) & 0x7fffffffu) == 0x7f800000u)) {
        return false;
    }
    let lam = splatEigenvalues2D(cov2D);
    return lam.x > 0.0 && lam.y > 0.0 && lam.x <= maxVarPx;
}

/// Clamp a projected 2D covariance (in px^2) with an isotropic low-pass variance `minVarPx`,
/// returning vec4f(invCovXX, invCovXY, invCovYY, radius3SigmaPx) and the energy-preserving
/// `opacityScale` = sqrt(det(raw) / det(clamped)). Returns vec4f(0) and opacityScale = 0 on invalid input.
/// @use preventing subpixel shimmer and vanishing while conserving integrated screen opacity
/// @see Zwicker et al. (2002) EWA low-pass filter; Yu et al. (2024) Mip-Splatting energy compensation
fn splatClampFootprint(cov2D: vec3f, minVarPx: f32, maxVarPx: f32, opacityScale: ptr<function, f32>) -> vec4f {
    *opacityScale = 0.0;
    if (!splatValidCov2D(cov2D, maxVarPx)) { return vec4f(0.0); }
    let lamRaw = splatEigenvalues2D(cov2D);
    let vMin = max(minVarPx, 1e-6);
    let covF = cov2D + vec3f(vMin, 0.0, vMin);
    let lamF = splatEigenvalues2D(covF);
    if (lamF.x > maxVarPx || lamF.y <= 0.0) { return vec4f(0.0); }
    let detRaw = max(lamRaw.x * lamRaw.y, 0.0);
    let detF = max(lamF.x * lamF.y, 1e-12);
    *opacityScale = saturate(sqrt(detRaw / detF));
    let conic = vec3f(covF.z, -covF.y, covF.x) / detF;
    if (((bitcast<u32>(conic.x) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(conic.y) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(conic.z) & 0x7fffffffu) > 0x7f800000u) ||
        ((bitcast<u32>(conic.x) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(conic.y) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(conic.z) & 0x7fffffffu) == 0x7f800000u)) {
        *opacityScale = 0.0;
        return vec4f(0.0);
    }
    return vec4f(conic, 3.0 * sqrt(max(lamF.x, 0.0)));
}

/// Project a world-space 3D Gaussian (pWorld, cov3D) into screen-pixel EWA ellipse parameters.
/// `cam` is cameraMatrix(ro, ta, roll); `focal` is fovToFocal(fovDeg); `resolution` is frame.resolution.
/// Rejects splats crossing or behind `nearZ` BEFORE Jacobian evaluation, fades smoothly across `nearFade`,
/// clamps peripheral Jacobian slopes, validates finite positive eigenvalues, and compensates opacity.
/// Outputs `centerPx` (relative to screen center), `conic` (inv cov2D), `radiusPx`, `viewDepth`, `opacityComp`.
/// @use real-time 3D Gaussian splatting of filaments, pollen, hair, particles
/// @see Zwicker et al. (2002); Michael Moroz, VRChatGaussianSplatting GSMath.cginc#L74 (original GLSL)
fn splatProject2D(pWorld: vec3f, cov3D: mat3x3f, ro: vec3f, cam: mat3x3f, focal: f32, resolution: vec2f,
                  nearZ: f32, nearFade: f32, minVarPx: f32, maxRadiusPx: f32,
                  centerPx: ptr<function, vec2f>, conic: ptr<function, vec3f>, radiusPx: ptr<function, f32>, viewDepth: ptr<function, f32>, opacityComp: ptr<function, f32>
) -> bool {
    *centerPx = vec2f(0.0);
    *conic = vec3f(0.0);
    *radiusPx = 0.0;
    *opacityComp = 0.0;

    let t = transpose(cam) * (pWorld - ro);
    *viewDepth = t.z;
    if (((bitcast<u32>(t.x) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(t.y) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(t.z) & 0x7fffffffu) > 0x7f800000u) || ((bitcast<u32>(t.x) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(t.y) & 0x7fffffffu) == 0x7f800000u) || ((bitcast<u32>(t.z) & 0x7fffffffu) == 0x7f800000u)) {
        return false;
    }
    let nz = max(nearZ, 1e-4);
    if (t.z <= nz) { return false; }

    let covView = transpose(cam) * cov3D * cam;
    let sigmaZ = sqrt(max(covView[2][2], 0.0));
    let fadeSpan = max(nearFade, 1.25 * sigmaZ);
    let nearAlpha = select(1.0, smoothstep(nz, nz + fadeSpan, t.z), fadeSpan > 1e-5);
    if (nearAlpha <= 1e-4) { return false; }

    let f = max(focal, 1e-4);
    let aspect = resolution.x / max(resolution.y, 1.0);
    let limY = 1.35 / f;
    let limX = limY * aspect;
    let invZ = 1.0 / t.z;
    let tx = clamp(t.x * invZ, -limX, limX) * t.z;
    let ty = clamp(t.y * invZ, -limY, limY) * t.z;

    let fPx = 0.5 * f * resolution.y;
    *centerPx = fPx * t.xy * invZ;

    let invZ2 = invZ * invZ;
    let J0 = vec3f(fPx * invZ, 0.0, -fPx * tx * invZ2);
    let J1 = vec3f(0.0, fPx * invZ, -fPx * ty * invZ2);
    let cov2D = vec3f(dot(J0, covView * J0), dot(J0, covView * J1), dot(J1, covView * J1));

    let maxVarPx = (maxRadiusPx / 3.0) * (maxRadiusPx / 3.0);
    var comp = 0.0;
    let clamped = splatClampFootprint(cov2D, minVarPx, maxVarPx, &comp);
    if (comp <= 0.0 || clamped.w <= 0.0) { return false; }

    if (abs((*centerPx).x) > 0.5 * resolution.x + clamped.w ||
        abs((*centerPx).y) > 0.5 * resolution.y + clamped.w) {
        return false;
    }

    *conic = clamped.xyz;
    *radiusPx = clamped.w;
    *opacityComp = comp * nearAlpha;
    return (*opacityComp) > 1e-4;
}

/// Evaluate the 2D elliptical Gaussian weight at `pixelOffsetPx = fragPx - centerPx` for `conic` = inv(cov2D).
/// Smoothly tapers to 0 at 3 sigma (Mahalanobis^2 = 9) to avoid hard bounding-ellipse rings.
/// @use rasterizing projected 2D Gaussian splats
fn splatEval2D(pixelOffsetPx: vec2f, conic: vec3f) -> f32 {
    let q = conic.x * pixelOffsetPx.x * pixelOffsetPx.x
            + 2.0 * conic.y * pixelOffsetPx.x * pixelOffsetPx.y
            + conic.z * pixelOffsetPx.y * pixelOffsetPx.y;
    if (q < 0.0 || q >= 9.0) { return 0.0; }
    return exp(-0.5 * q) * (1.0 - smoothstep(6.25, 9.0, q));
}

/// Accumulate one front-to-back alpha-blended splat contribution into radiance and transmittance.
/// @use compositing depth-sorted Gaussian splats in front-to-back order
fn splatFrontToBackStep(accumCol: ptr<function, vec3f>, transmittance: ptr<function, f32>, radiance: vec3f, alpha: f32) {
    let a = saturate(alpha);
    *accumCol += (*transmittance) * a * radiance;
    *transmittance *= (1.0 - a);
}
