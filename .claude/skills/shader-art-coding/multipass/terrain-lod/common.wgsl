// Shared by the ground and the sky: the camera, the light and the hashes.
struct View {
    viewProj: mat4x4f, // for places measured from the camera
    rays: mat3x3f,     // (clip x, clip y, 1) to a direction in the world
    camPos: vec3f,
    exposure: f32,
    sunDir: vec3f,
    snowLine: f32,
    ball: u32,         // 0 flat, 1 cube-sphere
    debugMode: i32,
    lightMode: i32,    // 0 sliders, 1 grazing, 2 sweep
}
@group(0) @binding(0) var<uniform> view: View;

const PLANET_RADIUS: f32 = 200.0;
const GRID_SIZE: f32 = 32.0;

// Pictures of this library start with their bottom row, so clip space goes in upside down.
// Pipelines count front faces clockwise for the same reason.
fn raster(clip: vec4f) -> vec4f { return vec4f(clip.x, -clip.y, clip.zw); }

fn hash33(p: vec3f) -> vec3f {
    let q = vec3u(vec3i(floor(p)));
    let h0 = pcgHash(q.x + pcgHash(q.y + pcgHash(q.z)));
    let h1 = pcgHash(h0 ^ 0x9e3779b9u);
    let h2 = pcgHash(h1 ^ 0x85ebca6bu);
    return vec3f(f32(h0 >> 8u), f32(h1 >> 8u), f32(h2 >> 8u)) * (1.0 / 16777216.0);
}
