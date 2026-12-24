//! debug: visualize intermediate fields. The pack's DEBUG_MODE convention:
//!   0 final render | 1 distance field / contours | 2 normals | 3 material ids
//!   4 step count / depth | 5 masks / density | 6 lighting terms
//! Declare it as   const DEBUG_MODE: i32 = 0;   and test it with a plain `if`. The compiler drops the dead branches,
//! and the preview offers every mode the shader tests.

/// Distance field as contour bands: warm outside, cool inside, white zero line. Bands are 0.1 units apart.
/// @use checking SDF scale, smoothness, wrong signs, bad blends (kinked or bunched contours)
fn debugDistance(d: f32) -> vec3f {
    var col = select(vec3f(0.4, 0.7, 0.85), vec3f(0.9, 0.6, 0.3), d > 0.0);
    col *= 1.0 - exp(-4.0 * abs(d));
    col *= 0.8 + 0.2 * cos(TAU * d / 0.1);
    return mix(col, vec3f(1.0), 1.0 - smoothstep(0.0, 0.01, abs(d)));
}

/// Normal as RGB.
/// @use spotting seams, flipped normals, noisy normals
fn debugNormal(n: vec3f) -> vec3f { return 0.5 + 0.5 * n; }

/// Distinct color per integer id.
/// @use material ids, cell ids, instance ids
fn debugIdColor(id: f32) -> vec3f {
    return 0.55 + 0.45 * cos(TAU * (0.618034 * id + vec3f(0.0, 0.33, 0.67)));
}

/// Heat ramp for a value in [0,1]: black, blue, magenta, orange, yellow, white.
/// @use step counts (steps / maxSteps), depth, cost, any scalar mask
fn debugHeat(t_in: f32) -> vec3f {
    var t = t_in;
    t = saturate(t);
    return saturate(vec3f(1.5 * t, 1.6 * t * t * t - 0.1, 0.9 * sin(PI * t) + 0.2 * t * t));
}
