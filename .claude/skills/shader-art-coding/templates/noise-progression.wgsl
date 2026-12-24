// Ten noise studies, matching the learning progression in references/noise-use-cases.md.
// Top row, left to right: Perlin-style gradient, Voronoi borders, simplex, fBm, domain warp.
// Bottom row: smooth value, Worley F1/F2, ridged, billow, hybrid terrain height.
// Base noise and layered noise deliberately look different: a single octave is not a cloud texture.
// @render time=2.0
const DEBUG_MODE: i32 = 0; // 0 grayscale | 3 tile IDs | 5 unclipped scalar false color
const SCALE: f32 = 5.0;
const OCTAVES: i32 = 5;

fn noiseStudy(id: i32, p: vec2f, px: f32) -> f32 {
    if (id == 0) { return 0.5 + 0.7 * gradientNoise2d(p); }
    if (id == 1) { return 1.0 - smoothstep(0.0, 0.13 + px, voronoiBorder(p, 0.85).x); }
    if (id == 2) { return 0.5 + 0.5 * simplexNoise(p); }
    if (id == 3) { return 0.5 + 0.5 * fbm2d(p, OCTAVES); }
    if (id == 4) {
        var q: vec2f;
        var r: vec2f;
        let f = warpedFbm(p * 0.6, 1.5, 3, &q, &r);
        return 0.5 + 0.5 * sin(p.x * 2.0 + 6.0 * f);
    }
    if (id == 5) { return valueNoise2d(p); }
    if (id == 6) {
        let cell = voronoi(p, 0.85);
        return saturate(1.8 * (cell.y - cell.x));
    }
    if (id == 7) { return ridgedFbm(p, OCTAVES); }
    if (id == 8) { return billowFbm2d(p, OCTAVES); }
    return hybridTerrainHeight(p, OCTAVES);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let board = fragCoord / frame.resolution * vec2f(5.0, 2.0);
    let tile = vec2i(floor(board));
    let id = tile.x + (1 - tile.y) * 5;
    let local = fract(board);
    let p = local * SCALE + vec2f(1.23, 4.56);
    let px = SCALE * 5.0 / frame.resolution.x;
    let f = noiseStudy(id, p, px);
    var col = vec3f(saturate(f)); // grayscale values are already display values
    if (DEBUG_MODE == 3) {
        col = cosinePalette(f32(id) / 10.0, vec3f(0.5), vec3f(0.4), vec3f(1.0), vec3f(0.0,0.3,0.6));
    } else if (DEBUG_MODE == 5) {
        col = vec3f(max(f,0.0), max(-f,0.0), max(f-1.0,0.0));
    }
    let edge = min(local,1.0-local);
    let frame_ = smoothstep(0.01,0.025,min(edge.x,edge.y));
    col = mix(vec3f(0.035), col, frame_);
    // The small white ticks identify columns 1–5 without font/texture dependencies.
    let tick = step(0.965,local.y) * step(0.1,local.x) * step(local.x,0.1+0.03*f32(tile.x+1));
    col = mix(col,vec3f(0.9),tick);
    return vec4f(col + ditherTPDF(fragCoord,frame.index),1.0);
}
