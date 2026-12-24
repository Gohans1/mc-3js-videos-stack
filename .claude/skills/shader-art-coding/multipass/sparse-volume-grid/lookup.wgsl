// Image lookup: samples the trilinearly reconstructed density lattice and +1-padded brick majorant table from the baked atlas.
fn sparseFogDensity(p: vec3f) -> f32 {
    if (any(p < VOL_MIN) || any(p > VOL_MAX)) { return 0.0; }
    return sampleTrilinearAtlas(iChannel0, p, VOL_MIN, VOL_MAX, GRID_CELLS, SAMPLE_SLICES_PER_ROW) * SIGMA_SCALE;
}

fn sparseBrickMajorant(brick: vec3i) -> f32 {
    return brickMajorantFetch(iChannel0, brick, BRICK_DIMS, BRICK_SLICES_PER_ROW, BRICK_Y_OFFSET) * SIGMA_SCALE;
}

fn sparseBrickDensity(p: vec3f, brick: vec3i) -> f32 {
    if (any(p < VOL_MIN) || any(p > VOL_MAX)) { return 0.0; }
    let minCell = brick * BRICK_SIZE;
    let maxCell = min(minCell + BRICK_SIZE - 1, GRID_CELLS - 1);
    return sampleTrilinearAtlasIn(iChannel0, p, VOL_MIN, VOL_MAX, GRID_CELLS,
                                SAMPLE_SLICES_PER_ROW, minCell, maxCell) * SIGMA_SCALE;
}
