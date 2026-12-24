// Procedural material swatches: six texture-free patterns on one board.
// Shows: two-level domain warping (marble), exact Voronoi borders (cracked earth), hex tiles with bevels,
// Truchet weaves, smooth Voronoi (organic cells) and a box-filtered checker. Each tile uses explicit pixel-size
// filtering instead of fwidth, so it stays valid inside branches.
// @render time=2.0

const DEBUG_MODE: i32 = 0;   // 0 final | 3 tile ids

fn marble(p: vec2f) -> vec3f {
    var q: vec2f;
    var r: vec2f;
    let f = warpedFbm(p * 1.5, 3.0, 5, &q, &r);
    var col = mixOklab(srgbToLinear(vec3f(0.92, 0.90, 0.86)), srgbToLinear(vec3f(0.35, 0.38, 0.45)), saturate(length(q) * 0.9));
    col = mix(col, srgbToLinear(vec3f(0.62, 0.42, 0.30)), saturate(r.y * r.y * 2.0));
    return col * (0.85 + 0.25 * f);
}

fn crackedEarth(p: vec2f, px: f32) -> vec3f {
    let v = voronoiBorder(p * 4.0, 0.9);
    let cell = floor(p * 4.0 + v.yz);
    let tint = hash12(cell);
    var col = mix(srgbToLinear(vec3f(0.62, 0.44, 0.30)), srgbToLinear(vec3f(0.75, 0.58, 0.40)), tint);
    col *= 0.75 + 0.25 * smoothstep(0.0, 0.25, v.x);          // plates darken toward their curled edges
    let plate = fillAAPx(0.03 - v.x, px * 4.0);                 // cracks: border distance < 0.03 cell units
    return mix(srgbToLinear(vec3f(0.12, 0.08, 0.06)), col, plate);
}

fn hexTiles(p: vec2f, px: f32) -> vec3f {
    let h = hexGrid(p * 5.0);
    let edge = hexEdgeDistance(h.xy);
    let base = oklchToLinearSrgb(vec3f(0.7, 0.09, 3.6 + 0.8 * hash12(h.zw)));
    let bevel = smoothstep(0.0, 0.12, edge);
    return mix(vec3f(0.02), base * (0.7 + 0.3 * bevel), smoothstep(0.03 - px * 5.0, 0.03 + px * 5.0, edge));
}

fn truchet(p: vec2f, px: f32) -> vec3f {
    let d = truchetArcs(p * 5.0, 0.12) / 5.0;
    let stripe = truchetArcs(p * 5.0, 0.03) / 5.0;
    var col = srgbToLinear(vec3f(0.08, 0.10, 0.16));
    col = mix(col, srgbToLinear(vec3f(0.95, 0.75, 0.30)), fillAAPx(d, px));
    return mix(col, srgbToLinear(vec3f(0.55, 0.20, 0.10)), fillAAPx(stripe, px));
}

fn organicCells(p: vec2f) -> vec3f {
    let s = smoothVoronoi(p * 5.0, 12.0);
    let col = mixOklab(srgbToLinear(vec3f(0.95, 0.55, 0.55)), srgbToLinear(vec3f(0.35, 0.05, 0.15)), saturate(s * 1.6));
    return col * (0.6 + 0.4 * smoothstep(0.1, 0.5, s));
}

fn checker(p: vec2f, px: f32) -> vec3f {
    // perspective floor: the filtered checker stays grey instead of moire in the distance
    let z = 1.0 / max(0.55 - p.y, 0.02);
    let floorUV = vec2f(p.x * z, z) * 1.5;
    let c = filteredChecker(floorUV, vec2f(px * z * z * 1.5 + px * z * 1.5));
    return mix(vec3f(0.05), vec3f(0.8), c) * (1.0 - smoothstep(0.3, 0.55, p.y));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = fragCoord / frame.resolution.y;
    let px = 1.0 / frame.resolution.y;
    let aspect = frame.resolution.x / frame.resolution.y;
    let grid = vec2f(3.0, 2.0);
    let tileSize = vec2f(aspect, 1.0) / grid;
    let id = floor(uv / tileSize);
    let local = (uv - id * tileSize) / tileSize.y;        // 0..(tile aspect) x 0..1
    let p = local - 0.5 * vec2f(tileSize.x / tileSize.y, 1.0);
    let k = id.x + 3.0 * (1.0 - id.y);
    let lpx = px / tileSize.y;

    var col: vec3f;
    if (k < 0.5) { col = marble(p + 0.05 * frame.time); } else if (k < 1.5) { col = crackedEarth(p, lpx); } else if (k < 2.5) { col = hexTiles(p, lpx); } else if (k < 3.5) { col = truchet(p, lpx); } else if (k < 4.5) { col = organicCells(p + vec2f(0.0, 0.03 * frame.time)); } else { col = checker(p, lpx); }

    // tile frame
    let e = min(local, vec2f(tileSize.x / tileSize.y, 1.0) - local);
    col *= smoothstep(0.0, 0.02, min(e.x, e.y));

    if (DEBUG_MODE == 3) {
        col = debugIdColor(k);
    }
    fragColor = vec4f(linearToSrgb(col) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
