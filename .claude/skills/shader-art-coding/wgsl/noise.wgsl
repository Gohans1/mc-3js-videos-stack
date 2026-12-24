//! noise: value, gradient and simplex noise (2D/3D, analytic derivatives), fBm, turbulence and billow, domain warping,
//! curl flow, Voronoi, dithering.
//! Every function here is texture-free and original. The math follows the cited articles.
//! Ranges are approximate unless stated. Noise built on integer hashes stays stable at large coordinates
//! until float precision runs out (|p| around 1e5). Re-center long animations with mod/fract on time.

/// Quintic fade 6t^5 - 15t^4 + 10t^3: C2-continuous interpolation weights for lattice noise.
/// @use custom lattice noises, smooth cell interpolation
fn quinticFade2d(f: vec2f) -> vec2f { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
fn quinticFade3d(f: vec3f) -> vec3f { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }

/// Derivative of quinticFade: 30 t^2 (t - 1)^2.
/// @use analytic noise derivatives
fn quinticFadeDeriv2d(f: vec2f) -> vec2f { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }
fn quinticFadeDeriv3d(f: vec3f) -> vec3f { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }

/// 2D value noise with analytic derivatives. Returns vec3f(value, d/dx, d/dy).
/// @use terrain base layers, cheap clouds, anything needing normals without finite differences
/// @range value in [0,1]
/// @see https://iquilezles.org/articles/morenoise/
fn valueNoiseD(p: vec2f) -> vec3f {
    let i = floor(p);
    let f = fract(p);
    let u = quinticFade2d(f);
    let du = quinticFadeDeriv2d(f);
    let a = hash12(i);
    let b = hash12(i + vec2f(1.0, 0.0));
    let c = hash12(i + vec2f(0.0, 1.0));
    let d = hash12(i + vec2f(1.0, 1.0));
    let k1 = b - a;
    let k2 = c - a;
    let k3 = a - b - c + d;
    return vec3f(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
                du * vec2f(k1 + k3 * u.y, k2 + k3 * u.x));
}

/// 2D value noise.
/// @use soft blotches, low-frequency color variation
/// @range [0,1]
fn valueNoise2d(p: vec2f) -> f32 { return valueNoiseD(p).x; }

/// 3D value noise.
/// @use volumetric density, animated 2D noise (use z = time)
/// @range [0,1]
fn valueNoise3d(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = quinticFade3d(f);
    return mix(mix(mix(hash13(i + vec3f(0, 0, 0)), hash13(i + vec3f(1, 0, 0)), u.x),
                   mix(hash13(i + vec3f(0, 1, 0)), hash13(i + vec3f(1, 1, 0)), u.x), u.y),
               mix(mix(hash13(i + vec3f(0, 0, 1)), hash13(i + vec3f(1, 0, 1)), u.x),
                   mix(hash13(i + vec3f(0, 1, 1)), hash13(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
}

/// Unit gradient for a 2D lattice point.
fn latticeGradient(cell: vec2f) -> vec2f {
    let a = TAU * hash12(cell);
    return vec2f(cos(a), sin(a));
}

/// 2D gradient (Perlin-style) noise with analytic derivatives. Returns vec3f(value, d/dx, d/dy).
/// Gradient noise has less grid-aligned blockiness than value noise. Prefer it for fBm.
/// @use fBm, terrain with analytic normals, curl flow, marble and wood distortions
/// @range value in about [-0.7,0.7]
/// @see https://iquilezles.org/articles/gradientnoise/
fn gradientNoiseD2d(p: vec2f) -> vec3f {
    let i = floor(p);
    let f = fract(p);
    let u = quinticFade2d(f);
    let du = quinticFadeDeriv2d(f);
    let ga = latticeGradient(i);
    let gb = latticeGradient(i + vec2f(1.0, 0.0));
    let gc = latticeGradient(i + vec2f(0.0, 1.0));
    let gd = latticeGradient(i + vec2f(1.0, 1.0));
    let va = dot(ga, f);
    let vb = dot(gb, f - vec2f(1.0, 0.0));
    let vc = dot(gc, f - vec2f(0.0, 1.0));
    let vd = dot(gd, f - vec2f(1.0, 1.0));
    let k = va - vb - vc + vd;
    let value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
    let deriv = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
               + du * (vec2f(vb - va, vc - va) + u.yx * k);
    return vec3f(value, deriv);
}

/// 2D gradient noise.
/// @use general-purpose smooth noise
/// @range about [-0.7,0.7]
fn gradientNoise2d(p: vec2f) -> f32 { return gradientNoiseD2d(p).x; }

/// 2D simplex noise with analytic gradient. Returns vec3f(value, d/dx, d/dy).
/// Sums three radial kernels (0.5 - r^2)^4 on a triangular lattice instead of blending four square-cell corners, so it
/// has fewer axis-aligned artifacts than gradientNoise. rotation (radians) spins every lattice gradient: animating it
/// gives flow noise that churns in place instead of sliding (Perlin and Neyret 2001). Scaled so |value| <= 1 exactly.
/// @use flowing water and lava (animate rotation), ripples with analytic normals, isotropic fBm, swirling fields
/// @range value in [-1,1]
/// @see Gustavson, "Simplex noise demystified" (2005); Gustavson and McEwan, JCGT 11(1), 2022 (psrdnoise)
fn simplexNoiseDRotated(p: vec2f, rotation: f32) -> vec3f {
    const SKEW: f32 = 0.36602540378;     // (sqrt(3) - 1) / 2: square lattice -> triangle lattice
    const UNSKEW: f32 = 0.21132486541;   // (3 - sqrt(3)) / 6
    let cell = floor(p + (p.x + p.y) * SKEW);
    let d0 = p - cell + (cell.x + cell.y) * UNSKEW;
    let o = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), d0.x > d0.y);   // which of the cell's two triangles holds p
    let corners = array<vec2f, 3>(cell, cell + o, cell + 1.0);
    let offsets = array<vec2f, 3>(d0, d0 - o + UNSKEW, d0 - 1.0 + 2.0 * UNSKEW);
    let spin = rot2(rotation);
    var sum = vec3f(0.0);
    for (var k = 0; k < 3; k++) {
        let d = offsets[k];
        let t = max(0.5 - dot(d, d), 0.0);
        let g = spin * latticeGradient(corners[k]);
        let gd = dot(g, d);
        let t3 = t * t * t;
        // value t^4 (g.d); gradient t^4 g - 8 t^3 (g.d) d
        sum += vec3f(t3 * t * gd, t3 * t * g - 8.0 * t3 * gd * d);
    }
    return 99.2 * sum;   // 1 / max over the simplex of sum t^4 |d|
}
fn simplexNoiseD(p: vec2f) -> vec3f { return simplexNoiseDRotated(p, 0.0); }

/// 2D simplex noise.
/// @use isotropic smooth noise, fBm layers without grid alignment
/// @range [-1,1]
fn simplexNoise(p: vec2f) -> f32 { return simplexNoiseDRotated(p, 0.0).x; }

/// Dot product of a hashed 3D gradient with the offset to its lattice corner.
fn latticeGradDot(cell: vec3f, corner: vec3f, f: vec3f) -> f32 {
    let g = hash33(cell + corner) * 2.0 - 1.0;
    return dot(g, f - corner);
}

/// 3D gradient noise.
/// @use clouds, smoke, solid textures (marble, wood), animated 2D noise (z = time)
/// @range about [-1,1]
/// @see https://iquilezles.org/articles/gradientnoise/
fn gradientNoise3d(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = quinticFade3d(f);
    return mix(mix(mix(latticeGradDot(i, vec3f(0, 0, 0), f), latticeGradDot(i, vec3f(1, 0, 0), f), u.x),
                   mix(latticeGradDot(i, vec3f(0, 1, 0), f), latticeGradDot(i, vec3f(1, 1, 0), f), u.x), u.y),
               mix(mix(latticeGradDot(i, vec3f(0, 0, 1), f), latticeGradDot(i, vec3f(1, 0, 1), f), u.x),
                   mix(latticeGradDot(i, vec3f(0, 1, 1), f), latticeGradDot(i, vec3f(1, 1, 1), f), u.x), u.y), u.z);
}

/// 3D gradient noise with analytic derivatives. Returns vec4f(value, d/dx, d/dy, d/dz); value equals gradientNoise(p).
/// The trilinear blend is expanded as a polynomial in the fade weights, so the gradient is the same blend of the corner
/// gradients plus the chain-rule term of the fade.
/// @use normals of noise-displaced surfaces without extra samples, 3D curl flow, slope-aware 3D fBm, lit nebulae
/// @range value in about [-1,1]
/// @see https://iquilezles.org/articles/gradientnoise/
fn gradientNoiseD3d(p: vec3f) -> vec4f {
    let i = floor(p);
    let f = fract(p);
    let u = quinticFade3d(f);
    let du = quinticFadeDeriv3d(f);
    let g000 = hash33(i) * 2.0 - 1.0;
    let g100 = hash33(i + vec3f(1, 0, 0)) * 2.0 - 1.0;
    let g010 = hash33(i + vec3f(0, 1, 0)) * 2.0 - 1.0;
    let g110 = hash33(i + vec3f(1, 1, 0)) * 2.0 - 1.0;
    let g001 = hash33(i + vec3f(0, 0, 1)) * 2.0 - 1.0;
    let g101 = hash33(i + vec3f(1, 0, 1)) * 2.0 - 1.0;
    let g011 = hash33(i + vec3f(0, 1, 1)) * 2.0 - 1.0;
    let g111 = hash33(i + vec3f(1, 1, 1)) * 2.0 - 1.0;
    let v000 = dot(g000, f);
    let v100 = dot(g100, f - vec3f(1, 0, 0));
    let v010 = dot(g010, f - vec3f(0, 1, 0));
    let v110 = dot(g110, f - vec3f(1, 1, 0));
    let v001 = dot(g001, f - vec3f(0, 0, 1));
    let v101 = dot(g101, f - vec3f(1, 0, 1));
    let v011 = dot(g011, f - vec3f(0, 1, 1));
    let v111 = dot(g111, f - vec3f(1, 1, 1));
    // value = v000 + kx u.x + ky u.y + kz u.z + kxy u.x u.y + kyz u.y u.z + kzx u.z u.x + kxyz u.x u.y u.z
    let kx = v100 - v000;
    let ky = v010 - v000;
    let kz = v001 - v000;
    let kxy = v000 - v100 - v010 + v110;
    let kyz = v000 - v010 - v001 + v011;
    let kzx = v000 - v100 - v001 + v101;
    let kxyz = -v000 + v100 + v010 - v110 + v001 - v101 - v011 + v111;
    let value = v000 + kx * u.x + ky * u.y + kz * u.z
                + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
    let grad = g000 + (g100 - g000) * u.x + (g010 - g000) * u.y + (g001 - g000) * u.z
              + (g000 - g100 - g010 + g110) * u.x * u.y
              + (g000 - g010 - g001 + g011) * u.y * u.z
              + (g000 - g100 - g001 + g101) * u.z * u.x
              + (-g000 + g100 + g010 - g110 + g001 - g101 - g011 + g111) * u.x * u.y * u.z
              + du * vec3f(kx + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
                          ky + kxy * u.x + kyz * u.z + kxyz * u.x * u.z,
                          kz + kyz * u.y + kzx * u.x + kxyz * u.x * u.y);
    return vec4f(value, grad);
}

const FBM_MAX_OCTAVES: i32 = 12;

/// Fractional Brownian motion over 2D gradient noise. Each octave is rotated to hide lattice alignment.
/// persistence 0.5 is the classic look (H = 1). Lower is smoother, higher is rougher.
/// @use clouds, terrain, dirt, roughness breakup, warping input
/// @range about [-1,1]
/// @see https://iquilezles.org/articles/fbm/
fn fbm2dWith(p_in: vec2f, octaves: i32, lacunarity: f32, persistence: f32) -> f32 {
    var p = p_in;
    const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    var sum = 0.0;
    var amp = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        sum += amp * gradientNoise2d(p);
        norm += amp;
        amp *= persistence;
        p = lacunarity * (octaveRotation * p) + vec2f(17.13, -3.71);
    }
    return 1.4 * sum / max(norm, 1e-8);
}

/// 2D fBm with the usual defaults (lacunarity 2.01 so octave peaks never re-align, persistence 0.5).
/// @use quick organic variation
/// @range about [-1,1]
fn fbm2d(p: vec2f, octaves: i32) -> f32 { return fbm2dWith(p, octaves, 2.01, 0.5); }

/// Screen-filtered 2D fBm with the same spectrum as fbm(p, octaves). Pass the pixel width in input lattice cells.
/// Each octave fades between 4 and 2 pixels per cell. Unresolved bands contribute their mean (zero).
/// @use distant rock grain, mineral strata, terrain snow masks, moving procedural materials
/// @see https://pbr-book.org/3ed-2018/Texture/Noise (footprint-based octave clamping)
fn fbmLod(p_in: vec2f, octaves: i32, footprint: f32) -> f32 {
    var p = p_in;
    let count = clamp(octaves, 0, FBM_MAX_OCTAVES);
    if (count == 0) { return 0.0; }
    var width = max(footprint, 0.0);
    var sum = 0.0;
    var amplitude = 1.0;
    const rotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= count || width >= 0.5) { break; }
        let keep = 1.0 - smoothstep(0.25, 0.5, width);
        sum += amplitude * keep * gradientNoise2d(p);
        p = 2.01 * (rotation * p) + vec2f(17.13, -3.71);
        amplitude *= 0.5;
        width *= 2.01;
    }
    // Normalize by the requested spectrum so removing detail never boosts the remaining bands.
    return 1.4 * sum / (2.0 * (1.0 - exp2(-f32(count))));
}

