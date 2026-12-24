// The naive answer, for comparison: one upright picture a tree, which shimmers when the camera moves.
@group(1) @binding(0) var albedoAtlas: texture_2d<f32>;
@group(1) @binding(1) var normalAtlas: texture_2d<f32>;
@group(1) @binding(2) var depthAtlas: texture_2d<f32>;

struct Card {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) prevWorld: vec3f,
    @location(3) right: vec3f,
    @location(4) forward: vec3f,
    @location(5) tint: f32,
}

@vertex
fn cardVertex(@location(0) corner: vec2f, tree: Instance) -> Card {
    let worldBase = tree.place.xyz;
    let scale = tree.place.w;
    let seed = tree.look.y;

    let toCamXZ = normalize(vec2f(view.camPos.x - worldBase.x, view.camPos.z - worldBase.z) + vec2f(1e-5, 0.0));
    let cardRight = vec3f(toCamXZ.y, 0.0, -toCamXZ.x);
    let cardFwd = vec3f(toCamXZ.x, 0.0, toCamXZ.y);

    let localY = view.treeCenter.y + (corner.y * 2.0 - 1.0) * view.treeRadius;
    let localX = corner.x * view.treeRadius;

    let mwCur = treeMacroWindXZ(max(localY, 0.0), worldBase, view.windStrength, view.windPhase, seed);
    let mwPrev = treeMacroWindXZ(max(localY, 0.0), worldBase, view.windStrength, view.prevWindPhase, seed);

    let world = worldBase + cardRight * (localX * scale) + vec3f(mwCur.x * scale, localY * scale, mwCur.y * scale);
    let prevWorld = worldBase + cardRight * (localX * scale) + vec3f(mwPrev.x * scale, localY * scale, mwPrev.y * scale);
    return Card(raster(view.viewProj * vec4f(world, 1.0)), vec2f(0.5 + 0.5 * corner.x, corner.y), world, prevWorld, cardRight, cardFwd, tree.look.z);
}

@fragment
fn cardFragment(in: Card) -> Surface {
    // Fixed front horizon cell (ix=3, iy=1)
    let origin = vec2i(3 * ATLAS_TILE, 1 * ATLAS_TILE);
    let px = clamp(vec2i(floor(in.uv * f32(ATLAS_TILE))), vec2i(0), vec2i(ATLAS_TILE - 1));
    let aSample = textureLoad(albedoAtlas, origin + px, 0);
    if (aSample.a < 0.5) { discard; }

    let nSample = textureLoad(normalAtlas, origin + px, 0);
    let dSample = textureLoad(depthAtlas, origin + px, 0);

    let localN = normalize(nSample.rgb * 2.0 - 1.0);
    let worldN = normalize(in.right * localN.x + vec3f(0.0, 1.0, 0.0) * localN.y + in.forward * localN.z);
    let albedo = srgbToLinear(aSample.rgb) * in.tint;

    let hdr = shadeForestSurface(in.world, worldN, view.camPos, albedo, nSample.a, dSample.g, dSample.b);
    let dist = length(in.world - view.camPos);
    let hdrTree = vec4f(hdr, 1.0 + step(0.5, dSample.g));
    let normalDepth = vec4f(worldN, dist);
    let prevWorldRep = vec4f(in.prevWorld, REP_CARD);
    return Surface(hdrTree, normalDepth, prevWorldRep);
}
