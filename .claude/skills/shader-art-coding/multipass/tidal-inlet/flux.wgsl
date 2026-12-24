// Pass 1: 4-pipe conservative shallow-water outgoing fluxes vec4f(fL, fR, fB, fT) in m^3/s.
// Reads: iChannel0 = state.prev, iChannel1 = flux.prev, iChannel2 = diag.prev. Writes: flux.curr.

fn pipeFlux(fPrev: f32, bSelf: f32, hSelf: f32, bNbr: f32, hNbr: f32,
            yGateFace: f32, gateCap: f32, width: f32, dist: f32, dt: f32) -> f32 {
    if (hSelf <= 1e-7) { return 0.0; }
    let zf = max(max(bSelf, bNbr), yGateFace);
    let hSelfF = max(0.0, (bSelf + hSelf) - zf);
    let hNbrF = max(0.0, (bNbr  + hNbr)  - zf);
    if (hSelfF <= 1e-7 && hNbrF <= 1e-7) { return 0.0; }
    let dEta = hSelfF - hNbrF;
    let hFace = min(max(hSelfF, hNbrF), gateCap);
    if (hFace <= 1e-7) { return 0.0; }
    let area = hFace * width;
    let velPrev = fPrev / max(area, 1e-5);
    let dragRate = 0.18 + 0.045 * abs(velPrev) / max(pow(hFace, 0.333333), 0.15);
    let damp = exp(-dragRate * dt);
    let f = max(0.0, fPrev * damp + dt * (INLET_GRAVITY * area / dist) * dEta);
    let cMax = sqrt(INLET_GRAVITY * hFace) + 2.5;
    let fCap = area * min(cMax, 0.45 * dist / max(dt, 1e-5));
    return min(f, fCap);
}

fn gateParams(xzSelf: vec2f, xzNbr: vec2f, yGateFace: ptr<function, f32>, gateCap: ptr<function, f32>) {
    let crossesX = (xzSelf.x < 0.0 && xzNbr.x >= 0.0) || (xzSelf.x >= 0.0 && xzNbr.x < 0.0);
    let zMid = 0.5 * (xzSelf.y + xzNbr.y);
    if (crossesX && abs(zMid) < 3.5) {
        if (GATE_OPEN <= 0.001) {
            *yGateFace = 2.5;
            *gateCap = 0.0;
        } else {
            *yGateFace = -2.0;
            *gateCap = 2.1 * saturate(GATE_OPEN);
        }
    } else {
        *yGateFace = -2.0;
        *gateCap = 1e6;
    }
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let p = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    if (frame.index == 0) {
        return vec4f(0.0);
    }
    let res = vec2f(size);
    let cellSize = simCellSize(res);
    let cellArea = cellSize.x * cellSize.y;
    let dt = max(frame.delta, 1e-5);
    let bMode = i32(floor(BOUNDARY_MODE + 0.5));

    let self_ = textureLoad(iChannel0, p, 0);
    let bSelf = self_.r;
    let hSelf = self_.g;
    if (hSelf <= 1e-7) {
        return vec4f(0.0);
    }

    let fPrev = textureLoad(iChannel1, p, 0);
    let xzSelf = simCellToWorld(p, res);

    // Left neighbor / West boundary
    var fL = 0.0;
    if (p.x > 0) {
        let nbr = textureLoad(iChannel0, p + vec2i(-1, 0), 0);
        let xzNbr = simCellToWorld(p + vec2i(-1, 0), res);
        var yG: f32;
        var gC: f32;
        gateParams(xzSelf, xzNbr, &yG, &gC);
        fL = pipeFlux(fPrev.x, bSelf, hSelf, nbr.r, nbr.g, yG, gC, cellSize.y, cellSize.x, dt);
    } else if (bMode == 1) {
        fL = pipeFlux(fPrev.x, bSelf, hSelf, bSelf, 0.0, -2.0, 1e6, cellSize.y, cellSize.x, dt);
    } else if (bMode == 2) {
        let hExt = max(0.0, tidalElevation(frame.time) - bSelf);
        fL = pipeFlux(fPrev.x, bSelf, hSelf, bSelf, hExt, -2.0, 1e6, cellSize.y, cellSize.x, dt);
    }

    // Right neighbor / East boundary
    var fR = 0.0;
    if (p.x < size.x - 1) {
        let nbr = textureLoad(iChannel0, p + vec2i(1, 0), 0);
        let xzNbr = simCellToWorld(p + vec2i(1, 0), res);
        var yG: f32;
        var gC: f32;
        gateParams(xzSelf, xzNbr, &yG, &gC);
        fR = pipeFlux(fPrev.y, bSelf, hSelf, nbr.r, nbr.g, yG, gC, cellSize.y, cellSize.x, dt);
    } else if (bMode == 1 || bMode == 2) {
        fR = pipeFlux(fPrev.y, bSelf, hSelf, bSelf, 0.0, -2.0, 1e6, cellSize.y, cellSize.x, dt);
    }

    // Bottom (-Z) and Top (+Z) neighbors (always sealed at domain walls)
    var fB = 0.0;
    if (p.y > 0) {
        let nbr = textureLoad(iChannel0, p + vec2i(0, -1), 0);
        fB = pipeFlux(fPrev.z, bSelf, hSelf, nbr.r, nbr.g, -2.0, 1e6, cellSize.x, cellSize.y, dt);
    }

    var fT = 0.0;
    if (p.y < size.y - 1) {
        let nbr = textureLoad(iChannel0, p + vec2i(0, 1), 0);
        fT = pipeFlux(fPrev.w, bSelf, hSelf, nbr.r, nbr.g, -2.0, 1e6, cellSize.x, cellSize.y, dt);
    }

    // Lisyarus-style per-cell outflow scaling guaranteeing non-negative depth & exact conservation
    let totalOut = fL + fR + fB + fT;
    let K = select(1.0, min(1.0, (hSelf * cellArea) / (dt * totalOut)), totalOut > 1e-20);
    return vec4f(fL, fR, fB, fT) * K;
}