/// fBm over 3D gradient noise.
/// @use clouds, smoke, nebulae, solid marble
/// @range about [-1,1]
fn fbm3dWith(p_in: vec3f, octaves: i32, lacunarity: f32, persistence: f32) -> f32 {
    var p = p_in;
    const octaveRotation = mat3x3f(0.00, 0.80, 0.60,
                                     -0.80, 0.36, -0.48,
                                     -0.60, -0.48, 0.64);
    var sum = 0.0;
    var amp = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        sum += amp * gradientNoise3d(p);
        norm += amp;
        amp *= persistence;
        p = lacunarity * (octaveRotation * p) + vec3f(17.13, -3.71, 5.29);
    }
    return sum / max(norm, 1e-8);
}

/// Filtered 3D fBm matching fbm(p, octaves, 2.02, 0.5) at full detail. Supply the larger of the
/// pixel footprint and the step length in lattice cells. Bands fade out at two samples per cell.
/// @use raymarched clouds, smoke and solid textures at varying distances
/// @see https://pbr-book.org/3ed-2018/Texture/Noise
fn fbmVolumeLod(p_in: vec3f, octaves: i32, footprint: f32) -> f32 {
    var p = p_in;
    const rotation = mat3x3f(0.00, 0.80, 0.60,
                               -0.80, 0.36, -0.48,
                               -0.60, -0.48, 0.64);
    let count = clamp(octaves, 0, FBM_MAX_OCTAVES);
    if (count == 0) { return 0.0; }
    var width = max(footprint, 0.0);
    var sum = 0.0;
    var amplitude = 1.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= count || width >= 0.5) { break; }
        let keep = 1.0 - smoothstep(0.25, 0.5, width);
        sum += amplitude * keep * gradientNoise3d(p);
        p = 2.02 * (rotation * p) + vec3f(17.13, -3.71, 5.29);
        amplitude *= 0.5;
        width *= 2.02;
    }
    // Keep the original normalization even when only the first band is resolved.
    return sum / (2.0 * (1.0 - exp2(-f32(count))));
}

