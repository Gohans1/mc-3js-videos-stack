// Trees near the camera: the real mesh, bent by the wind.
struct Leafy {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) prevWorld: vec3f,
    @location(2) normal: vec3f,
    @location(3) albedo: vec3f,
    @location(4) material: vec4f, // material, wind weight, occlusion, thickness
}

fn evalDeformedWorld(localPos: vec3f, worldBase: vec3f, scale: f32, yaw: f32, seed: f32, windW: f32, phase: f32) -> vec3f {
    let bend = treeMacroWindXZ(localPos.y, worldBase, view.windStrength, phase, seed);
    let flutter = 0.009 * view.windStrength * windW * sin(phase * 3.1 + localPos.x * 13.0 + localPos.z * 11.0 + seed * TAU);
    let swayed = localPos + vec3f(bend.x + flutter, 0.0, bend.y + flutter * 0.6);
    return worldBase + rotateYVec(swayed, yaw) * scale;
}

@vertex
fn meshVertex(@location(0) local: vec3f, @location(1) normal: vec3f, @location(2) albedo: vec3f, @location(3) material: vec4f, tree: Instance) -> Leafy {
    let base = tree.place.xyz;
    let scale = tree.place.w;
    let yaw = tree.look.x;
    let seed = tree.look.y;
    let world = evalDeformedWorld(local, base, scale, yaw, seed, material.y, view.windPhase);
    let prevWorld = evalDeformedWorld(local, base, scale, yaw, seed, material.y, view.prevWindPhase);
    return Leafy(raster(view.viewProj * vec4f(world, 1.0)), world, prevWorld,
        normalize(rotateYVec(normal, yaw)), albedo * tree.look.z, material);
}

@fragment
fn meshFragment(in: Leafy) -> Surface {
    var n = normalize(in.normal);
    let v = normalize(view.camPos - in.world);
    if (in.material.x > 0.5) {
        // Keep two-sided foliage normals facing the viewer hemisphere to prevent backface black pinholes
        let nv = dot(n, v);
        if (nv < 0.0) { n = normalize(n - 1.65 * nv * v); }
    }
    let hdr = shadeForestSurface(in.world, n, view.camPos, in.albedo, in.material.z, in.material.x, in.material.w);
    let dist = length(in.world - view.camPos);
    let hdrTree = vec4f(hdr, 1.0 + step(0.5, in.material.x));
    let normalDepth = vec4f(n, dist);
    let prevWorldRep = vec4f(in.prevWorld, REP_MESH);
    return Surface(hdrTree, normalDepth, prevWorldRep);
}
