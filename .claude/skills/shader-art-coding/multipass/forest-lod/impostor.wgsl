// Trees far from the camera: a box whose pixels march through the depth pictures of the atlas, so
// they turn, overlap and bend like the mesh.
@group(1) @binding(0) var albedoAtlas: texture_2d<f32>;
@group(1) @binding(1) var normalAtlas: texture_2d<f32>;
@group(1) @binding(2) var depthAtlas: texture_2d<f32>;

struct Box {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) @interpolate(flat) place: vec4f,
    @location(2) @interpolate(flat) look: vec4f,
}
struct Hit {
    @builtin(frag_depth) depth: f32,
    @location(0) hdrTree: vec4f,
    @location(1) normalDepth: vec4f,
    @location(2) prevWorldRep: vec4f,
}

@vertex
fn impostorVertex(@location(0) corner: vec3f, tree: Instance) -> Box {
    let low = view.boxMin - vec3f(0.15, 0.01, 0.15);
    let high = view.boxMax + vec3f(0.15, 0.02, 0.15);
    let world = tree.place.xyz + rotateYVec(mix(low, high, corner), tree.look.x) * tree.place.w;
    return Box(raster(view.viewProj * vec4f(world, 1.0)), world, tree.place, tree.look);
}

fn boxIntersect(ro: vec3f, rd: vec3f, halfExt: vec3f) -> vec2f {
    let invRd = 1.0 / select(rd, vec3f(1e-6), abs(rd) < vec3f(1e-6));
    let t1 = (-halfExt - ro) * invRd;
    let t2 = ( halfExt - ro) * invRd;
    let tMin = min(t1, t2);
    let tMax = max(t1, t2);
    let tN = max(max(tMin.x, tMin.y), tMin.z);
    let tF = min(min(tMax.x, tMax.y), tMax.z);
    if (tN > tF || tF < 0.0) { return vec2f(-1.0); }
    return vec2f(tN, tF);
}

fn sampleAtlasFiltered(cellIdx: vec2i, uv: vec2f, albedo: ptr<function, vec3f>, normal: ptr<function, vec3f>, ao: ptr<function, f32>, matId: ptr<function, f32>, thickness: ptr<function, f32>) {
    let origin = cellIdx * ATLAS_TILE;
    let f = clamp(uv, vec2f(0.0), vec2f(1.0)) * f32(ATLAS_TILE - 1);
    let p0 = vec2i(floor(f));
    let w = f - vec2f(p0);

    var accA = vec3f(0.0);
    var accN = vec3f(0.0);
    var accAo = 0.0;
    var accM = 0.0;
    var accTh = 0.0;
    var wSum = 0.0;

    for (var dy = 0; dy <= 1; dy++) {
        for (var dx = 0; dx <= 1; dx++) {
            let tp = origin + clamp(p0 + vec2i(dx, dy), vec2i(0), vec2i(ATLAS_TILE - 1));
            let aS = textureLoad(albedoAtlas, tp, 0);
            if (aS.a > 0.5) {
                let bw = select(w.x, 1.0 - w.x, dx == 0) * select(w.y, 1.0 - w.y, dy == 0);
                let nS = textureLoad(normalAtlas, tp, 0);
                let dS = textureLoad(depthAtlas, tp, 0);
                accA += srgbToLinear(aS.rgb) * bw;
                accN += (nS.rgb * 2.0 - 1.0) * bw;
                accAo += nS.a * bw;
                accM += dS.g * bw;
                accTh += dS.b * bw;
                wSum += bw;
            }
        }
    }
    if (wSum > 1e-4) {
        *albedo = accA / wSum;
        *normal = normalize(accN);
        *ao = accAo / wSum;
        *matId = select(0.0, 1.0, accM / wSum > 0.5);
        *thickness = accTh / wSum;
    } else {
        *albedo = vec3f(0.03, 0.07, 0.02);
        *normal = vec3f(0.0, 1.0, 0.0);
        *ao = 0.5;
        *matId = 1.0;
        *thickness = 0.3;
    }
}

