//! pattern: tilings and antialiased procedural patterns. The filtered versions integrate the pattern over the
//! pixel footprint (box filter), so floors and stripes stay clean in the distance with no supersampling.
//! Filtering math follows https://iquilezles.org/articles/checkerfiltering/ and /filterableprocedurals/.

/// Triangle wave, the integral of a square wave. Building block for box-filtered patterns.
/// @use writing new filtered patterns
fn triangleWave(x: vec2f) -> vec2f { return 1.0 - 2.0 * abs(fract(x * 0.5) - 0.5); }

/// Box-filtered checkerboard with unit squares: 0 or 1 up close, fading to 0.5 where squares are smaller than a pixel.
/// Compute the footprint before any branching: w = fwidth(p) (or max(abs(dFdx(p)), abs(dFdy(p)))).
/// @use floors, chessboards, test patterns, racing flags, tablecloths
/// @range [0,1]
fn filteredChecker(p: vec2f, w_in: vec2f) -> f32 {
    var w = w_in;
    w = max(w, vec2f(1e-4));
    let i = (triangleWave(p + 0.5 * w) - triangleWave(p - 0.5 * w)) / w;
    return 0.5 - 0.5 * i.x * i.y;
}

/// Box-filtered grid lines (unit cells, line width = 1/n of a cell). Returns 1 on lines, 0 inside cells.
/// @use blueprints, graph paper, tiles with grout, sci-fi floors, synthwave grids
/// @range [0,1]
fn filteredGrid(p: vec2f, w_in: vec2f, n: f32) -> f32 {
    var w = w_in;
    w = max(w, vec2f(1e-4));
    let a = p + 0.5 * w;
    let b = p - 0.5 * w;
    let i = (floor(a) + min(fract(a) * n, vec2f(1.0)) - floor(b) - min(fract(b) * n, vec2f(1.0))) / (n * w);
    return 1.0 - (1.0 - i.x) * (1.0 - i.y);
}

/// Box-filtered stripes along x with period 1 and duty cycle 0.5. Returns 0..1.
/// @use awnings, candy, zebra (warp x first), barcodes, road markings
/// @range [0,1]
fn filteredStripes(x: f32, w_in: f32) -> f32 {
    var w = w_in;
    w = max(w, 1e-4);
    let a = x + 0.5 * w;
    let b = x - 0.5 * w;
    let ia = floor(a) * 0.5 + max(fract(a) - 0.5, 0.0);
    let ib = floor(b) * 0.5 + max(fract(b) - 0.5, 0.0);
    return (ia - ib) / w;
}

/// Hexagonal tiling with unit spacing between neighboring centers. Neighbors sit left/right, so hexes are
/// pointy-top. Returns vec4f(local offset from the hex center, integer-valued hex id).
/// @use honeycomb, scales, tiles, game boards, hex pixelation
fn hexGrid(p: vec2f) -> vec4f {
    const s = vec2f(1.0, 1.7320508);
    let a = floorMod2d(p, s) - 0.5 * s;
    let b = floorMod2d(p - 0.5 * s, s) - 0.5 * s;
    let local = select(b, a, dot(a, a) < dot(b, b));
    let center = p - local;
    let id = floor(vec2f(center.x * 2.0, center.y * 1.1547005) + 0.5);
    return vec4f(local, id);
}

/// Distance from a hexGrid local coordinate to its hexagon's edge (0.5 at the center, 0 on the edge).
/// @use hex borders, bevels, edge wear on tiles
fn hexEdgeDistance(local: vec2f) -> f32 {
    let a = abs(local);
    return 0.5 - max(a.x, dot(a, vec2f(0.5, 0.8660254)));
}

/// C2-smooth interior mask on a hexGrid cell: 0 with zero slope at the hex boundary, 1 inside margin from edges.
/// Multiply procedural breakup noise by this window to keep socket profiles continuous across tile joins.
/// @use connected hex terrain, marsh channel interior breakup, seam-free WFC tiles
/// @range [0,1]
fn hexInteriorWindow(local: vec2f, margin: f32) -> f32 {
    let t = saturate(hexEdgeDistance(local) / max(margin, 1e-4));
    return saturate(t * t * t * (t * (t * 6.0 - 15.0) + 10.0));
}

/// Truchet tiling of quarter-circle arcs, randomly flipped per cell. Returns signed distance to arcs of half-width w.
/// @use maze-like ornaments, pipes, Celtic-style weaves, procedural circuitry
fn truchetArcs(p: vec2f, w: f32) -> f32 {
    let id = floor(p);
    var f = fract(p) - 0.5;
    if (hash12(id) < 0.5) { f.x = -f.x; }
    let q = f - 0.5 * sign(f.x + f.y + 1e-6);
    return abs(length(q) - 0.5) - w;
}

/// Equilateral triangle containing p (unit edge). Each column holds integer lattice ID in xy, barycentric weight in z.
/// @use stable per-vertex seeds for stochastic tiling of rock, leather, plaster or brushed metal
/// @see Mikkelsen, Practical Real-Time Hex-Tiling (2022)
fn triangleTileWeights(p: vec2f) -> mat3x3f {
    let row = p.y * (2.0 / sqrt(3.0));
    let lattice = vec2f(p.x - 0.5 * row, row);
    let base = floor(lattice);
    let f = fract(lattice);
    var tip = vec2f(0.0);
    var weights = vec3f(1.0 - f.x - f.y, f.x, f.y);
    if (f.x + f.y > 1.0) {
        tip = vec2f(1.0);
        weights = vec3f(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
    }
    return mat3x3f(vec3f(base + tip, weights.x),
                vec3f(base + vec2f(1.0, 0.0), weights.y),
                vec3f(base + vec2f(0.0, 1.0), weights.z));
}
