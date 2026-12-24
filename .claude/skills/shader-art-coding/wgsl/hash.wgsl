//! hash: integer hashes and float wrappers for lattice ids.
//! Naming: hashNM returns N floats from M inputs (hash12 = 1 output, 2 inputs). Outputs are in [0,1).
//! The float wrappers hash INTEGER-VALUED inputs (cell ids, pixel coords, frame numbers). Fractional parts
//! are dropped. That is deliberate: WGSL clamps a negative float to 0u, and round() can return -0.0,
//! which has different bits from 0.0. Converting through i32 avoids both. To hash a continuous value, scale it first.
//! Do not use fract(sin(dot(p, k)) * 43758.5453): its result changes across GPUs and degrades at large inputs.
//! Integer mixers are from Jarzynski and Olano, "Hash Functions for GPU Rendering" (JCGT 2020): pcg3d and pcg4d sit
//! on that study's quality/speed frontier, and 32-bit integer math is bit-exact on every GPU, unlike sin().

/// PCG-style 1D integer hash.
/// @use seeding, per-instance randomness, building other hashes
/// @see https://jcgt.org/published/0009/03/02/
fn pcgHash(v: u32) -> u32 {
    let state = v * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

/// 3D integer hash, three decorrelated outputs.
/// @use 3D cell ids, voxel jitter, (pixel, frame) noise
/// @see https://jcgt.org/published/0009/03/02/
fn pcg3d(v_in: vec3u) -> vec3u {
    var v = v_in;
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> vec3u(16u);
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return v;
}

/// 4D integer hash, four decorrelated outputs (0 BigCrush failures in the JCGT study).
/// @use (pixel.x, pixel.y, frame, sample) streams for stochastic sampling, 4D cell ids
/// @see https://jcgt.org/published/0009/03/02/
fn pcg4d(v_in: vec4u) -> vec4u {
    var v = v_in;
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.w;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v.w += v.y * v.z;
    v ^= v >> vec4u(16u);
    v.x += v.y * v.w;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v.w += v.y * v.z;
    return v;
}

/// Map a uint to [0,1) using the top 24 bits, so the result can never round up to 1.0.
fn uintToUnit(h: u32) -> f32 { return f32(h >> 8u) * (1.0 / 16777216.0); }
fn uintToUnit2(h: vec2u) -> vec2f { return vec2f(h >> vec2u(8u)) * (1.0 / 16777216.0); }
fn uintToUnit3(h: vec3u) -> vec3f { return vec3f(h >> vec3u(8u)) * (1.0 / 16777216.0); }
fn uintToUnit4(h: vec4u) -> vec4f { return vec4f(h >> vec4u(8u)) * (1.0 / 16777216.0); }

/// Random float in [0,1) for an integer-valued input.
/// @use per-cell randomness, stable random per instance id
/// @range [0,1)
fn hash11(p: f32) -> f32 { return uintToUnit(pcgHash(u32(i32(floor(p))))); }

/// Random float in [0,1) for an integer-valued 2D input.
/// @use per-cell variation (color, height, rotation), sparse spots, star fields
/// @range [0,1)
fn hash12(p: vec2f) -> f32 {
    let q = vec2u(vec2i(floor(p)));
    return uintToUnit(pcgHash(q.x + pcgHash(q.y)));
}

/// Random float in [0,1) for an integer-valued 3D input.
/// @use per-voxel randomness, per-pixel-per-frame noise via hash13(vec3f(fragCoord, frame.index))
/// @range [0,1)
fn hash13(p: vec3f) -> f32 {
    let q = vec3u(vec3i(floor(p)));
    return uintToUnit(pcgHash(q.x + pcgHash(q.y + pcgHash(q.z))));
}

/// Random vec2 in [0,1)^2 for an integer-valued 2D input.
/// @use Voronoi feature points, 2D jitter, random gradients
/// @range [0,1)^2
fn hash22(p: vec2f) -> vec2f {
    let q = vec2i(floor(p));
    return uintToUnit3(pcg3d(vec3u(u32(q.x), u32(q.y), 0x2545u))).xy;
}

/// Random vec3 in [0,1)^3 for an integer-valued 3D input.
/// @use 3D Voronoi points, random colors per cell, random directions
/// @range [0,1)^3
fn hash33(p: vec3f) -> vec3f { return uintToUnit3(pcg3d(vec3u(vec3i(floor(p))))); }

/// Random vec4 in [0,1)^4 for an integer-valued 4D input.
/// @use per-pixel, per-frame, per-sample random numbers: hash44(vec4f(fragCoord, frame.index, sampleIndex))
/// @range [0,1)^4
fn hash44(p: vec4f) -> vec4f { return uintToUnit4(pcg4d(vec4u(vec4i(floor(p))))); }

/// Random vec3 in [0,1)^3 for an integer-valued 2D input.
/// @use per-tile random color, per-cell (offset, rotation, scale) triples
/// @range [0,1)^3
fn hash32(p: vec2f) -> vec3f {
    let q = vec2i(floor(p));
    return uintToUnit3(pcg3d(vec3u(u32(q.x), u32(q.y), 0x9E37u)));
}
