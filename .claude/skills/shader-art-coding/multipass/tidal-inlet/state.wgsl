// Pass 2: Conservative water depth, wetness, and mobile sediment update.
// Target state RGBA32F: .r = bed, .g = waterDepth (h), .b = sediment, .a = wetness.
// Reads: iChannel0 = state.prev, iChannel1 = flux.curr, iChannel2 = diag.prev. Writes: state.curr.

fn cellSedConc(stateCell: vec4f) -> f32 {
    return select(0.0, stateCell.b / stateCell.g, stateCell.g > 1e-6);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let p = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let res = vec2f(size);
    let xz = simCellToWorld(p, res);

    if (frame.index == 0) {
        let initM = i32(floor(INIT_MODE + 0.5));
        var bed: f32;
        if (initM == 3) { bed = textureLoad(iChannel0, p, 0).r; } else { bed = inletBed(xz); }
        let h = initialWaterDepth(xz, bed, initM);
        let wet = select(0.0, 1.0, h > 0.005);
        return vec4f(bed, h, 0.0, wet);
    }

    let cellSize = simCellSize(res);
    let cellArea = cellSize.x * cellSize.y;
    let dt = max(frame.delta, 1e-5);

    let prev = textureLoad(iChannel0, p, 0);
    let bed = prev.r;
    let hOld = prev.g;
    let sedOld = prev.b;
    let wetOld = prev.a;

    let fSelf = textureLoad(iChannel1, p, 0);
    var fInL: f32;
    if (p.x > 0) { fInL = textureLoad(iChannel1, p + vec2i(-1, 0), 0).y; } else { fInL = westInletInflow(bed, hOld, frame.time, dt, cellSize); }
    var fInR: f32;
    if (p.x < size.x - 1) { fInR = textureLoad(iChannel1, p + vec2i( 1, 0), 0).x; } else { fInR = 0.0; }
    var fInB: f32;
    if (p.y > 0) { fInB = textureLoad(iChannel1, p + vec2i( 0,-1), 0).w; } else { fInB = 0.0; }
    var fInT: f32;
    if (p.y < size.y - 1) { fInT = textureLoad(iChannel1, p + vec2i( 0, 1), 0).z; } else { fInT = 0.0; }

    let fOut = fSelf.x + fSelf.y + fSelf.z + fSelf.w;
    let fIn = fInL + fInR + fInB + fInT;
    let hNew = max(0.0, hOld + (dt / cellArea) * (fIn - fOut));

    // Delayed infiltration lag when submerged + lateral neighbor capillary wicking on porous exposed banks
    let erod = inletErodibility(xz);
    var wL: f32;
    if (p.x > 0) { wL = textureLoad(iChannel0, p + vec2i(-1, 0), 0).a; } else { wL = wetOld; }
    var wR: f32;
    if (p.x < size.x - 1) { wR = textureLoad(iChannel0, p + vec2i( 1, 0), 0).a; } else { wR = wetOld; }
    var wB: f32;
    if (p.y > 0) { wB = textureLoad(iChannel0, p + vec2i( 0,-1), 0).a; } else { wB = wetOld; }
    var wT: f32;
    if (p.y < size.y - 1) { wT = textureLoad(iChannel0, p + vec2i( 0, 1), 0).a; } else { wT = wetOld; }
    let wetMaxNbr = max(max(wL, wR), max(wB, wT));
    var wetNew: f32;
    if (hNew > 0.005) {
        wetNew = mix(wetOld, 1.0, 1.0 - exp(-2.4 * dt));
    } else {
        let wickTarget = 0.72 * wetMaxNbr * smoothstep(0.0, 0.35, erod);
        if (wetOld < wickTarget) {
            wetNew = mix(wetOld, wickTarget, 1.0 - exp(-1.2 * dt));
        } else {
            wetNew = wetOld * exp(-0.22 * dt);
        }
    }

    var bedNew = bed;
    var sedNew = 0.0;

    if (SEDIMENT_RATE > 0.0) {
        // Exact upwind conservative advection of suspended sediment using flux.curr
        let cSelf = cellSedConc(prev);
        var cL: f32;
        if (p.x > 0) { cL = cellSedConc(textureLoad(iChannel0, p + vec2i(-1, 0), 0)); } else { cL = 0.0; }
        var cR: f32;
        if (p.x < size.x - 1) { cR = cellSedConc(textureLoad(iChannel0, p + vec2i( 1, 0), 0)); } else { cR = 0.0; }
        var cB: f32;
        if (p.y > 0) { cB = cellSedConc(textureLoad(iChannel0, p + vec2i( 0,-1), 0)); } else { cB = 0.0; }
        var cT: f32;
        if (p.y < size.y - 1) { cT = cellSedConc(textureLoad(iChannel0, p + vec2i( 0, 1), 0)); } else { cT = 0.0; }

        let sedIn = (dt / cellArea) * (cL * fInL + cR * fInR + cB * fInB + cT * fInT);
        let sedOut = (dt / cellArea) * (cSelf * fOut);
        var sedAdv = max(0.0, sedOld + sedIn - sedOut);

        // Erodibility-weighted shear scour / prograding deposition preserving (bed + sediment) locally
        if (erod > 0.0) {
            let qX = 0.5 * ((fInL - fSelf.x) + (fSelf.y - fInR)) / cellSize.y;
            let qZ = 0.5 * ((fInB - fSelf.z) + (fSelf.w - fInT)) / cellSize.x;
            let speed = select(0.0, length(vec2f(qX, qZ)) / max(hNew, 0.03), hNew > 0.005);
            let cap = SEDIMENT_RATE * erod * 0.16 * max(0.0, speed * speed - 0.25) * smoothstep(0.01, 0.08, hNew);
            if (sedAdv < cap) {
                let bedFloor = inletBed(xz) - 0.68;
                let scour = min(0.50 * dt * erod * (cap - sedAdv), max(0.0, bed - bedFloor));
                bedNew -= scour;
                sedAdv += scour;
            } else {
                let deposit = min(1.35 * dt * (sedAdv - cap), sedAdv);
                bedNew += deposit;
                sedAdv -= deposit;
            }
        }
        sedNew = sedAdv;
    }

    return vec4f(bedNew, hNew, sedNew, wetNew);
}