/// Terrain fBm where each octave is damped by the accumulated slope, so detail settles in valleys
/// and steep slopes stay smooth. This gives an eroded look without simulation.
/// @use mountains, dunes, rocky ground
/// @range about [-0.5,1]
/// @see https://iquilezles.org/articles/morenoise/
fn erodedFbm(p_in: vec2f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    var h = 0.0;
    var amp = 0.5;
    var slope = vec2f(0.0);
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        let n = gradientNoiseD2d(p);
        slope += n.yz;
        h += amp * n.x / (1.0 + dot(slope, slope));
        amp *= 0.5;
        p = 2.0 * (octaveRotation * p);
    }
    return 2.0 * h;
}

/// Ridged multifractal: inverted |noise| creates sharp crests; each octave is weighted by the previous one,
/// so detail gathers along ridges.
/// @use mountain ridges, lightning-like veins, canyons, eroded rock, alien landscapes
/// @range about [0,1]
fn ridgedFbm(p_in: vec2f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    var sum = 0.0;
    var amp = 0.5;
    var weight = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        var n = 1.0 - abs(gradientNoise2d(p) * 1.4);
        n *= n;
        sum += amp * n * weight;
        norm += amp;
        weight = saturate(n * 2.0);
        amp *= 0.5;
        p = 2.01 * (octaveRotation * p) + vec2f(17.13, -3.71);
    }
    return sum / max(norm, 1e-8);
}

