//! post: antialiasing helpers, supersampling offsets, lens effects, grain and dithering, all single-pass.
//! Order of a finished frame: (per AA sample) exposure, vignette, grain -> tonemap -> average samples ->
//! linearToSrgb -> dither. See references/rendering-pipeline.md.

/// Antialiased fill of a 2D SDF: 1 inside, 0 outside, box-filtered across one pixel. Uses screen derivatives,
/// so call it outside non-uniform branches and loops. For a fixed pixel size use fillAAPx(d, px).
/// @use 2D shapes, icons, text-like strokes, UI, masks with crisp edges
fn fillAA(d: f32) -> f32 {
    let w = length(vec2f(dpdx(d), dpdy(d)));
    return saturate(0.5 - d / max(w, 1e-6));
}

/// Antialiased fill with an explicit pixel size px (e.g. 2.0 / frame.resolution.y for the standard uv). Safe in loops and branches.
/// @use 2D shapes evaluated inside loops, layered compositions
fn fillAAPx(d: f32, px: f32) -> f32 { return saturate(0.5 - d / px); }

/// Antialiased stroke of half-width hw around the zero line of a 2D SDF.
/// @use outlines, line art, rings, wireframes, contour lines
fn strokeAA(d: f32, hw: f32, px: f32) -> f32 { return fillAAPx(abs(d) - hw, px); }

/// Subpixel offset in [-0.5, 0.5)^2 for sample i of a supersampling loop (R2 low-discrepancy sequence).
/// Better coverage than a regular grid for any sample count.
/// @use AA loops: for (int i = 0; i < N; i++) { vec2 o = aaOffset(i); ... mainColor(fragCoord + o) }
fn aaOffset(i: i32) -> vec2f {
    return fract(0.5 + f32(i) * vec2f(0.7548776662, 0.5698402910)) - 0.5;
}

/// Natural (cos^4) vignette for a pinhole camera: uv is the screen point, focal the camera focal length.
/// Wider lenses vignette more. Multiply HDR color before tonemapping.
/// @use photographic falloff, framing, cinematic looks
fn vignette(uv: vec2f, focal: f32) -> f32 {
    let f2 = focal * focal;
    let k = f2 / (f2 + dot(uv, uv));
    return k * k;
}

/// Signal-dependent film grain: noise grows with sqrt(intensity), as photon noise does. n should be zero-mean
/// noise (e.g. hash13(vec3f(fragCoord, frame.index)) * 2 - 1). Apply in linear HDR before tonemapping.
/// @use filmic texture, hiding banding, analog looks
fn filmGrain(col: vec3f, amount: f32, n: f32) -> vec3f {
    return col + amount * sqrt(max(col, vec3f(0.0))) * n;
}

/// Triangular-PDF dither of +-1 LSB for 8-bit output. Add AFTER linearToSrgb, right before writing fragColor.
/// @use removing banding in skies, fog, vignettes and dark gradients
fn ditherTPDF(fragCoord: vec2f, frame_: i32) -> vec3f {
    let r = hash22(floor(fragCoord) + 7919.0 * f32(frame_ % 1024));
    return vec3f((r.x + r.y - 1.0) / 255.0);
}
