// Shared grid layout for the 64x32x32 discretized sparse-volume scene (65x33x33 sample lattice + 16x8x8 brick majorants).
const GRID_CELLS = vec3i(64, 32, 32);
const SAMPLE_DIMS = vec3i(65, 33, 33);
const BRICK_SIZE: i32 = 4;
const SAMPLE_SLICES_PER_ROW: i32 = 7; // 7 * 65 = 455 px wide, ceil(33/7) * 33 = 165 px tall
const BRICK_SLICES_PER_ROW: i32 = 8;  // 8 * 16 = 128 px wide, ceil(8/8) * 8 = 8 px tall
const BRICK_Y_OFFSET: i32 = 165;
const VOL_REF_TIME: f32 = 1.2;
