// What a shader of this library expects around it. Every pass writes with y up, as the shaders
// count pixels; the last copy to the canvas turns the picture over.
struct Frame {
    resolution: vec2f,
    time: f32,
    delta: f32,
    mouse: vec4f, // pixels: position, then where the button went down (negative once it is up)
    date: vec4f,  // year, month from 0, day, seconds since midnight
    rate: f32,
    index: i32,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var iChannel0: texture_2d<f32>;
@group(0) @binding(2) var iChannel1: texture_2d<f32>;
@group(0) @binding(3) var iChannel2: texture_2d<f32>;
@group(0) @binding(4) var iChannel3: texture_2d<f32>;
@group(0) @binding(5) var iChannel0Sampler: sampler;
@group(0) @binding(6) var iChannel1Sampler: sampler;
@group(0) @binding(7) var iChannel2Sampler: sampler;
@group(0) @binding(8) var iChannel3Sampler: sampler;

// One triangle that covers the target.
@vertex
fn vertexMain(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fragmentMain(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
    return mainImage(pixel.xy);
}
