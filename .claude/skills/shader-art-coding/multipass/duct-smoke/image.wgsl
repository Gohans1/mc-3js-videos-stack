// Display pass for 2D MAC fluid & multigrid smoke in a 90-degree bent elbow duct.
// Extrudes the 2D simulated smoke slice into a 3D transparent glass elbow duct with interior baffle,
// Beer-Lambert volumetric self-shadowing, Henyey-Greenstein scattering, and Fresnel glass reflections.
//
// iChannel0 = dye (RGBA32F: .r = density, .g = tracer, .b = vorticity)
// iChannel1 = vel (RGBA32F: .r = u, .g = v)
// iChannel2 = diag (RGBA32F: .r = p, .g = residual, .b = preDiv, .a = postDiv)
// iChannel3 = mask (RGBA32F: .r = wE, .g = wN, .b = wD, .a = cellType)
// @knob CAM_ANGLE 0 6.28 0.02 Camera orbit
// @knob CAM_PITCH 0.05 1.25 0.02 Camera elevation
// @knob CAM_ZOOM 0.6 2.2 0.05 Camera zoom
// @knob LIGHT_ANGLE 0 6.28 0.02 Light azimuth
// @knob LIGHT_ELEV 0.1 1.45 0.02 Light elevation
// @knob SOLVER_MODE 0 1 1 Solver (0=Jacobi, 1=MG)
// @knob GRID_SIZE 128 256 128 Grid (128 / 256)

const DEBUG_MODE: i32 = 0; // 0 3D duct smoke | 2 2D density slice | 3 2D velocity field | 5 pressure & divergence

const CAM_ANGLE: f32 = 0.46;
const CAM_PITCH: f32 = 0.36;
const CAM_ZOOM: f32 = 1.0;
const LIGHT_ANGLE: f32 = 2.35;
const LIGHT_ELEV: f32 = 0.78;
const SOLVER_MODE: f32 = 1.0;
const GRID_SIZE: f32 = 128.0;

// Fluid-masked bilinear interpolation: never bleeds solid wall/baffle texels into fluid.
fn sampleDyeSmooth(uv: vec2f) -> vec3f {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return vec3f(0.0); }
    let sz = vec2i(textureDimensions(iChannel0, 0));
    let res = vec2f(sz);
    let c = clamp(uv * res - 0.5, vec2f(0.0), res - 1.0);
    let i0 = vec2i(floor(c));
    let i1 = min(i0 + 1, sz - 1);
    let f = c - vec2f(i0);

    let p00 = i0;
    let p10 = vec2i(i1.x, i0.y);
    let p01 = vec2i(i0.x, i1.y);
    let p11 = i1;

    let w00 = (1.0 - f.x) * (1.0 - f.y) * step(0.5, textureLoad(iChannel3, p00, 0).a);
    let w10 = f.x * (1.0 - f.y) * step(0.5, textureLoad(iChannel3, p10, 0).a);
    let w01 = (1.0 - f.x) * f.y * step(0.5, textureLoad(iChannel3, p01, 0).a);
    let w11 = f.x * f.y * step(0.5, textureLoad(iChannel3, p11, 0).a);
    let wSum = w00 + w10 + w01 + w11;
    if (wSum < 1e-5) { return vec3f(0.0); }

    let acc = w00 * textureLoad(iChannel0, p00, 0).rgb
             + w10 * textureLoad(iChannel0, p10, 0).rgb
             + w01 * textureLoad(iChannel0, p01, 0).rgb
             + w11 * textureLoad(iChannel0, p11, 0).rgb;
    return acc / wSum;
}

