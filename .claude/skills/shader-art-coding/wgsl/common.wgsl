//! common: constants, rotation, remapping and shaping functions.
//! Every function here is original and MIT licensed.

const PI: f32 = 3.14159265358979;
const TAU: f32 = 6.28318530717959;

/// Squared length.
/// @use cheap distance comparisons, SDF internals
fn lengthSq2d(v: vec2f) -> f32 { return dot(v, v); }
fn lengthSq3d(v: vec3f) -> f32 { return dot(v, v); }

/// 2D rotation matrix. `rot2(a) * v` rotates v counter-clockwise by a radians.
/// (cos, sin) is renormalized because WGSL lets sin and cos be off by 2^-11: on some GPUs
/// a raw cos/sin pair is far enough from unit length that rotations stop preserving distances.
/// @use spinning parts, posing limbs, rotating octaves, camera roll
fn rot2(a: f32) -> mat2x2f {
    let cs = normalize(vec2f(cos(a), sin(a)));
    return mat2x2f(cs.x, cs.y, -cs.y, cs.x);
}

/// Linear remap of x from [a,b] to [c,d] (unclamped).
/// @use converting ranges, rescaling noise
fn remap(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 {
    return c + (d - c) * (x - a) / (b - a);
}

/// Linear ramp from 0 at a to 1 at b, clamped.
/// @use masks whose falloff should not ease in or out
fn linearstep(a: f32, b: f32, x: f32) -> f32 {
    return saturate((x - a) / (b - a));
}

/// Smooth bump: 1 at x == c, falling to 0 at |x - c| >= w (cubic).
/// @use stripes, rings, highlights at one height, pulses in time
fn cubicPulse(c: f32, w: f32, x_in: f32) -> f32 {
    var x = x_in;
    x = abs(x - c);
    if (x > w) { return 0.0; }
    x /= w;
    return 1.0 - x * x * (3.0 - 2.0 * x);
}

/// Fast attack, exponential decay. Peaks at 1 when x == 1/k.
/// @use heartbeat motion, impacts, flashes, plucked-string envelopes
fn expImpulse(x: f32, k: f32) -> f32 {
    let h = k * x;
    return h * exp(1.0 - h);
}

/// Contrast curve on [0,1] that keeps 0, 0.5 and 1 fixed. k > 1 adds contrast, k < 1 flattens.
/// @use tightening masks, adjusting animation easing
fn gain(x: f32, k: f32) -> f32 {
    let a = 0.5 * pow(2.0 * select(1.0 - x, x, x < 0.5), k);
    return select(1.0 - a, a, x < 0.5);
}

/// 0 at x = 0 and x = 1, peak 1 at x = 0.5; k sharpens.
/// @use petal width along length, leaf profiles, arches
fn parabola(x: f32, k: f32) -> f32 {
    return pow(4.0 * x * (1.0 - x), k);
}

/// Returns x when x > m; smoothly bottoms out at n when x -> 0. Needs 2n < m.
/// @use avoiding hard zero in falloffs, soft floor on thickness
fn almostIdentity(x: f32, m: f32, n: f32) -> f32 {
    if (x > m) { return x; }
    let a = 2.0 * n - m;
    let b = 2.0 * m - 3.0 * n;
    let t = x / m;
    return (a * t + b) * t * t + n;
}

/// x modulo y with the sign of y: GLSL's mod. WGSL's % keeps the sign of x, so negative coordinates need this one.
/// @use repeating a coordinate, wrapping an angle or a clock
fn floorMod(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }
fn floorMod2d(x: vec2f, y: vec2f) -> vec2f { return x - y * floor(x / y); }
fn floorMod3d(x: vec3f, y: vec3f) -> vec3f { return x - y * floor(x / y); }
fn floorMod4d(x: vec4f, y: vec4f) -> vec4f { return x - y * floor(x / y); }

/// Inverse of a matrix, which WGSL has no function for. The matrix must not be singular.
/// @use undoing a shear or a projection, normals under a non-uniform scale
fn inverse2x2(m: mat2x2f) -> mat2x2f {
    return mat2x2f(m[1].y, -m[0].y, -m[1].x, m[0].x) * (1.0 / determinant(m));
}
fn inverse3x3(m: mat3x3f) -> mat3x3f {
    let r0 = cross(m[1], m[2]);
    let r1 = cross(m[2], m[0]);
    let r2 = cross(m[0], m[1]);
    return transpose(mat3x3f(r0, r1, r2)) * (1.0 / dot(m[2], r2));
}
fn inverse4x4(m: mat4x4f) -> mat4x4f {
    let s0 = m[0].x * m[1].y - m[1].x * m[0].y;
    let s1 = m[0].x * m[1].z - m[1].x * m[0].z;
    let s2 = m[0].x * m[1].w - m[1].x * m[0].w;
    let s3 = m[0].y * m[1].z - m[1].y * m[0].z;
    let s4 = m[0].y * m[1].w - m[1].y * m[0].w;
    let s5 = m[0].z * m[1].w - m[1].z * m[0].w;
    let c5 = m[2].z * m[3].w - m[3].z * m[2].w;
    let c4 = m[2].y * m[3].w - m[3].y * m[2].w;
    let c3 = m[2].y * m[3].z - m[3].y * m[2].z;
    let c2 = m[2].x * m[3].w - m[3].x * m[2].w;
    let c1 = m[2].x * m[3].z - m[3].x * m[2].z;
    let c0 = m[2].x * m[3].y - m[3].x * m[2].y;
    let inv = 1.0 / (s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0);
    return mat4x4f(
        m[1].y * c5 - m[1].z * c4 + m[1].w * c3, -m[0].y * c5 + m[0].z * c4 - m[0].w * c3,
        m[3].y * s5 - m[3].z * s4 + m[3].w * s3, -m[2].y * s5 + m[2].z * s4 - m[2].w * s3,
        -m[1].x * c5 + m[1].z * c2 - m[1].w * c1, m[0].x * c5 - m[0].z * c2 + m[0].w * c1,
        -m[3].x * s5 + m[3].z * s2 - m[3].w * s1, m[2].x * s5 - m[2].z * s2 + m[2].w * s1,
        m[1].x * c4 - m[1].y * c2 + m[1].w * c0, -m[0].x * c4 + m[0].y * c2 - m[0].w * c0,
        m[3].x * s4 - m[3].y * s2 + m[3].w * s0, -m[2].x * s4 + m[2].y * s2 - m[2].w * s0,
        -m[1].x * c3 + m[1].y * c1 - m[1].z * c0, m[0].x * c3 - m[0].y * c1 + m[0].z * c0,
        -m[3].x * s3 + m[3].y * s1 - m[3].z * s0, m[2].x * s3 - m[2].y * s1 + m[2].z * s0) * inv;
}
