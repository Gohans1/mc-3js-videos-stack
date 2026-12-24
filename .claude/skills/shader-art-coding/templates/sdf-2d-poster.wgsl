// Flat-graphic poster: dusk sky, striped sun, layered ridges, foliage and stars, all from 2D distance fields.
// Shows: 2D SDF primitives, antialiasing with a fixed pixel size, Oklab gradients, polar repetition for petals,
// per-cell randomness, layered composition back-to-front, film grain, Neutral tonemap for palette fidelity.
// @render time=3.0

const DEBUG_MODE: i32 = 0;   // 0 final | 1 distance field of the foliage layer | 5 layer masks

// ---- palette (sRGB picks, decoded to linear before use) ----
const SKY_TOP = vec3f(0.13, 0.10, 0.30);
const SKY_HORIZON = vec3f(0.98, 0.52, 0.36);
const SUN = vec3f(1.0, 0.86, 0.55);
const RIDGE_FAR = vec3f(0.55, 0.30, 0.42);
const RIDGE_NEAR = vec3f(0.20, 0.12, 0.26);
const FOLIAGE = vec3f(0.07, 0.05, 0.12);

// Ridge silhouette: y below the line is "inside". Returns an approximate signed distance (good enough for AA).
fn ridge(uv: vec2f, base: f32, amp: f32, freq: f32, seed: f32) -> f32 {
    let h = base + amp * fbm2d(vec2f(uv.x * freq + seed, seed), 5);
    return (uv.y - h) / sqrt(1.0 + 4.0 * amp * amp * freq * freq);   // divide by an approximate slope bound
}

// A palm-like plant: a curved trunk plus a fan of vesica leaves around its crown.
fn plant(p: vec2f) -> f32 {
    let trunk = sdQuadraticBezier2d(p, vec2f(0.0, -1.0), vec2f(0.12, -0.45), vec2f(0.02, 0.0)) - 0.025;
    var q = p - vec2f(0.02, 0.0);
    q = domPolar(q, 9.0);                 // 9 leaves, each pointing along +X in its sector
    q.y += 0.06 * q.x * q.x;              // droop
    let leaf = sdVesica((q - vec2f(0.24, 0.0)).yx, 0.32, 0.27);
    return min(trunk, leaf);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let px = 2.0 / frame.resolution.y;

    // sky: perceptual gradient
    var col = mixOklab(srgbToLinear(SKY_HORIZON), srgbToLinear(SKY_TOP), smoothstep(-0.3, 1.0, uv.y));

    // stars: one random star per grid cell, fading toward the horizon
    let cell = floor(uv * 18.0);
    let rnd = hash32(cell);
    let star = sdCircle(uv * 18.0 - cell - 0.2 - 0.6 * rnd.xy, 0.02 + 0.05 * rnd.z * rnd.z) / 18.0;
    let twinkle = 0.6 + 0.4 * sin(frame.time * (1.0 + 3.0 * rnd.z) + 6.0 * rnd.x);
    col += vec3f(1.0, 0.95, 0.9) * fillAAPx(star, px) * smoothstep(0.1, 0.8, uv.y) * twinkle;

    // sun with retro gaps that thicken toward its bottom edge
    let sp = uv - vec2f(0.42, 0.18);
    let sun = sdCircle(sp, 0.36);
    let gaps = filteredStripes(sp.y * 14.0 + 0.5, px * 14.0);
    let gapMask = mix(1.0, gaps, 1.0 - smoothstep(-0.3, 0.0, sp.y));
    col = mix(col, srgbToLinear(SUN) * 1.6, fillAAPx(sun, px) * gapMask);
    col += srgbToLinear(SUN) * 0.25 * exp(-6.0 * max(sun, 0.0));   // glow

    // ridges, back to front
    col = mix(col, srgbToLinear(RIDGE_FAR), fillAAPx(ridge(uv, -0.1, 0.18, 1.2, 3.0), px));
    col = mix(col, mixOklab(srgbToLinear(RIDGE_FAR), srgbToLinear(RIDGE_NEAR), 0.6),
              fillAAPx(ridge(uv, -0.32, 0.14, 1.8, 11.0), px));
    col = mix(col, srgbToLinear(RIDGE_NEAR), fillAAPx(ridge(uv, -0.55, 0.10, 2.6, 23.0), px));

    // foreground plants
    let plants = min(plant((uv - vec2f(-0.95, 0.15)) / 0.9) * 0.9, plant((uv - vec2f(1.25, -0.05)) * vec2f(-1.0, 1.0) / 0.7) * 0.7);
    col = mix(col, srgbToLinear(FOLIAGE), fillAAPx(plants, px));

    if (DEBUG_MODE == 1) {
        fragColor = vec4f(debugDistance(plants), 1.0);
        return fragColor;
    } else if (DEBUG_MODE == 5) {
        fragColor = vec4f(fillAAPx(sun, px), fillAAPx(ridge(uv, -0.1, 0.18, 1.2, 3.0), px), fillAAPx(plants, px), 1.0);
        return fragColor;
    }

    // finish: grain in linear, palette-faithful tonemap, encode, dither
    col = filmGrain(col, 0.04, hash13(vec3f(fragCoord, f32(frame.index))) * 2.0 - 1.0);
    col = linearToSrgb(tonemapNeutral(col)) + ditherTPDF(fragCoord, frame.index);
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