fn sampleVelCenter(uv: vec2f) -> vec2f {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return vec2f(0.0); }
    let sz = vec2i(textureDimensions(iChannel1, 0));
    let res = vec2f(sz);
    let cu = clamp(uv * res - vec2f(0.0, 0.5), vec2f(0.0), res - 1.0);
    let iu0 = vec2i(floor(cu));
    let iu1 = min(iu0 + 1, sz - 1);
    let fu = cu - vec2f(iu0);
    let u = mix(
        mix(textureLoad(iChannel1, iu0, 0).r, textureLoad(iChannel1, vec2i(iu1.x, iu0.y), 0).r, fu.x),
        mix(textureLoad(iChannel1, vec2i(iu0.x, iu1.y), 0).r, textureLoad(iChannel1, iu1, 0).r, fu.x),
        fu.y
    );

    let cv = clamp(uv * res - vec2f(0.5, 0.0), vec2f(0.0), res - 1.0);
    let iv0 = vec2i(floor(cv));
    let iv1 = min(iv0 + 1, sz - 1);
    let fv = cv - vec2f(iv0);
    let v = mix(
        mix(textureLoad(iChannel1, iv0, 0).g, textureLoad(iChannel1, vec2i(iv1.x, iv0.y), 0).g, fv.x),
        mix(textureLoad(iChannel1, vec2i(iv0.x, iv1.y), 0).g, textureLoad(iChannel1, iv1, 0).g, fv.x),
        fv.y
    );
    return vec2f(u, v);
}

fn sampleDiagNearest(uv: vec2f) -> vec4f {
    let sz = vec2i(textureDimensions(iChannel2, 0));
    let ij = clamp(vec2i(uv * vec2f(sz)), vec2i(0), sz - 1);
    return textureLoad(iChannel2, ij, 0);
}

// --------------------------------------------------------------------------- 3D Duct Geometry

fn ductCross3D(p: vec3f) -> f32 {
    let dxy = ductChannelSDF(p.xy);
    let q = vec2f(dxy + 0.05, abs(p.z) - DUCT_HALF_DEPTH + 0.05);
    return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - 0.05;
}

fn ductInterior3D(p: vec3f) -> f32 {
    let dClip = max(-0.85 - p.x, p.y - 0.85);
    return max(ductCross3D(p), dClip);
}

fn ductGlass3D(p: vec3f) -> f32 {
    let dShell = abs(ductCross3D(p) - 0.5 * DUCT_WALL_T) - 0.5 * DUCT_WALL_T;
    let dClip = max(-0.85 - p.x, p.y - 0.85);
    return max(dShell, dClip);
}

fn ductBaffle3D(p: vec3f) -> f32 {
    let db = ductBaffleSDF(p.xy);
    let q = vec2f(db + 0.008, abs(p.z) - (DUCT_HALF_DEPTH - 0.004) + 0.008);
    return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - 0.008;
}

fn ductFlange3D(p: vec3f) -> f32 {
    let hollow = -ductCross3D(p) - 0.003;
    // Sleek open flange collars at inlet x = -0.82 and outlet y = 0.82
    var fIn = sdRoundBox(p - vec3f(-0.82, -0.55, 0.0), vec3f(0.026, 0.368, 0.368), 0.010);
    fIn = max(fIn, hollow);

    var fOut = sdRoundBox(p - vec3f(0.55, 0.82, 0.0), vec3f(0.368, 0.026, 0.368), 0.010);
    fOut = max(fOut, hollow);

    return min(fIn, fOut);
}

fn ductStand3D(p: vec3f) -> f32 {
    // Low-profile dark anodized support brackets under the inlet collar & elbow base
    var footIn = sdRoundBox(p - vec3f(-0.82, -0.975, 0.0), vec3f(0.045, 0.060, 0.30), 0.010);
    footIn = max(footIn, -ductCross3D(p) - DUCT_WALL_T);
    var footBend = sdRoundBox(p - vec3f(-0.15, -0.965, 0.0), vec3f(0.075, 0.070, 0.24), 0.012);
    footBend = max(footBend, -ductCross3D(p) - DUCT_WALL_T);
    return min(footIn, footBend);
}

// Returns vec2f(dist, matId): 1 = baffle, 2 = metal flange, 4 = matte charcoal stand
fn mapOpaque(p: vec3f) -> vec2f {
    let db = ductBaffle3D(p);
    let df = ductFlange3D(p);
    let ds = ductStand3D(p);
    var res = vec2f(db, 1.0);
    if (df < res.x) { res = vec2f(df, 2.0); }
    if (ds < res.x) { res = vec2f(ds, 4.0); }
    return res;
}