fn sampleSliceHit(origin: vec2i, uv: vec2f, rayDepth: f32, surfDepth: ptr<function, f32>) -> bool {
    // Point-sample depth to avoid interpolating mid-air depth ramps across foreground/background gaps
    let px = clamp(vec2i(floor(clamp(uv, vec2f(0.0), vec2f(1.0)) * f32(ATLAS_TILE))), vec2i(0), vec2i(ATLAS_TILE - 1));
    let dS = textureLoad(depthAtlas, origin + px, 0);
    if (dS.a <= 0.5) { return false; }
    *surfDepth = dS.r;
    return (rayDepth <= (*surfDepth) && rayDepth >= (*surfDepth) - IMPOSTOR_SHELL);
}

fn marchAtlasCell(cellIdx: vec2i, ro: vec3f, rd: vec3f, tStart: f32, tEnd: f32, worldBase: vec3f, seed: f32,
                  hitT: ptr<function, f32>, hitAlb: ptr<function, vec3f>, hitNorm: ptr<function, vec3f>, hitAo: ptr<function, f32>, hitMat: ptr<function, f32>, hitThick: ptr<function, f32>) -> bool {
    let cellViewDir = octDecode(vec2f(cellIdx) / f32(ATLAS_GRID - 1));
    var right: vec3f;
    var up: vec3f;
    cellOrthoBasis(cellViewDir, &right, &up);
    let origin = cellIdx * ATLAS_TILE;

    const STEPS: i32 = 52;
    let dt = (tEnd - tStart) / f32(STEPS);
    var prevT = tStart;
    var found = false;
    var curT = tStart;
    var dummyD = 0.0;

    for (var i = 0; i < STEPS; i++) {
        curT = tStart + (f32(i) + 0.5) * dt;
        let p = ro + rd * curT;
        let mw = treeMacroWindXZ(p.y, worldBase, view.windStrength, view.windPhase, seed);
        let q = (p - vec3f(mw.x, 0.0, mw.y)) - view.treeCenter;
        let u = 0.5 * dot(q, right) / view.treeRadius + 0.5;
        let v = 0.5 * dot(q, up) / view.treeRadius + 0.5;
        let d = dot(q, cellViewDir) / view.treeRadius;
        if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
            if (sampleSliceHit(origin, vec2f(u, v), d, &dummyD)) {
                found = true;
                break;
            }
        }
        prevT = curT;
    }

    if (!found) { return false; }

    // 5-step binary refinement
    var lo = prevT;
    var hi = curT;
    for (var b = 0; b < 5; b++) {
        let mid = 0.5 * (lo + hi);
        let p = ro + rd * mid;
        let mw = treeMacroWindXZ(p.y, worldBase, view.windStrength, view.windPhase, seed);
        let q = (p - vec3f(mw.x, 0.0, mw.y)) - view.treeCenter;
        let u = 0.5 * dot(q, right) / view.treeRadius + 0.5;
        let v = 0.5 * dot(q, up) / view.treeRadius + 0.5;
        let d = dot(q, cellViewDir) / view.treeRadius;
        var inside = false;
        if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
            inside = sampleSliceHit(origin, vec2f(u, v), d, &dummyD);
        }
        if (inside) { hi = mid; } else { lo = mid; }
    }

    *hitT = hi;
    let pHit = ro + rd * (*hitT);
    let mwHit = treeMacroWindXZ(pHit.y, worldBase, view.windStrength, view.windPhase, seed);
    let qHit = (pHit - vec3f(mwHit.x, 0.0, mwHit.y)) - view.treeCenter;
    let hitUv = vec2f(0.5 * dot(qHit, right) / view.treeRadius + 0.5, 0.5 * dot(qHit, up) / view.treeRadius + 0.5);
    sampleAtlasFiltered(cellIdx, hitUv, hitAlb, hitNorm, hitAo, hitMat, hitThick);
    return true;
}