/// Perlin's turbulence: fBm of |noise|. The absolute value folds every zero crossing into a sharp crease, at every scale.
/// @use fire, marble veins (sin(x + k * turbulence)), smoke wisps, electric glow, lava cracks, wind-torn clouds
/// @range [0,1]
/// @see Perlin, "An Image Synthesizer", SIGGRAPH 1985
fn turbulence2d(p_in: vec2f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    var sum = 0.0;
    var amp = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        sum += amp * abs(gradientNoise2d(p));
        norm += amp;
        amp *= 0.5;
        p = 2.01 * (octaveRotation * p) + vec2f(17.13, -3.71);
    }
    return 1.4 * sum / max(norm, 1e-8);   // |2D gradient noise| <= sqrt(2)/2
}
fn turbulence3d(p_in: vec3f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat3x3f(0.00, 0.80, 0.60,
                                     -0.80, 0.36, -0.48,
                                     -0.60, -0.48, 0.64);
    var sum = 0.0;
    var amp = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        sum += amp * min(abs(gradientNoise3d(p)), 1.0);
        norm += amp;
        amp *= 0.5;
        p = 2.01 * (octaveRotation * p) + vec3f(17.13, -3.71, 5.29);
    }
    return sum / max(norm, 1e-8);
}

/// Billowy multifractal: |noise| per octave makes puffy rounded lobes split by sharp creases (the inverse of ridgedFbm).
/// Each octave is weighted by the previous one, so detail gathers on the lobes while the creases stay clean.
/// @use cumulus and cauliflower tops, puffy smoke, foam clumps, rock piles, cotton, popcorn-like bumps
/// @range [0,1]
fn billowFbm2d(p_in: vec2f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat2x2f(0.8, 0.6, -0.6, 0.8);
    var sum = 0.0;
    var amp = 0.5;
    var weight = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        var n = abs(gradientNoise2d(p) * 1.4);
        n = n * (2.0 - n);   // round the lobe tops, keep the creases sharp
        sum += amp * n * weight;
        norm += amp;
        weight = saturate(n * 1.5);
        amp *= 0.5;
        p = 2.01 * (octaveRotation * p) + vec2f(17.13, -3.71);
    }
    return sum / max(norm, 1e-8);
}
fn billowFbm3d(p_in: vec3f, octaves: i32) -> f32 {
    var p = p_in;
    const octaveRotation = mat3x3f(0.00, 0.80, 0.60,
                                     -0.80, 0.36, -0.48,
                                     -0.60, -0.48, 0.64);
    var sum = 0.0;
    var amp = 0.5;
    var weight = 1.0;
    var norm = 0.0;
    for (var i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) { break; }
        var n = min(abs(gradientNoise3d(p)) * 1.4, 1.0);
        n = n * (2.0 - n);
        sum += amp * n * weight;
        norm += amp;
        weight = saturate(n * 1.5);
        amp *= 0.5;
        p = 2.01 * (octaveRotation * p) + vec3f(17.13, -3.71, 5.29);
    }
    return sum / max(norm, 1e-8);
}