fn calcOpaqueNormal(p: vec3f) -> vec3f {
    const e: f32 = 0.0015;
    let k = vec2f(1.0, -1.0);
    return normalize(
        k.xyy * mapOpaque(p + k.xyy * e).x +
        k.yyx * mapOpaque(p + k.yyx * e).x +
        k.yxy * mapOpaque(p + k.yxy * e).x +
        k.xxx * mapOpaque(p + k.xxx * e).x
    );
}

fn calcGlassNormal(p: vec3f) -> vec3f {
    const e: f32 = 0.0015;
    let k = vec2f(1.0, -1.0);
    return normalize(
        k.xyy * ductGlass3D(p + k.xyy * e) +
        k.yyx * ductGlass3D(p + k.yyx * e) +
        k.yxy * ductGlass3D(p + k.yxy * e) +
        k.xxx * ductGlass3D(p + k.xxx * e)
    );
}

fn studioEnv(rd: vec3f, lightDir: vec3f) -> vec3f {
    let up = saturate(0.5 + 0.5 * rd.y);
    let sky = mix(vec3f(0.035, 0.042, 0.055), vec3f(0.11, 0.145, 0.19), pow(up, 1.4));
    // Soft overhead studio softbox strips for readable glass reflections
    let strip1 = smoothstep(0.75, 0.96, dot(rd, normalize(vec3f(-0.35, 0.85, 0.38))));
    let strip2 = smoothstep(0.82, 0.98, dot(rd, normalize(vec3f(0.75, 0.45, 0.45))));
    let sun = pow(max(dot(rd, lightDir), 0.0), 48.0);
    return sky + vec3f(0.85, 0.90, 0.96) * strip1 * 1.15
               + vec3f(0.60, 0.72, 0.88) * strip2 * 0.75
               + vec3f(1.2, 1.12, 0.98) * sun * 0.65;
}

fn smokeDensity3D(p: vec3f) -> f32 {
    if (abs(p.z) > DUCT_HALF_DEPTH) { return 0.0; }
    let sdf = ductFluidSDF(p.xy);
    if (sdf >= 0.0) { return 0.0; }
    let wallClear = 1.0 - smoothstep(-0.036, 0.0, sdf);
    let uv = ductToUv(p.xy);
    let dye = sampleDyeSmooth(uv);
    let rho = max(dye.r, 0.0);
    if (rho < 0.002) { return 0.0; }
    let zNorm = abs(p.z) / DUCT_HALF_DEPTH;
    let zProf = 1.0 - smoothstep(0.54, 1.0, zNorm);
    let gridAmp = 0.22 + 0.04 * saturate((GRID_SIZE - 128.0) / 128.0);
    let billow = (1.0 - gridAmp) + gridAmp * sin(11.0 * p.z + 4.5 * dye.g + 0.32 * dye.b);
    return rho * wallClear * zProf * billow * 7.6;
}

fn lightOpticalDepth(p: vec3f, lightDir: vec3f) -> f32 {
    var depth = 0.0;
    let ds = 0.13;
    for (var i = 1; i <= 6; i++) {
        let q = p + lightDir * (f32(i) * ds);
        if (ductBaffle3D(q) < 0.01) {
            depth += 7.5;
            break;
        }
        depth += smokeDensity3D(q) * ds;
    }
    return depth;
}

