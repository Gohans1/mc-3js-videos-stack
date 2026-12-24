//! tonemap: map scene-linear HDR to display range. Every function here takes linear input (after exposure) and
//! returns LINEAR [0,1]. Then apply linearToSrgb exactly once.
//! Recommended chain: col *= exposure; col = tonemapAgX(col); col = linearToSrgb(col); add dither.
//! Choosing: AgX (default) for 3D scenes, glows, fire, suns and volumes; its highlights roll off to white without
//! hue skews. tonemapNeutral for 2D, product shots and palette-faithful work. ACES for the saturated filmic look.

/// AgX: log encoding plus a sigmoid inside an inset/outset gamut. Mid-grey 0.18 maps to about 0.5 display.
/// Minimal implementation after Troy Sobotka's AgX and Benjamin Wrensch's polynomial fit (both MIT).
/// @use default tonemapper for 3D, emissive glows, fire, neon, skies, clouds
/// @see https://iolite-engine.com/blog_posts/minimal_agx_implementation
fn tonemapAgX(c_in: vec3f) -> vec3f {
    var c = c_in;
    const inset = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                            0.0784335999999992, 0.878468636469772, 0.0784336,
                            0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const outset = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                             -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                             -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    const minEv: f32 = -12.47393;
    const maxEv: f32 = 4.026069;
    c = inset * max(c, vec3f(0.0));
    c = saturate((log2(max(c, vec3f(1e-10))) - minEv) / (maxEv - minEv));
    let x2 = c * c;
    let x4 = x2 * x2;
    c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
    c = outset * c;
    return pow(max(c, vec3f(0.0)), vec3f(2.2));
}

/// AgX with the "punchy" look (more contrast and saturation) for stylized art.
/// @use stylized 3D, saturated sunsets, toy-like renders
fn tonemapAgXPunchy(c_in: vec3f) -> vec3f {
    var c = c_in;
    const inset = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                            0.0784335999999992, 0.878468636469772, 0.0784336,
                            0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const outset = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                             -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                             -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    const minEv: f32 = -12.47393;
    const maxEv: f32 = 4.026069;
    c = inset * max(c, vec3f(0.0));
    c = saturate((log2(max(c, vec3f(1e-10))) - minEv) / (maxEv - minEv));
    let x2 = c * c;
    let x4 = x2 * x2;
    c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
    c = pow(max(c, vec3f(0.0)), vec3f(1.35));
    let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = luma + 1.4 * (c - luma);
    c = outset * c;
    return pow(max(c, vec3f(0.0)), vec3f(2.2));
}

/// Khronos PBR Neutral: leaves [0, ~0.76] almost untouched and compresses only highlights, preserving hue.
/// @use 2D art, palette-faithful scenes, product renders, UI glow
/// @see https://github.com/KhronosGroup/ToneMapping
fn tonemapNeutral(c_in: vec3f) -> vec3f {
    var c = c_in;
    const startCompression: f32 = 0.76;
    const desaturation: f32 = 0.15;
    c = max(c, vec3f(0.0));
    let x = min(c.r, min(c.g, c.b));
    let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
    c -= offset;
    let peak = max(c.r, max(c.g, c.b));
    if (peak < startCompression) { return c; }
    const d: f32 = 1.0 - startCompression;
    let newPeak = 1.0 - d * d / (peak + d - startCompression);
    c *= newPeak / peak;
    let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return mix(c, vec3f(newPeak), g);
}

/// Stephen Hill's ACES fit (RRT + ODT, sRGB primaries). Contrasty and saturated; blues drift purple when very bright.
/// Darker than AgX at the same exposure: multiply the input by about 1.6 to compensate.
/// @use the classic "filmic game" look
/// @see https://github.com/TheRealMJP/BakingLab/blob/master/BakingLab/ACES.hlsl
fn tonemapACES(c_in: vec3f) -> vec3f {
    var c = c_in;
    c = max(c, vec3f(0.0)) * mat3x3f(0.59719, 0.35458, 0.04823,
                           0.07600, 0.90834, 0.01566,
                           0.02840, 0.13383, 0.83777);
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    c = c * mat3x3f(1.60475, -0.53108, -0.07367,
                 -0.10208, 1.10813, -0.00605,
                 -0.00327, -0.07276, 1.07602);
    return saturate(c);
}

/// Extended Reinhard on luminance: maps `white` to 1 and preserves hue. Simple and predictable.
/// @use quick previews, soft low-contrast looks
fn tonemapReinhard(c_in: vec3f, white: f32) -> vec3f {
    var c = c_in;
    c = max(c, vec3f(0.0));
    let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    let lt = l * (1.0 + l / (white * white)) / (1.0 + l);
    return saturate(c * (lt / max(l, 1e-6)));
}