/// Two-level domain warp f(p + s*r), r = fbm(p + s*q), q = fbm(p). Writes the intermediate warp
/// vectors so they can drive color. Cost is 5 fBm calls.
/// @use marble, smoke, agate, alien skies, painterly backgrounds
/// @range about [-1,1]
/// @see https://iquilezles.org/articles/warp/
fn warpedFbm(p: vec2f, strength: f32, octaves: i32, q: ptr<function, vec2f>, r: ptr<function, vec2f>) -> f32 {
    *q = vec2f(fbm2d(p, octaves), fbm2d(p + vec2f(3.1, 7.4), octaves));
    *r = vec2f(fbm2d(p + strength * (*q) + vec2f(9.7, 2.6), octaves),
             fbm2d(p + strength * (*q) + vec2f(6.3, 1.9), octaves));
    return fbm2d(p + strength * (*r), octaves);
}

/// Divergence-free 2D flow field: the curl of scalar gradient noise.
/// Particles advected by it swirl without bunching up.
/// @use smoke advection, flowing paint, hair/fur flow direction, wind
fn curlNoise2d(p: vec2f) -> vec2f {
    let n = gradientNoiseD2d(p);
    return vec2f(n.z, -n.y);
}

/// Divergence-free 3D flow field: the curl of a vector potential whose components are three decorrelated
/// gradientNoiseD fields. Analytic, so it costs three noise evaluations and no finite differences.
/// @use smoke and fire advection, swirling particles and sparks, wisps, 3D flow-aligned strokes, magic trails
/// @see Bridson, Hourihan and Nordenstam, "Curl-Noise for Procedural Fluid Flow", SIGGRAPH 2007
fn curlNoise3d(p: vec3f) -> vec3f {
    let a = gradientNoiseD3d(p).yzw;                                   // grad of potential.x
    let b = gradientNoiseD3d(p + vec3f(31.416, -47.853, 12.793)).yzw;   // grad of potential.y
    let c = gradientNoiseD3d(p + vec3f(-23.719, 18.274, -56.183)).yzw;  // grad of potential.z
    return vec3f(c.y - b.z, a.z - c.x, b.x - a.y);
}