fn shadeBackdropAndBench(ro: vec3f, rd: vec3f, lightDir: vec3f, lightCol: vec3f, tFloor: ptr<function, f32>) -> vec3f {
    *tFloor = iPlane(ro, rd, vec3f(0.0, 1.0, 0.0), 1.035);
    // Before the early return: WGSL allows derivatives only where every pixel arrives.
    let gridWidth = fwidth((ro.xz + rd.xz * (*tFloor)) * 2.0);
    let env = studioEnv(rd, lightDir);
    if ((*tFloor) <= 0.0 || (*tFloor) > 34.0) {
        *tFloor = 34.0;
        return env;
    }
    let pf = ro + rd * (*tFloor);
    // Brushed slate lab bench with subtle metric grid
    let g = abs(fract(pf.xz * 2.0 - 0.5) - 0.5) / max(gridWidth, vec2f(0.002));
    let gridLine = 1.0 - min(min(g.x, g.y), 1.0);
    let albedo = mix(vec3f(0.042, 0.048, 0.058), vec3f(0.075, 0.088, 0.105), 0.35 * gridLine);

    // Approximate shadow from duct walls, baffle, and smoke onto bench
    var shadow = 1.0;
    if (lightDir.y > 0.05) {
        let pDuct = pf + lightDir * ((0.0 - pf.y) / lightDir.y);
        let dShadow = ductChannelSDF(pDuct.xy);
        let zMask = 1.0 - smoothstep(0.28, 0.45, abs(pDuct.z));
        let ductOcc = (1.0 - smoothstep(-0.06, 0.18, dShadow)) * zMask;
        let smokeShadow = 0.5 * (sampleDyeSmooth(ductToUv(pDuct.xy)).r
                                 + sampleDyeSmooth(ductToUv(pDuct.xy + vec2f(0.0, 0.08))).r) * zMask;
        shadow = clamp(1.0 - 0.34 * ductOcc - 0.32 * smokeShadow, 0.22, 1.0);
    }

    let n = vec3f(0.0, 1.0, 0.0);
    let NoL = max(dot(n, lightDir), 0.0);
    let col = albedo * (vec3f(0.15, 0.18, 0.23) + lightCol * NoL * shadow);
    let spec = specularGGX(n, -rd, lightDir, 0.48, vec3f(0.04)) * lightCol * shadow;
    let distFade = exp(-0.14 * max((*tFloor) - 2.0, 0.0)) * (1.0 - smoothstep(10.0, 30.0, (*tFloor)));
    return mix(env, col + spec, distFade);
}