@fragment
fn impostorFragment(in: Box) -> Hit {
    let worldBase = in.place.xyz;
    let scale = in.place.w;
    let yaw = in.look.x;
    let seed = in.look.y;
    let tint = in.look.z;

    let ro = rotateYVec((view.camPos - worldBase) / scale, -yaw);
    let pBox = rotateYVec((in.world - worldBase) / scale, -yaw);
    let rd = normalize(pBox - ro);

    let bminPad = view.boxMin - vec3f(0.15, 0.01, 0.15);
    let bmaxPad = view.boxMax + vec3f(0.15, 0.02, 0.15);
    let boxCenter = 0.5 * (bminPad + bmaxPad);
    let boxHalf = 0.5 * (bmaxPad - bminPad);
    let span = boxIntersect(ro - boxCenter, rd, boxHalf);
    if (span.y <= 0.0) { discard; }
    let tStart = max(span.x, 0.0);
    let tEnd = span.y;

    let viewDir = normalize(ro - view.treeCenter);
    let gridUv = clamp(octEncode(viewDir) * f32(ATLAS_GRID - 1), vec2f(0.0), vec2f(f32(ATLAS_GRID - 1) - 1e-4));
    let cell = vec2i(floor(gridUv));
    let frac = gridUv - vec2f(cell);

    var c0: vec2i;
    var c1: vec2i;
    var c2: vec2i;
    var bary: vec3f;
    if (frac.x + frac.y <= 1.0) {
        c0 = cell;
        c1 = cell + vec2i(1, 0);
        c2 = cell + vec2i(0, 1);
        bary = vec3f(1.0 - frac.x - frac.y, frac.x, frac.y);
    } else {
        c0 = cell + vec2i(1, 1);
        c1 = cell + vec2i(1, 0);
        c2 = cell + vec2i(0, 1);
        bary = vec3f(frac.x + frac.y - 1.0, 1.0 - frac.y, 1.0 - frac.x);
    }
    // Select dominant cell from enclosing octahedral triangle (avoids multi-view ghosting & 3x march cost)
    var bestCell = c0;
    if (bary.y >= bary.x && bary.y >= bary.z) { bestCell = c1; } else if (bary.z > bary.x && bary.z > bary.y) { bestCell = c2; }

    var tHit: f32; var albedo: vec3f; var localNorm: vec3f; var ao: f32; var matId: f32; var thickness: f32;
    if (!marchAtlasCell(bestCell, ro, rd, tStart, tEnd, worldBase, seed, &tHit, &albedo, &localNorm, &ao, &matId, &thickness)) {
        discard;
    }

    let hitLocal = ro + rd * tHit;
    localNorm = normalize(localNorm);
    let worldNorm = normalize(rotateYVec(localNorm, yaw));
    albedo *= tint;

    let worldHit = worldBase + rotateYVec(hitLocal, yaw) * scale;
    let mwCur = treeMacroWindXZ(hitLocal.y, worldBase, view.windStrength, view.windPhase, seed);
    let mwPrev = treeMacroWindXZ(hitLocal.y, worldBase, view.windStrength, view.prevWindPhase, seed);
    let localPrev = hitLocal + vec3f(mwPrev.x - mwCur.x, 0.0, mwPrev.y - mwCur.y);
    let prevWorldHit = worldBase + rotateYVec(localPrev, yaw) * scale;

    let clip = view.viewProj * vec4f(worldHit, 1.0);

    let hdr = shadeForestSurface(worldHit, worldNorm, view.camPos, albedo, ao, matId, thickness);
    let dist = length(worldHit - view.camPos);

    let hdrTree = vec4f(hdr, 1.0 + step(0.5, matId));
    let normalDepth = vec4f(worldNorm, dist);
    let prevWorldRep = vec4f(prevWorldHit, REP_IMPOSTOR);
    return Hit(clip.z / clip.w, hdrTree, normalDepth, prevWorldRep);
}
