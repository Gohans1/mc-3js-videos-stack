// Bake level-0 cell classification and symmetric Poisson stencil weights.
// Output RGBA32F:
//   .r = wE (east face conductance to active fluid neighbor, 0 if wall/baffle/outlet)
//   .g = wN (north face conductance to active fluid neighbor, 0 if wall/baffle)
//   .b = wD (diagonal sum wW + wE + wS + wN + wDirichlet)
//   .a = cellType (1.0 = active fluid, 0.0 = solid, 2.0 = Dirichlet outlet p=0)

fn cellKind(ij: vec2i, size: vec2i) -> f32 {
    if (ij.x < 0 || ij.x >= size.x || ij.y < 0 || ij.y >= size.y) { return 0.0; }
    let uv = (vec2f(ij) + 0.5) / vec2f(size);
    let p = uvToDuct(uv);
    if (ductFluidSDF(p) >= 0.0) { return 0.0; }
    if (ij.y == size.y - 1) { return 2.0; }
    return 1.0;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let c = cellKind(ij, size);
    if (c < 0.5 || c > 1.5) {
        return vec4f(0.0, 0.0, 0.0, c);
    }
    let kW = cellKind(ij + vec2i(-1, 0), size);
    let kE = cellKind(ij + vec2i(1, 0), size);
    let kS = cellKind(ij + vec2i(0, -1), size);
    let kN = cellKind(ij + vec2i(0, 1), size);

    let wW = select(0.0, 1.0, kW > 0.5 && kW < 1.5);
    let wE = select(0.0, 1.0, kE > 0.5 && kE < 1.5);
    let wS = select(0.0, 1.0, kS > 0.5 && kS < 1.5);
    let wN = select(0.0, 1.0, kN > 0.5 && kN < 1.5);
    let wDir = select(0.0, 1.0, kN > 1.5) + select(0.0, 1.0, kE > 1.5)
               + select(0.0, 1.0, kS > 1.5) + select(0.0, 1.0, kW > 1.5);

    let wD = wW + wE + wS + wN + wDir;
    return vec4f(wE, wN, wD, 1.0);
}