fn render3D(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let zoom = clamp(CAM_ZOOM, 0.5, 2.5);
    let zoomFocus = saturate(zoom - 1.0);
    let target_ = mix(vec3f(-0.02, -0.04, 0.0), vec3f(0.32, -0.22, 0.0), zoomFocus);
    let dist = 2.65 / zoom;
    let ro = target_ + dist * vec3f(
        cos(CAM_PITCH) * sin(CAM_ANGLE),
        sin(CAM_PITCH),
        cos(CAM_PITCH) * cos(CAM_ANGLE)
    );
    let cam = cameraMatrix(ro, target_, 0.0);
    let rd = cameraRay(cam, uv, 1.85);

    let lightDir = normalize(vec3f(
        cos(LIGHT_ELEV) * cos(LIGHT_ANGLE),
        sin(LIGHT_ELEV),
        cos(LIGHT_ELEV) * sin(LIGHT_ANGLE)
    ));
    let lightCol = vec3f(3.65, 3.30, 2.75);

    var tFloor: f32;
    let bg = shadeBackdropAndBench(ro, rd, lightDir, lightCol, &tFloor);

    // Bound duct volume & solids tightly to maximize volumetric sampling resolution
    let boxCenter = vec3f(0.0, -0.06, 0.0);
    let tBox = iBox(ro - boxCenter, rd, vec3f(0.94, 0.99, 0.42));
    if (tBox.y < 0.0) { return bg; }

    let tStart = max(tBox.x, 0.0);
    let tEnd = min(tBox.y, tFloor);
    if (tEnd <= tStart) { return bg; }

    // 1. Trace opaque solids (interior baffle, metal flanges, dark stand)
    var tOpaque = tEnd;
    var hitMat = 0.0;
    var t = tStart;
    for (var i = 0; i < 64; i++) {
        let h = mapOpaque(ro + rd * t);
        if (h.x < 0.0012) {
            tOpaque = t;
            hitMat = h.y;
            break;
        }
        t += max(h.x * 0.85, 0.004);
        if (t >= tEnd) { break; }
    }

    var backCol = bg;
    if (hitMat > 0.5) {
        let pHit = ro + rd * tOpaque;
        let n = calcOpaqueNormal(pHit);
        let NoL = max(dot(n, lightDir), 0.0);
        let NoV = max(dot(n, -rd), 0.0);
        let v = -rd;
        if (hitMat < 1.5) {
            // Brushed dark gunmetal-steel interior baffle shaded by local smoke optical depth
            let bafShadow = exp(-0.75 * lightOpticalDepth(pHit, lightDir));
            let grain = 0.88 + 0.12 * valueNoise2d(vec2f(pHit.x + pHit.y, pHit.z) * 28.0);
            let alb = vec3f(0.048, 0.054, 0.064) * grain;
            let f0Baf = vec3f(0.52, 0.55, 0.60);
            let envR = studioEnv(reflect(rd, n), lightDir) * envBRDFApprox(f0Baf, NoV, 0.26);
            backCol = alb * (vec3f(0.14, 0.17, 0.22) + lightCol * NoL * bafShadow)
                    + specularGGX(n, v, lightDir, 0.24, f0Baf) * lightCol * bafShadow
                    + 0.45 * envR;
        } else if (hitMat < 2.5) {
            // Brushed dark anodized aluminum flanges
            let alb = vec3f(0.12, 0.135, 0.155);
            backCol = alb * (vec3f(0.22, 0.25, 0.30) + lightCol * NoL)
                    + specularGGX(n, v, lightDir, 0.28, vec3f(0.45)) * lightCol;
        } else {
            // Dark matte anodized charcoal lab stand
            let alb = vec3f(0.028, 0.032, 0.038);
            backCol = alb * (vec3f(0.15, 0.18, 0.22) + lightCol * NoL)
                    + specularGGX(n, v, lightDir, 0.56, vec3f(0.06)) * lightCol;
        }
    }

    // 2. Find front & back glass crossings before tOpaque
    var hitFrontGlass = false;
    var tGlassFront = tOpaque;
    t = tStart;
    for (var i = 0; i < 56; i++) {
        let dg = ductGlass3D(ro + rd * t);
        if (dg < 0.0012) {
            hitFrontGlass = true;
            tGlassFront = t;
            break;
        }
        t += max(dg * 0.85, 0.004);
        if (t >= tOpaque) { break; }
    }

    var hitBackGlass = false;
    var tGlassBack = tOpaque;
    if (hitMat < 0.5 && hitFrontGlass) {
        t = tOpaque - 0.002;
        for (var i = 0; i < 48; i++) {
            let dg = ductGlass3D(ro + rd * t);
            if (dg < 0.0015) {
                hitBackGlass = true;
                tGlassBack = t;
                break;
            }
            t -= max(dg * 0.85, 0.006);
            if (t <= tGlassFront + 0.05) { break; }
        }
    }

    if (hitBackGlass) {
        let pB = ro + rd * tGlassBack;
        var nB = calcGlassNormal(pB);
        if (dot(nB, -rd) < 0.0) { nB = -nB; }
        let Fb = fresnelSchlick(max(dot(nB, -rd), 0.0), vec3f(0.045)).x;
        let reflB = studioEnv(reflect(rd, nB), lightDir);
        let specB = specularGGX(nB, -rd, lightDir, 0.07, vec3f(0.045)) * lightCol;
        backCol = backCol * mix(vec3f(1.0), vec3f(0.84, 0.94, 0.93), 0.25) * (1.0 - 0.55 * Fb)
                + reflB * (0.45 * Fb) + specB * 0.55;
    }

    // 3. Volumetric smoke march inside the duct cavity
    var smokeRad = vec3f(0.0);
    var smokeT = vec3f(1.0);
    let tVol0 = select(tStart, max(tStart, tGlassFront), hitFrontGlass);
    let tVol1 = select(tOpaque, min(tOpaque, tGlassBack), hitBackGlass);
    if (tVol1 > tVol0 + 0.005) {
        const VSTEPS: i32 = 56;
        let ds = (tVol1 - tVol0) / f32(VSTEPS);
        let jitter = interleavedGradientNoiseFrame(floor(fragCoord), frame.index);
        var tv = tVol0 + ds * jitter;
        let mu = dot(rd, lightDir);
        let phase = 4.0 * PI * phaseDualHG(mu, 0.72, -0.22, 0.84);

        for (var i = 0; i < VSTEPS; i++) {
            let pv = ro + rd * tv;
            let rho = smokeDensity3D(pv);
            if (rho > 0.003) {
                let depth = lightOpticalDepth(pv, lightDir);
                let beer = exp(-depth * 2.55);
                let powder = beerPowder(depth * 2.55);
                let thinEdge = exp(-rho * 0.22);
                let rimScat = mix(0.42, 1.18, thinEdge);
                let direct = lightCol * phase * rimScat * mix(beer, powder, 0.45 - 0.35 * mu);
                let ambient = vec3f(0.055, 0.082, 0.128) * (0.35 + 0.65 * saturate(pv.y + 0.5));
                let albedo = mix(vec3f(0.68, 0.75, 0.83), vec3f(0.97, 0.93, 0.87), 0.38);
                let sigmaT = vec3f(rho * 1.48);
                volumeStep(&smokeRad, &smokeT, sigmaT, rho * albedo * (direct + ambient), ds);
                if (smokeT.x < 0.02) { break; }
            }
            tv += ds;
        }
    }

    var col = backCol * smokeT + smokeRad;

    // 4. Front glass interface Fresnel & crisp studio speculars
    if (hitFrontGlass) {
        let pF = ro + rd * tGlassFront;
        let nF = calcGlassNormal(pF);
        let NoV = max(dot(nF, -rd), 0.0);
        let Ff = fresnelSchlick(NoV, vec3f(0.048)).x;
        let reflF = studioEnv(reflect(rd, nF), lightDir);
        let specF = specularGGX(nF, -rd, lightDir, 0.05, vec3f(0.05)) * lightCol;
        let edgeRim = pow(1.0 - NoV, 3.0);
        let glassTint = mix(vec3f(0.95, 0.99, 0.98), vec3f(0.68, 0.88, 0.87), edgeRim * 0.72);
        col = col * glassTint * (1.0 - 0.85 * Ff) + reflF * (0.95 * Ff) + specF;
    }

    return col;
}

