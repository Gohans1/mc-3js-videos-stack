// Bakes the 65x33x33 density lattice (y < 165) and +1-padded 16x8x8 brick majorants (165 <= y < 173).
// Draw once into a 32-bit float texture.
fn mainImage(fragCoord: vec2f) -> vec4f {
    let px = vec2i(fragCoord);
    if (px.x < SAMPLE_SLICES_PER_ROW * SAMPLE_DIMS.x && px.y < BRICK_Y_OFFSET) {
        let sx = px.x / SAMPLE_DIMS.x;
        let sy = px.y / SAMPLE_DIMS.y;
        let z = sy * SAMPLE_SLICES_PER_ROW + sx;
        if (z < SAMPLE_DIMS.z) {
            let node = vec3i(px.x % SAMPLE_DIMS.x, px.y % SAMPLE_DIMS.y, z);
            let wp = mix(VOL_MIN, VOL_MAX, vec3f(node) / vec3f(GRID_CELLS));
            return vec4f(sparseFogDensityExact(wp, VOL_REF_TIME), 0.0, 0.0, 1.0);
        }
    }
    if (px.x < BRICK_SLICES_PER_ROW * BRICK_DIMS.x && px.y >= BRICK_Y_OFFSET && px.y < BRICK_Y_OFFSET + BRICK_DIMS.y) {
        let bx = px.x % BRICK_DIMS.x;
        let by = px.y - BRICK_Y_OFFSET;
        let bz = px.x / BRICK_DIMS.x;
        if (bz < BRICK_DIMS.z) {
            let baseNode = vec3i(bx, by, bz) * BRICK_SIZE;
            var bMax = 0.0;
            var bMin = 1e9;
            // Rigorous majorant over all (BRICK_SIZE + 1)^3 = 125 corners of trilinear cells overlapping this brick.
            for (var dz = 0; dz <= BRICK_SIZE; dz++) {
            for (var dy = 0; dy <= BRICK_SIZE; dy++) {
            for (var dx = 0; dx <= BRICK_SIZE; dx++) {
                let node = clamp(baseNode + vec3i(dx, dy, dz), vec3i(0), GRID_CELLS);
                let wp = mix(VOL_MIN, VOL_MAX, vec3f(node) / vec3f(GRID_CELLS));
                let d = sparseFogDensityExact(wp, VOL_REF_TIME);
                bMax = max(bMax, d);
                bMin = min(bMin, d);
            }
            }
            }
            return vec4f(bMax, bMin, select(0.0, 1.0, bMax > 1e-6), 1.0);
        }
    }
    return vec4f(0.0, 0.0, 0.0, 1.0);
}
