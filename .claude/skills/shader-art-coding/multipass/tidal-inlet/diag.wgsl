// Pass 3: Velocity diagnostics and cumulative boundary exchange ledgers.
// Target diag RGBA32F: .rg = velocity (vx, vz), .b = cumulative boundary water ledger (m^3),
//                      .a = cumulative boundary sediment ledger (m^3).
// Reads: iChannel0 = state.prev, iChannel1 = state.curr, iChannel2 = flux.curr, iChannel3 = diag.prev.

fn mainImage(fragCoord: vec2f) -> vec4f {
    let p = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    if (frame.index == 0) {
        return vec4f(0.0);
    }
    let res = vec2f(size);
    let cellSize = simCellSize(res);
    let dt = max(frame.delta, 1e-5);

    let statePrev = textureLoad(iChannel0, p, 0);
    let stateCurr = textureLoad(iChannel1, p, 0);
    let fSelf = textureLoad(iChannel2, p, 0);
    let diagPrev = textureLoad(iChannel3, p, 0);

    var bndInW: f32;
    if (p.x == 0) { bndInW = westInletInflow(statePrev.r, statePrev.g, frame.time, dt, cellSize); } else { bndInW = 0.0; }
    var fInL: f32;
    if (p.x > 0) { fInL = textureLoad(iChannel2, p + vec2i(-1, 0), 0).y; } else { fInL = bndInW; }
    var fInR: f32;
    if (p.x < size.x - 1) { fInR = textureLoad(iChannel2, p + vec2i( 1, 0), 0).x; } else { fInR = 0.0; }
    var fInB: f32;
    if (p.y > 0) { fInB = textureLoad(iChannel2, p + vec2i( 0,-1), 0).w; } else { fInB = 0.0; }
    var fInT: f32;
    if (p.y < size.y - 1) { fInT = textureLoad(iChannel2, p + vec2i( 0, 1), 0).z; } else { fInT = 0.0; }

    let qX = 0.5 * ((fInL - fSelf.x) + (fSelf.y - fInR)) / cellSize.y;
    let qZ = 0.5 * ((fInB - fSelf.z) + (fSelf.w - fInT)) / cellSize.x;
    let vel = select(vec2f(0.0), vec2f(qX, qZ) / max(stateCurr.g, 0.02), stateCurr.g > 0.005);

    let bndOut = select(0.0, fSelf.x, p.x == 0)
                 + select(0.0, fSelf.y, p.x == size.x - 1)
                 + select(0.0, fSelf.z, p.y == 0)
                 + select(0.0, fSelf.w, p.y == size.y - 1);

    let waterLedger = diagPrev.b + dt * (bndInW - bndOut);

    var sedLedger = diagPrev.a;
    if (SEDIMENT_RATE > 0.0 && statePrev.g > 1e-6) {
        let cSelf = statePrev.b / statePrev.g;
        sedLedger -= cSelf * dt * bndOut;
    }

    return vec4f(vel, waterLedger, sedLedger);
}
