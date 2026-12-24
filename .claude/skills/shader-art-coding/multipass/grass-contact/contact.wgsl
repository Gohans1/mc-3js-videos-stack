// World-anchored toroidal grass contact field with critically damped recovery.
// Row y = gridDim.y stores metadata: (0, gridDim.y) = (originX, originY, simStep, 1),
// (1, gridDim.y) = (probeX, probeZ, simTime, 1).

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let size = vec2i(frame.resolution);
    let pixel = vec2i(fragCoord);
    let gridDim = min(max(size - vec2i(0, 1), vec2i(1)), vec2i(CONTACT_RES));

    if (pixel.x >= gridDim.x || pixel.y > gridDim.y) {
        fragColor = vec4f(0.0);
        return fragColor;
    }

    let stepIndex = max(frame.index, 0);
    let simTime = f32(stepIndex) * CONTACT_FIXED_DT;
    let probeXZ = grassProbeXZ(simTime);
    let currOrigin = grassGridOrigin(probeXZ, gridDim);

    if (stepIndex == 0) {
        if (pixel.y == gridDim.y) {
            if (pixel.x == 0) { fragColor = vec4f(vec2f(currOrigin), 0.0, 1.0); } else if (pixel.x == 1) { fragColor = vec4f(probeXZ, 0.0, 1.0); } else { fragColor = vec4f(0.0); }
        } else {
            fragColor = vec4f(0.0);
        }
        return fragColor;
    }

    let meta0 = textureLoad(iChannel0, vec2i(0, gridDim.y), 0);
    let meta1 = textureLoad(iChannel0, vec2i(1, gridDim.y), 0);
    let prevOrigin = vec2i(floor(meta0.xy + 0.5));
    let prevProbeXZ = meta1.xy;

    if (pixel.y == gridDim.y) {
        if (pixel.x == 0) { fragColor = vec4f(vec2f(currOrigin), f32(stepIndex), 1.0); } else if (pixel.x == 1) { fragColor = vec4f(probeXZ, simTime, 1.0); } else { fragColor = vec4f(0.0); }
        return fragColor;
    }

    let worldCell = foliageCellToWorld(pixel, currOrigin, gridDim);
    let wasInWindow = foliageCellInWindow(worldCell, prevOrigin, gridDim);
    var prevState: vec4f;
    if (wasInWindow) { prevState = textureLoad(iChannel0, pixel, 0); } else { prevState = vec4f(0.0); }

    let cellWorldXZ = (vec2f(worldCell) + 0.5) * CONTACT_CELL_SIZE;
    let probeDelta = probeXZ - prevProbeXZ;
    let moveDist = length(probeDelta);
    // Avoid smearing velocity impulses across a grid-scale teleport
    let probeDir = select(vec2f(0.0), probeDelta / moveDist, moveDist > 1e-4 && moveDist < 2.0 * CONTACT_RADIUS);

    let delta = cellWorldXZ - probeXZ;
    let dist = length(delta);
    let contactMask = 1.0 - smoothstep(0.18 * CONTACT_RADIUS, CONTACT_RADIUS, dist);

    let radial = select(vec2f(0.0), delta / dist, dist > 1e-4);
    var pushDir = radial;
    if (dot(probeDir, probeDir) > 1e-4) {
        let along = dot(radial, probeDir);
        let perp = radial - probeDir * along;
        let lateral = select(radial, perp, along < 0.0);
        pushDir = lateral + 1.45 * probeDir;
    }
    let pushLen = length(pushDir);
    pushDir = select(vec2f(0.0), pushDir / pushLen, pushLen > 1e-4);
    let pushDisp = pushDir * (CONTACT_MAX_DISP * (0.60 + 0.40 * contactMask));

    fragColor = foliageContactStep(
        prevState,
        pushDisp,
        contactMask,
        contactMask,
        CONTACT_FIXED_DT,
        CONTACT_OMEGA,
        CONTACT_WEIGHT_DECAY,
        CONTACT_MAX_DISP,
        CONTACT_MAX_SPEED
    );
    return fragColor;
}
