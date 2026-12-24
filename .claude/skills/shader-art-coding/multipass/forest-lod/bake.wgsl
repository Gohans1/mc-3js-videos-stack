// Draws the tree once from each of 64 directions into the atlas: an instance is a cell.
struct Baked {
    @builtin(position) position: vec4f,
    @location(0) normal: vec3f,
    @location(1) albedo: vec3f,
    @location(2) material: vec4f,
    @location(3) depth: f32,
}

@vertex
fn bakeVertex(@builtin(instance_index) i: u32, @location(0) local: vec3f, @location(1) normal: vec3f, @location(2) albedo: vec3f, @location(3) material: vec4f) -> Baked {
    let cell = vec2f(f32(i32(i) % ATLAS_GRID), f32(i32(i) / ATLAS_GRID));
    let toEye = octDecode(cell / f32(ATLAS_GRID - 1));
    var right: vec3f;
    var up: vec3f;
    cellOrthoBasis(toEye, &right, &up);
    let rel = (local - view.treeCenter) / view.treeRadius;
    let depth = dot(rel, toEye); // 1 nearest the camera, -1 farthest
    let at = (cell + 0.5 + 0.5 * vec2f(dot(rel, right), dot(rel, up))) / f32(ATLAS_GRID);
    return Baked(raster(vec4f(at * 2.0 - 1.0, 0.5 - 0.5 * depth, 1.0)), normal, albedo, material, depth);
}

struct Atlas {
    @location(0) albedoCoverage: vec4f,
    @location(1) normalOcclusion: vec4f,
    @location(2) depthMaterial: vec4f, // depth, material, thickness, covered
}

@fragment
fn bakeFragment(in: Baked) -> Atlas {
    return Atlas(
        vec4f(linearToSrgb(saturate(in.albedo)), 1.0),
        vec4f(normalize(in.normal) * 0.5 + 0.5, saturate(in.material.z)),
        vec4f(in.depth, in.material.x, in.material.w, 1.0));
}
