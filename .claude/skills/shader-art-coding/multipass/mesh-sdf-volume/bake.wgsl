// Bakes a 128 x 64 x 64 isotropic 3D signed distance field into a 1024 x 512 2D Z-slice tile atlas (8 x 8 tiles).
// Draw once, and again when WALL_THICKNESS or CUTAWAY changes.

fn mainImage(fragCoord: vec2f) -> vec4f {
    let px = vec2i(fragCoord);
    let tileDims = VOL_DIMS.xy;
    let tileIdx = floor(vec2f(px) / tileDims);
    let localXY = vec2f(px) - tileIdx * tileDims;
    let sliceZ = tileIdx.y * VOL_TILES_PER_ROW + tileIdx.x;

    let uvw = saturate(vec3f(localXY, sliceZ) / max(VOL_DIMS - 1.0, vec3f(1.0)));
    let worldP = mix(VOL_MIN, VOL_MAX, uvw);
    let baked = evaluateBakeVoxel(worldP);
    return vec4f(baked, 1.0);
}
