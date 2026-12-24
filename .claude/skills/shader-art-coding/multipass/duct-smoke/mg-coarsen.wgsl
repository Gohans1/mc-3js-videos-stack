// Geometric coarse-grid Poisson operator bake: builds exact symmetric -Delta_{h_l} at level l+1
// while keeping the interior baffle watertight (non-bridging) down to the coarsest level.
// @see https://github.com/vassvik/vertex-grid-multigrid/blob/a074401020db3eab256111a3e2ae11ee92a8f5a2/main.odin#L522

fn coarseKind(ij: vec2i, size: vec2i) -> f32 {
    if (ij.x < 0 || ij.x >= size.x || ij.y < 0 || ij.y >= size.y) { return 0.0; }
    let uv = (vec2f(ij) + 0.5) / vec2f(size);
    let p = uvToDuct(uv);
    let wallPad = 0.52 * DUCT_DOMAIN_SIZE / f32(size.x);
    if (ductChannelSDF(p) >= wallPad) { return 0.0; }
    // Keep baffle at least ~0.65 coarse cell half-diagonal thick so it never develops pinholes.
    let pad = max(0.0, 0.62 * DUCT_DOMAIN_SIZE / f32(size.x) - 0.025);
    if (ductBaffleSDF(p) < pad) { return 0.0; }
    if (ij.y == size.y - 1) { return 2.0; }
    return 1.0;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let c = coarseKind(ij, size);
    if (c < 0.5 || c > 1.5) {
        return vec4f(0.0, 0.0, 0.0, c);
    }

    let kW = coarseKind(ij + vec2i(-1, 0), size);
    let kE = coarseKind(ij + vec2i(1, 0), size);
    let kS = coarseKind(ij + vec2i(0, -1), size);
    let kN = coarseKind(ij + vec2i(0, 1), size);

    let wW = select(0.0, 1.0, kW > 0.5 && kW < 1.5);
    let wE = select(0.0, 1.0, kE > 0.5 && kE < 1.5);
    let wS = select(0.0, 1.0, kS > 0.5 && kS < 1.5);
    let wN = select(0.0, 1.0, kN > 0.5 && kN < 1.5);
    let wDir = select(0.0, 1.0, kN > 1.5) + select(0.0, 1.0, kE > 1.5)
               + select(0.0, 1.0, kS > 1.5) + select(0.0, 1.0, kW > 1.5);

    let wD = wW + wE + wS + wN + wDir;
    return vec4f(wE, wN, wD, 1.0);
}
