// The slope under the forest, with the same sun, sky and haze.
struct Ground { @builtin(position) position: vec4f, @location(0) world: vec3f }

@vertex
fn terrainVertex(@location(0) world: vec3f) -> Ground {
    return Ground(raster(view.viewProj * vec4f(world, 1.0)), world);
}

fn hash21u(p: vec2f) -> f32 {
    let q = vec2u(vec2i(floor(p)));
    var h = q.x * 1664525u + q.y * 1013904223u + 374761393u;
    h = ((h >> 16u) ^ h) * 2246822519u;
    return f32((h >> 8u) & 0x00ffffffu) / 16777216.0;
}

fn valueNoise2(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21u(i);
    let b = hash21u(i + vec2f(1.0, 0.0));
    let c = hash21u(i + vec2f(0.0, 1.0));
    let d = hash21u(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

@fragment
fn terrainFragment(in: Ground) -> Surface {
    var n = terrainNormal(in.world.xz);
    let macroN = valueNoise2(in.world.xz * 0.28) * 0.6 + valueNoise2(in.world.xz * 1.45) * 0.4;
    let microN = valueNoise2(in.world.xz * 5.2) * 0.65 + valueNoise2(in.world.xz * 17.5) * 0.35;
    let slope = 1.0 - saturate(n.y);
    // Upland heather, moss, grass tufts, and slate-rock outcrops on steeper slopes
    let turf = vec3f(0.036, 0.072, 0.020);
    let heather = vec3f(0.092, 0.056, 0.026);
    let peat = vec3f(0.032, 0.026, 0.018);
    let slate = vec3f(0.078, 0.075, 0.072);
    var albedo = mix(turf, heather, smoothstep(0.32, 0.72, macroN));
    albedo = mix(albedo, peat, smoothstep(0.55, 0.88, microN) * 0.48);
    albedo *= 0.68 + 0.62 * microN;
    albedo = mix(albedo, slate * (0.75 + 0.5 * microN), smoothstep(0.07, 0.22, slope));

    // Subtle micro-normal relief for grass/peat grain
    let gx = valueNoise2(in.world.xz * 6.0 + vec2f(0.15, 0.0)) - valueNoise2(in.world.xz * 6.0 - vec2f(0.15, 0.0));
    let gz = valueNoise2(in.world.xz * 6.0 + vec2f(0.0, 0.15)) - valueNoise2(in.world.xz * 6.0 - vec2f(0.0, 0.15));
    n = normalize(n + vec3f(-gx, 0.0, -gz) * 0.22);

    let dist = length(in.world - view.camPos);
    let hdr = shadeForestSurface(in.world, n, view.camPos, albedo, 0.88, 0.0, 0.95);
    let hdrTree = vec4f(hdr, 0.0);
    let normalDepth = vec4f(n, dist);
    let prevWorldRep = vec4f(in.world, REP_TERRAIN);
    return Surface(hdrTree, normalDepth, prevWorldRep);
}