/// Cellular (Worley/Voronoi) noise. Returns vec4f(F1, F2, nearestCell.xy).
/// F1 = distance to nearest feature point, F2 = second nearest. nearestCell is integer-valued, so hash it for
/// per-cell randomness. jitter in [0,1] (0 = regular grid). Searches 3x3 cells. F2 can be slightly off at jitter 1.
/// @use cells, scales, stones, cracked mud (F2-F1), caustics, foam, sparkles
/// @range F1 in [0, ~1.2]
/// @see https://iquilezles.org/articles/voronoilines/
fn voronoi(p: vec2f, jitter: f32) -> vec4f {
    let ip = floor(p);
    let fp = fract(p);
    var f1 = 8.0;
    var f2 = 8.0;
    var nearest = vec2f(0.0);
    for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
        let g = vec2f(f32(i), f32(j));
        let r = g + jitter * hash22(ip + g) - fp;
        let d = dot(r, r);
        if (d < f1) { f2 = f1; f1 = d; nearest = ip + g; } else if (d < f2) { f2 = d; }
    }
    }
    return vec4f(sqrt(f1), sqrt(f2), nearest);
}

/// Exact distance to Voronoi cell borders, found in two passes: nearest point, then nearest bisector.
/// Returns vec3f(borderDistance, vectorToNearestPoint). Unlike F2-F1, the border distance is a true distance,
/// so lines have constant width.
/// @use cell walls, stained glass leading, cracked earth, giraffe and leaf-vein patterns, crackle glaze
/// @see https://iquilezles.org/articles/voronoilines/
fn voronoiBorder(p: vec2f, jitter: f32) -> vec3f {
    let ip = floor(p);
    let fp = fract(p);
    var mg = vec2f(0.0);
    var mr = vec2f(0.0);
    var md = 8.0;
    for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
        let g = vec2f(f32(i), f32(j));
        let r = g + jitter * hash22(ip + g) - fp;
        let d = dot(r, r);
        if (d < md) { md = d; mr = r; mg = g; }
    }
    }
    md = 8.0;
    for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
        let g = mg + vec2f(f32(i), f32(j));
        let r = g + jitter * hash22(ip + g) - fp;
        if (lengthSq2d(mr - r) > 1e-5) {
            md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
        }
    }
    }
    return vec3f(md, mr);
}