// --------------------------------------------------------------------------- 2D Diagnostic Modes

fn fitSquareUv(fragCoord: vec2f, inside: ptr<function, bool>) -> vec2f {
    let res = frame.resolution;
    let side = min(res.x, res.y) * 0.92;
    let origin = 0.5 * (res - vec2f(side));
    let uv = (fragCoord - origin) / side;
    *inside = all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
    return uv;
}

fn shadeSolidMask(uv: vec2f, sdf: f32) -> vec3f {
    let wall = 1.0 - smoothstep(-0.02, 0.0, sdf);
    let rim = 1.0 - smoothstep(0.0, 0.015, abs(sdf));
    let solidCol = mix(vec3f(0.08, 0.095, 0.115), vec3f(0.18, 0.21, 0.25), rim);
    return mix(solidCol, vec3f(0.02), wall);
}

fn renderDensity2D(fragCoord: vec2f) -> vec3f {
    var inside: bool;
    let uv = fitSquareUv(fragCoord, &inside);
    if (!inside) { return vec3f(0.03, 0.036, 0.045); }

    let p = uvToDuct(uv);
    let sdf = ductFluidSDF(p);
    if (sdf >= 0.0) { return shadeSolidMask(uv, sdf); }

    let dye = sampleDyeSmooth(uv);
    let rho = clamp(dye.r, 0.0, 1.3);
    var smokeCol = mix(vec3f(0.025, 0.035, 0.05), vec3f(0.18, 0.52, 0.68), smoothstep(0.0, 0.45, rho));
    smokeCol = mix(smokeCol, vec3f(0.96, 0.92, 0.84), smoothstep(0.42, 1.05, rho));
    return smokeCol;
}

fn renderVelocity2D(fragCoord: vec2f) -> vec3f {
    var inside: bool;
    let uv = fitSquareUv(fragCoord, &inside);
    if (!inside) { return vec3f(0.03, 0.036, 0.045); }

    let p = uvToDuct(uv);
    let sdf = ductFluidSDF(p);
    if (sdf >= 0.0) { return shadeSolidMask(uv, sdf); }

    let v = sampleVelCenter(uv);
    let speed = length(v);
    let ang = atan2(v.y, v.x);
    let dirHue = 0.5 + 0.5 * cos(ang + vec3f(0.0, 2.094, 4.188));
    var col = mix(vec3f(0.04, 0.05, 0.07), dirHue * (0.35 + 0.85 * clamp(speed * 1.1, 0.0, 1.2)), smoothstep(0.01, 0.25, speed));

    // Overlay clean directional velocity arrows on a 24x24 lattice
    let cell = uv * 24.0;
    let cellCenterUv = (floor(cell) + 0.5) / 24.0;
    if (ductFluidSDF(uvToDuct(cellCenterUv)) < -0.02) {
        let vc = sampleVelCenter(cellCenterUv);
        let sp = length(vc);
        if (sp > 0.02) {
            let dir = vc / sp;
            let local = fract(cell) - 0.5;
            let len = clamp(sp * 0.32, 0.12, 0.38);
            let dArrow = sdSegment(local, -dir * len, dir * len) - 0.035;
            let tip = length(local - dir * len) - 0.07;
            let mask = 1.0 - smoothstep(0.0, 0.04, min(dArrow, tip));
            col = mix(col, vec3f(0.98, 0.97, 0.92), 0.75 * mask);
        }
    }
    return col;
}

