// Smoke dye advection using RK2 backtrace + clamped Catmull-Rom cubic interpolation.
// Zero artificial interior decay so dye mass balance reflects pure transport and outflow.
// iChannel0 = previous dye (RGBA32F: .r = smoke density, .g = tracer streak, .b = vorticity)
// iChannel1 = projected/advected vel (RGBA32F)
// iChannel2 = mask level 0 (RGBA32F)

fn bilerpVel(tex: texture_2d<f32>, coord: vec2f, ch: i32, size: vec2i) -> f32 {
    let c = clamp(coord, vec2f(0.0), vec2f(size - 1));
    let i0 = vec2i(floor(c));
    let i1 = min(i0 + 1, size - 1);
    let f = c - vec2f(i0);
    let v00 = textureLoad(tex, i0, 0);
    let v10 = textureLoad(tex, vec2i(i1.x, i0.y), 0);
    let v01 = textureLoad(tex, vec2i(i0.x, i1.y), 0);
    let v11 = textureLoad(tex, i1, 0);
    let a = select(mix(v00.g, v10.g, f.x), mix(v00.r, v10.r, f.x), ch == 0);
    let b = select(mix(v01.g, v11.g, f.x), mix(v01.r, v11.r, f.x), ch == 0);
    return mix(a, b, f.y);
}

fn sampleMACVel(tex: texture_2d<f32>, uv: vec2f, size: vec2i) -> vec2f {
    let n = vec2f(size);
    return vec2f(
        bilerpVel(tex, uv * n - vec2f(0.0, 0.5), 0, size),
        bilerpVel(tex, uv * n - vec2f(0.5, 0.0), 1, size)
    );
}

fn catmullWeights(t: f32, w0: ptr<function, f32>, w1: ptr<function, f32>, w2: ptr<function, f32>, w3: ptr<function, f32>) -> vec2f {
    let t2 = t * t;
    let t3 = t2 * t;
    *w0 = -0.5 * t + t2 - 0.5 * t3;
    *w1 = 1.0 - 2.5 * t2 + 1.5 * t3;
    *w2 = 0.5 * t + 2.0 * t2 - 1.5 * t3;
    *w3 = -0.5 * t2 + 0.5 * t3;
    return vec2f(t, 1.0 - t);
}

fn sampleDyeBicubicClamped(tex: texture_2d<f32>, uv: vec2f, size: vec2i) -> vec2f {
    let c = clamp(uv * vec2f(size) - 0.5, vec2f(0.0), vec2f(size - 1));
    let i0 = vec2i(floor(c));
    let f = c - vec2f(i0);

    var wx0: f32;
    var wx1: f32;
    var wx2: f32;
    var wx3: f32;
    var wy0: f32;
    var wy1: f32;
    var wy2: f32;
    var wy3: f32;
    catmullWeights(f.x, &wx0, &wx1, &wx2, &wx3);
    catmullWeights(f.y, &wy0, &wy1, &wy2, &wy3);

    var acc = vec2f(0.0);
    var minVal = vec2f(1e9);
    var maxVal = vec2f(-1e9);

    for (var dy = -1; dy <= 2; dy++) {
        let wy = select(select(select(wy3, wy2, dy == 1), wy1, dy == 0), wy0, dy == -1);
        let py = clamp(i0.y + dy, 0, size.y - 1);
        var row = vec2f(0.0);
        for (var dx = -1; dx <= 2; dx++) {
            let wx = select(select(select(wx3, wx2, dx == 1), wx1, dx == 0), wx0, dx == -1);
            let px = clamp(i0.x + dx, 0, size.x - 1);
            let s = textureLoad(tex, vec2i(px, py), 0).rg;
            row += wx * s;
            if ((dx == 0 || dx == 1) && (dy == 0 || dy == 1)) {
                minVal = min(minVal, s);
                maxVal = max(maxVal, s);
            }
        }
        acc += wy * row;
    }
    return clamp(acc, max(minVal, vec2f(0.0)), maxVal);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let ij = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let n = vec2f(size);
    let uv = (vec2f(ij) + 0.5) / n;
    let p = uvToDuct(uv);
    let cellType = textureLoad(iChannel2, ij, 0).a;

    if (cellType < 0.5) {
        return vec4f(0.0);
    }

    if (frame.index == 0) {
        // Seed an initial smoke core in the inlet leg so frame 1 is immediately readable.
        let s = (p.y + 0.55) / DUCT_HALF_WIDTH;
        let prof = 1.0 - smoothstep(0.76, 0.96, abs(s));
        let puff = (1.0 - smoothstep(-0.83, -0.45, p.x)) * prof;
        return vec4f(puff, puff, 0.0, 1.0);
    }

    let v0 = sampleMACVel(iChannel1, uv, size);
    let vMid = sampleMACVel(iChannel1, uv - 0.5 * SOLVER_DT * v0, size);
    let src = uv - SOLVER_DT * vMid;

    var dye = vec2f(0.0);
    if (src.x < 0.0 && abs(p.y + 0.55) < DUCT_HALF_WIDTH) {
        let s = (p.y + 0.55) / DUCT_HALF_WIDTH;
        let core = 1.0 - smoothstep(0.76, 0.96, abs(s));
        let ribbon = 0.68 + 0.32 * cos(6.2 * frame.time + 8.5 * s);
        dye = vec2f(core * ribbon, core * (0.5 + 0.5 * sin(4.0 * s + 4.4 * frame.time)));
    } else if (cellType < 1.5) {
        dye = sampleDyeBicubicClamped(iChannel0, src, size);
        if (p.x < -0.78) {
            let s = (p.y + 0.55) / DUCT_HALF_WIDTH;
            let jet = (1.0 - smoothstep(-0.85, -0.78, p.x)) * (1.0 - smoothstep(0.76, 0.96, abs(s)));
            let ribbon = 0.68 + 0.32 * cos(6.2 * frame.time + 8.5 * s);
            dye.r = max(dye.r, jet * ribbon);
            dye.g = max(dye.g, jet * (0.5 + 0.5 * sin(4.0 * s + 4.4 * frame.time)));
        }
    }

    // Compute local curl for visual/diagnostic richness.
    let xm = clamp(ij - vec2i(1, 0), vec2i(0), size - 1);
    let xp = clamp(ij + vec2i(1, 0), vec2i(0), size - 1);
    let ym = clamp(ij - vec2i(0, 1), vec2i(0), size - 1);
    let yp = clamp(ij + vec2i(0, 1), vec2i(0), size - 1);
    let dvdx = 0.5 * n.x * (textureLoad(iChannel1, xp, 0).g - textureLoad(iChannel1, xm, 0).g);
    let dudy = 0.5 * n.y * (textureLoad(iChannel1, yp, 0).r - textureLoad(iChannel1, ym, 0).r);
    let curl = dvdx - dudy;

    return vec4f(dye.r, dye.g, curl, 1.0);
}