/// Smooth Voronoi: a soft-min of distances to feature points. Cells become blobs with no creases.
/// k controls smoothness (large = sharper; around 8-32). Searches 5x5 cells so low k has no seams.
/// @use organic cell clusters, bubbles, lumpy surfaces, skin pores
/// @see https://iquilezles.org/articles/smoothvoronoi/
fn smoothVoronoi(p: vec2f, k: f32) -> f32 {
    let ip = floor(p);
    let fp = fract(p);
    var acc = 0.0;
    for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
        let g = vec2f(f32(i), f32(j));
        let r = g + hash22(ip + g) - fp;
        acc += exp2(-k * length(r));
    }
    }
    return -log2(acc) / k;
}

/// Bounded hybrid terrain recipe: broad gradient fBm, warped ridged detail and cellular breakup.
/// This is an artistic composition, not Musgrave's named hybrid-multifractal algorithm. Coordinates are
/// warped before all three fields are sampled; octaves is clamped to [1, FBM_MAX_OCTAVES].
/// @use game heightmaps, rocky islands, biome elevation masks, alien terrain
/// @range [0,1]
/// @see https://thebookofshaders.com/13/ (octaves, ridges and warping); https://thebookofshaders.com/12/ (cells)
fn hybridTerrainHeight(p: vec2f, octaves: i32) -> f32 {
    let count = clamp(octaves, 1, FBM_MAX_OCTAVES);
    let warp = vec2f(fbm2d(p * 0.35, count), fbm2d(p * 0.35 + vec2f(19.1, -7.3), count));
    let q = p + 0.8 * warp;
    let broad = 0.5 + 0.5 * fbm2d(q * 0.45, count);
    let ridges = ridgedFbm(q * 1.7, count);
    let cells = 1.0 - saturate(voronoi(q * 2.5, 0.75).x);
    return saturate(0.45 * broad + 0.45 * ridges + 0.10 * cells);
}

/// Interleaved gradient noise: cheap per-pixel noise whose 3x3 neighborhoods are nearly stratified. Not a hash.
/// pixel must be integer pixel coordinates (floor(fragCoord)). The frame overload animates it for accumulation and TAA.
/// @use removing banding before 8-bit output, jittering ray start offsets, stochastic transparency
/// @range [0,1)
/// @see Jimenez 2014, "Next Generation Post Processing in Call of Duty: Advanced Warfare"
fn interleavedGradientNoise(pixel: vec2f) -> f32 {
    return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}
fn interleavedGradientNoiseFrame(pixel: vec2f, frame_: i32) -> f32 {
    return interleavedGradientNoise(pixel + 5.588238 * f32(frame_ % 64));
}

/// R2 low-discrepancy dither mask (plastic-constant sequence), folded by a triangle wave for an even spread.
/// @use ordered dithering without textures, posterized and retro looks, sample offsets
/// @range [0,1)
/// @see https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/
fn r2Dither(pixel: vec2f) -> f32 {
    let v = fract(dot(pixel, vec2f(0.7548776662, 0.5698402910)));
    return select(2.0 - 2.0 * v, 2.0 * v, v < 0.5);
}
