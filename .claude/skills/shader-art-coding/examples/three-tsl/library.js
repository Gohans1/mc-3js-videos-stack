import { wgsl, wgslFn } from "three/tsl";

// From shader-skills (MIT): https://github.com/gokayfem/shader-skills
export const library = wgsl(/* wgsl */ `
const TAU: f32 = 6.28318530717959;

// PCG-style 1D integer hash.
fn pcgHash(v: u32) -> u32 {
    let state = v * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// Map a uint to [0,1) using the top 24 bits, so the result can never round up to 1.0.
fn uintToUnit(h: u32) -> f32 { return f32(h >> 8u) * (1.0 / 16777216.0); }

// Random float in [0,1) for an integer-valued 2D input.
fn hash12(p: vec2f) -> f32 {
    let q = vec2u(vec2i(floor(p)));
    return uintToUnit(pcgHash(q.x + pcgHash(q.y)));
}

// Quintic fade 6t^5 - 15t^4 + 10t^3: C2-continuous interpolation weights for lattice noise.
fn quinticFade2d(f: vec2f) -> vec2f { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }

// Derivative of quinticFade: 30 t^2 (t - 1)^2.
fn quinticFadeDeriv2d(f: vec2f) -> vec2f { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }

// Unit gradient for a 2D lattice point.
fn latticeGradient(cell: vec2f) -> vec2f {
    let a = TAU * hash12(cell);
    return vec2f(cos(a), sin(a));
}

// 2D gradient (Perlin-style) noise with analytic derivatives. Returns vec3f(value, d/dx, d/dy). Gradient noise has less grid-aligned blockiness than value noise. Prefer it for fBm.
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

// 2D gradient noise.
fn gradientNoise2d(p: vec2f) -> f32 { return gradientNoiseD2d(p).x; }

const FBM_MAX_OCTAVES: i32 = 12;

// Fractional Brownian motion over 2D gradient noise. Each octave is rotated to hide lattice alignment. persistence 0.5 is the classic look (H = 1). Lower is smoother, higher is rougher.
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

// 2D fBm with the usual defaults (lacunarity 2.01 so octave peaks never re-align, persistence 0.5).
fn fbm2d(p: vec2f, octaves: i32) -> f32 { return fbm2dWith(p, octaves, 2.01, 0.5); }

// Ridged multifractal: inverted |noise| creates sharp crests; each octave is weighted by the previous one, so detail gathers along ridges.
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

// Two-level domain warp f(p + s*r), r = fbm(p + s*q), q = fbm(p). Writes the intermediate warp vectors so they can drive color. Cost is 5 fBm calls.
fn warpedFbm(p: vec2f, strength: f32, octaves: i32, q: ptr<function, vec2f>, r: ptr<function, vec2f>) -> f32 {
    *q = vec2f(fbm2d(p, octaves), fbm2d(p + vec2f(3.1, 7.4), octaves));
    *r = vec2f(fbm2d(p + strength * (*q) + vec2f(9.7, 2.6), octaves),
             fbm2d(p + strength * (*q) + vec2f(6.3, 1.9), octaves));
    return fbm2d(p + strength * (*r), octaves);
}

`);

export const fbm2d = wgslFn(/* wgsl */ `
fn fbm2dNode(p: vec2f, octaves: i32) -> f32 { return fbm2d(p, octaves); }
`, [library]);

export const ridgedFbm = wgslFn(/* wgsl */ `
fn ridgedFbmNode(p_in: vec2f, octaves: i32) -> f32 { return ridgedFbm(p_in, octaves); }
`, [library]);