fn divergingMap(val: f32, scale: f32) -> vec3f {
    let t = clamp(val / scale, -1.0, 1.0);
    return select(mix(vec3f(0.04, 0.05, 0.065), vec3f(0.14, 0.62, 0.96), -t), mix(vec3f(0.04, 0.05, 0.065), vec3f(0.96, 0.34, 0.14), t), t >= 0.0);
}

fn renderDiagnostics2D(fragCoord: vec2f) -> vec3f {
    // 2x2 aspect-preserving diagnostic grid:
    //   Top-Left: Pre-projection divergence   | Top-Right: Post-projection divergence
    //   Bottom-Left: Pressure field p         | Bottom-Right: Pressure residual |r|
    let res = frame.resolution;
    let halfRes = 0.5 * res;
    let qx = select(1, 0, fragCoord.x < halfRes.x);
    let qy = select(1, 0, fragCoord.y < halfRes.y);
    let qLocal = fragCoord - vec2f(f32(qx), f32(qy)) * halfRes;
    let side = min(halfRes.x, halfRes.y) * 0.90;
    let qOrigin = 0.5 * (halfRes - vec2f(side));
    let uv = (qLocal - qOrigin) / side;

    if (min(qLocal.x, halfRes.x - qLocal.x) < 1.5 || min(qLocal.y, halfRes.y - qLocal.y) < 1.5) {
        return vec3f(0.20, 0.24, 0.28);
    }
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
        return vec3f(0.025, 0.03, 0.04);
    }

    let p = uvToDuct(uv);
    let sdf = ductFluidSDF(p);
    if (sdf >= 0.0) { return vec3f(0.09, 0.105, 0.125); }

    let diag = sampleDiagNearest(uv);
    // Subtle cell grid cue tied to GRID_SIZE and SOLVER_MODE indicator bar
    let cellEdge = abs(fract(uv * max(GRID_SIZE, 64.0)) - 0.5);
    let gridCue = smoothstep(0.46, 0.5, max(cellEdge.x, cellEdge.y)) * 0.06;

    if (qx == 0 && qy == 1) {
        return divergingMap(diag.b, 3.5) + gridCue;
    } else if (qx == 1 && qy == 1) {
        return divergingMap(diag.a, 3.5) + gridCue;
    } else if (qx == 0 && qy == 0) {
        let contour = 0.85 + 0.15 * cos(diag.r * 90.0);
        return divergingMap(diag.r, 0.14) * contour + gridCue;
    } else {
        let logRes = saturate((log2(max(abs(diag.g), 1e-6)) + 10.5) / 11.5);
        let resCol = mix(vec3f(0.03, 0.16, 0.18), vec3f(0.98, 0.68, 0.14), logRes);
        return mix(resCol, vec3f(0.95, 0.95, 0.95), 0.03 * SOLVER_MODE) + gridCue;
    }
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col: vec3f;
    if (DEBUG_MODE == 2) {
        col = linearToSrgb(renderDensity2D(fragCoord));
    } else if (DEBUG_MODE == 3) {
        col = linearToSrgb(renderVelocity2D(fragCoord));
    } else if (DEBUG_MODE == 5) {
        col = linearToSrgb(renderDiagnostics2D(fragCoord));
    } else {
        col = render3D(fragCoord);
        let exposure = 1.15 + 0.001 * saturate(SOLVER_MODE);
        col = linearToSrgb(tonemapAgX(col * exposure)) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
