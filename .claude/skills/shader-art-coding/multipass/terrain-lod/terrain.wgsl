// The patches of the quadtree: rock, tundra and snow lit by a low sun, or views of the seams.
struct Patch {
    @location(3) offset: vec3f, // from the camera, worked out in 64 bits
    @location(4) origin: vec3f,
    @location(5) marks: vec3u,  // level, sides with a coarser neighbour, sides on a cube edge: 1 W, 2 E, 4 S, 8 N
}
struct Ground {
    @builtin(position) position: vec4f,
    @location(0) relative: vec3f,
    @location(1) world: vec3f,
    @location(2) normal: vec3f,
    @location(3) uv: vec2f,
    @location(4) @interpolate(flat) marks: vec3u,
}

@vertex
fn terrainVertex(@location(0) local: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, one: Patch) -> Ground {
    let relative = local + one.offset;
    return Ground(raster(view.viewProj * vec4f(relative, 1.0)), relative, local + one.origin, normal, uv, one.marks);
}

fn gradientNoise3D(p: vec3f) -> vec4f {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

    let g000 = hash33(i) * 2.0 - 1.0;
    let g100 = hash33(i + vec3f(1, 0, 0)) * 2.0 - 1.0;
    let g010 = hash33(i + vec3f(0, 1, 0)) * 2.0 - 1.0;
    let g110 = hash33(i + vec3f(1, 1, 0)) * 2.0 - 1.0;
    let g001 = hash33(i + vec3f(0, 0, 1)) * 2.0 - 1.0;
    let g101 = hash33(i + vec3f(1, 0, 1)) * 2.0 - 1.0;
    let g011 = hash33(i + vec3f(0, 1, 1)) * 2.0 - 1.0;
    let g111 = hash33(i + vec3f(1, 1, 1)) * 2.0 - 1.0;

    let v000 = dot(g000, f);
    let v100 = dot(g100, f - vec3f(1, 0, 0));
    let v010 = dot(g010, f - vec3f(0, 1, 0));
    let v110 = dot(g110, f - vec3f(1, 1, 0));
    let v001 = dot(g001, f - vec3f(0, 0, 1));
    let v101 = dot(g101, f - vec3f(1, 0, 1));
    let v011 = dot(g011, f - vec3f(0, 1, 1));
    let v111 = dot(g111, f - vec3f(1, 1, 1));

    let kx = v100 - v000;
    let ky = v010 - v000;
    let kz = v001 - v000;
    let kxy = v000 - v100 - v010 + v110;
    let kyz = v000 - v010 - v001 + v011;
    let kzx = v000 - v100 - v001 + v101;
    let kxyz = -v000 + v100 + v010 - v110 + v001 - v101 - v011 + v111;

    let val = v000 + kx * u.x + ky * u.y + kz * u.z
              + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
    let grad = g000 + (g100 - g000) * u.x + (g010 - g000) * u.y + (g001 - g000) * u.z
              + (g000 - g100 - g010 + g110) * u.x * u.y
              + (g000 - g010 - g001 + g011) * u.y * u.z
              + (g000 - g100 - g001 + g101) * u.z * u.x
              + (-g000 + g100 + g010 - g110 + g001 - g101 - g011 + g111) * u.x * u.y * u.z
              + du * vec3f(kx + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
                          ky + kxy * u.x + kyz * u.z + kxyz * u.x * u.z,
                          kz + kyz * u.y + kzx * u.x + kxyz * u.x * u.y);
    return vec4f(val, grad);
}

fn fbm3(p_in: vec3f) -> f32 {
    var p = p_in;
    var s = 0.0;
    var a = 0.5;
    for (var i = 0; i < 4; i++) {
        s += a * gradientNoise3D(p).x;
        p = p * 2.03 + vec3f(17.1, -9.3, 5.7);
        a *= 0.5;
    }
    return s / 0.9375;
}

fn ridged3(p_in: vec3f) -> f32 {
    var p = p_in;
    var s = 0.0;
    var a = 0.5;
    var w = 1.0;
    var norm = 0.0;
    for (var i = 0; i < 4; i++) {
        let g = gradientNoise3D(p).x * 1.32;
        var n = max(0.0, 1.0 - sqrt(g * g + 0.0055));
        n *= n;
        s += a * n * w;
        norm += a;
        w = saturate(n * 1.95);
        p = p * 2.07 + vec3f(11.3, 7.1, -15.9);
        a *= 0.5;
    }
    return s / norm;
}

fn lodPalette(lvl: i32) -> vec3f {
    let c0 = vec3f(0.16, 0.28, 0.65);
    let c1 = vec3f(0.14, 0.56, 0.78);
    let c2 = vec3f(0.18, 0.74, 0.54);
    let c3 = vec3f(0.62, 0.82, 0.24);
    let c4 = vec3f(0.95, 0.66, 0.16);
    let c5 = vec3f(0.92, 0.30, 0.20);
    let c6 = vec3f(0.84, 0.20, 0.62);
    let c7 = vec3f(0.95, 0.88, 0.96);
    if (lvl <= 0) { return c0; }
    if (lvl == 1) { return c1; }
    if (lvl == 2) { return c2; }
    if (lvl == 3) { return c3; }
    if (lvl == 4) { return c4; }
    if (lvl == 5) { return c5; }
    if (lvl == 6) { return c6; }
    return c7;
}

@fragment
fn terrainFragment(in: Ground) -> @location(0) vec4f {
    let sunDir = view.sunDir;
    let geomN = normalize(in.normal);
    let upDir = select(vec3f(0.0, 1.0, 0.0), normalize(in.world), view.ball == 1u);
    let alt = select(in.world.y, length(in.world) - PLANET_RADIUS, view.ball == 1u);
    let dist = length(in.relative);
    let V = -in.relative / max(dist, 1e-5);

    // Canonical coordinate for footprint-filtered micro-detail (100% continuous across all boundaries)
    let sampleCoord = select(in.world, normalize(in.world) * PLANET_RADIUS, view.ball == 1u);
    let footprint = max(length(fwidth(sampleCoord)), 0.0005);

    // Neutral grayscale debug mode: strict R == G == B
    if (view.debugMode == 1) {
        let ndl = max(dot(geomN, sunDir), 0.0);
        let skyFill = 0.5 + 0.5 * dot(geomN, upDir);
        let shade = 0.68 * (0.22 * skyFill + 0.82 * ndl);
        let col = linearToSrgb(tonemapACES(vec3f(shade * view.exposure)));
        return vec4f(vec3f(col.r), 1.0);
    }

    // Normal debug mode
    if (view.debugMode == 2) {
        return vec4f(geomN * 0.5 + 0.5, 1.0);
    }

    // Multi-band Nyquist-filtered isotropic 3D micro-normals (identical scale/orientation on all 6 faces, 12 edges, 8 corners).
    // Branch on fade > 0.001 so distant/orbit pixels skip unused fine octaves (cuts shader cost without aliasing).
    const isoRot = mat3x3f(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
    let fMacro = 0.52;
    let fMed = 2.35;
    let fFine = 9.80;
    let fadeMacro = 1.0 - smoothstep(0.16, 0.42, footprint * fMacro);
    let fadeMed = 1.0 - smoothstep(0.16, 0.42, footprint * fMed);
    let fadeFine = 1.0 - smoothstep(0.15, 0.40, footprint * fFine);

    var dMacro = vec4f(0.0);
    var dMed = vec4f(0.0);
    var dFine = vec4f(0.0);
    if (fadeMacro > 0.001) { dMacro = gradientNoise3D(sampleCoord * fMacro); }
    if (fadeMed   > 0.001) { dMed = gradientNoise3D((isoRot * sampleCoord) * fMed); }
    if (fadeFine  > 0.001) { dFine = gradientNoise3D(sampleCoord * fFine); }

    let gMacro = dMacro.yzw * 0.58 * fadeMacro;
    let gMed = (transpose(isoRot) * dMed.yzw) * 0.38 * fadeMed;
    let gFine = dFine.yzw * 0.22 * fadeFine;

    let slopeUp = clamp(dot(geomN, upDir), -1.0, 1.0);
    let seaBasin = select(0.0, 1.0 - smoothstep(-1.1, 0.25, alt), view.ball == 1u) * smoothstep(0.76, 0.94, slopeUp);
    let valleyTundra = (1.0 - smoothstep(0.2, 3.8, alt)) * smoothstep(0.74, 0.94, slopeUp);
    let snowNoise = fbm3(sampleCoord * 0.14);
    let snowFactor = smoothstep(view.snowLine - 1.2, view.snowLine + 2.0, alt + 1.45 * snowNoise)
                     * smoothstep(0.73, 0.91, slopeUp);

    let rockBump = gMacro * 0.80 + gMed * 0.76 + gFine * 0.62;
    let snowBump = gMacro * 0.14 + gMed * 0.30 + gFine * 0.36;
    var microGrad = mix(rockBump, snowBump, snowFactor) * (1.0 - 0.62 * valleyTundra) * (1.0 - seaBasin);
    microGrad -= geomN * dot(microGrad, geomN);
    let N = normalize(geomN - microGrad);

    // Seam / LOD wireframe & diagnostic highlight mode
    if (view.debugMode == 3 || view.debugMode == 4) {
        let ndl = max(dot(geomN, sunDir), 0.0);
        var lit = 0.25 + 0.75 * ndl;
        var baseCol: vec3f;
        if (view.debugMode == 4) { baseCol = lodPalette(i32(in.marks.x)) * (0.35 + 0.65 * lit); } else { baseCol = mix(vec3f(0.14, 0.17, 0.21), vec3f(0.55, 0.62, 0.70), snowFactor) * lit * 0.65; }

        // Wireframe quad grid inside patch
        let gUV = in.uv * GRID_SIZE;
        let gDist = abs(fract(gUV - 0.5) - 0.5) / max(fwidth(gUV), vec2f(1e-4));
        let gridLine = 1.0 - min(min(gDist.x, gDist.y), 1.0);
        baseCol = mix(baseCol, vec3f(0.75, 0.85, 0.95), gridLine * 0.22);

        // Patch edge distances (W: x=0, E: x=1, S: y=0, N: y=1)
        let fwUV = max(fwidth(in.uv), vec2f(1e-4));
        let dW = in.uv.x / fwUV.x;
        let dE = (1.0 - in.uv.x) / fwUV.x;
        let dS = in.uv.y / fwUV.y;
        let dN = (1.0 - in.uv.y) / fwUV.y;

        let edgeThick = 2.0;
        var wMask = 1.0 - smoothstep(0.5, edgeThick, dW);
        var eMask = 1.0 - smoothstep(0.5, edgeThick, dE);
        var sMask = 1.0 - smoothstep(0.5, edgeThick, dS);
        var nMask = 1.0 - smoothstep(0.5, edgeThick, dN);

        let stW = (in.marks.y & 1u);
        let stE = (in.marks.y & 2u);
        let stS = (in.marks.y & 4u);
        let stN = (in.marks.y & 8u);

        let ceW = (in.marks.z & 1u);
        let ceE = (in.marks.z & 2u);
        let ceS = (in.marks.z & 4u);
        let ceN = (in.marks.z & 8u);

        // Same-LOD patch boundary = cyan, 2:1 stitched LOD transition = bright amber, cube-face edge = magenta
        let colW = select(select(vec3f(0.20, 0.88, 1.0), vec3f(1.0, 0.62, 0.08), stW != 0u), vec3f(1.0, 0.18, 0.82), ceW != 0u);
        let colE = select(select(vec3f(0.20, 0.88, 1.0), vec3f(1.0, 0.62, 0.08), stE != 0u), vec3f(1.0, 0.18, 0.82), ceE != 0u);
        let colS = select(select(vec3f(0.20, 0.88, 1.0), vec3f(1.0, 0.62, 0.08), stS != 0u), vec3f(1.0, 0.18, 0.82), ceS != 0u);
        let colN = select(select(vec3f(0.20, 0.88, 1.0), vec3f(1.0, 0.62, 0.08), stN != 0u), vec3f(1.0, 0.18, 0.82), ceN != 0u);

        // Emphasize stitched/cube edges slightly wider
        if (stW != 0u || ceW != 0u) { wMask = 1.0 - smoothstep(0.5, 3.2, dW); }
        if (stE != 0u || ceE != 0u) { eMask = 1.0 - smoothstep(0.5, 3.2, dE); }
        if (stS != 0u || ceS != 0u) { sMask = 1.0 - smoothstep(0.5, 3.2, dS); }
        if (stN != 0u || ceN != 0u) { nMask = 1.0 - smoothstep(0.5, 3.2, dN); }

        baseCol = mix(baseCol, colW, wMask * 0.92);
        baseCol = mix(baseCol, colE, eMask * 0.92);
        baseCol = mix(baseCol, colS, sMask * 0.92);
        baseCol = mix(baseCol, colN, nMask * 0.92);

        // Cube corner beacon (both intersecting edges are cube edges)
        let cSW = f32(ceW != 0u && ceS != 0u) * (1.0 - smoothstep(1.0, 6.0, length(vec2f(dW, dS))));
        let cSE = f32(ceE != 0u && ceS != 0u) * (1.0 - smoothstep(1.0, 6.0, length(vec2f(dE, dS))));
        let cNW = f32(ceW != 0u && ceN != 0u) * (1.0 - smoothstep(1.0, 6.0, length(vec2f(dW, dN))));
        let cNE = f32(ceE != 0u && ceN != 0u) * (1.0 - smoothstep(1.0, 6.0, length(vec2f(dE, dN))));
        let cornerGlow = max(max(cSW, cSE), max(cNW, cNE));
        baseCol = mix(baseCol, vec3f(1.0, 0.94, 0.25), cornerGlow);

        return vec4f(saturate(baseCol), 1.0);
    }

    // ---- Final procedural alpine snow-ridge / planetary shading ----
    let macroTex = 0.5 + 0.5 * fbm3(sampleCoord * 0.28);
    let rockStrata = 0.5 + 0.5 * sin(alt * 3.2 + 3.8 * macroTex + 1.4 * dMed.x * fadeMed);
    let macroVal = (0.5 + 0.5 * dMacro.x) * fadeMacro + 0.5 * (1.0 - fadeMacro);
    let medVal = (0.5 + 0.5 * dMed.x) * fadeMed + 0.5 * (1.0 - fadeMed);
    let fineVal = (0.5 + 0.5 * dFine.x) * fadeFine + 0.5 * (1.0 - fadeFine);
    let microGrain = macroVal * 0.42 + medVal * 0.34 + fineVal * 0.24;

    // Granite crags, alpine tundra/slate valleys, oceanic glacial basins, and crisp wind-sculpted snow
    let graniteDark = vec3f(0.038, 0.044, 0.060);
    let graniteWarm = vec3f(0.245, 0.210, 0.178);
    let rockCol = mix(graniteDark, graniteWarm, 0.24 + 0.58 * microGrain) * (0.68 + 0.42 * rockStrata);

    let basinLow = mix(vec3f(0.018, 0.068, 0.155), vec3f(0.042, 0.118, 0.172), macroTex);
    let alpineTundra = mix(vec3f(0.088, 0.126, 0.088), vec3f(0.162, 0.158, 0.118), macroTex);
    var groundCol = mix(rockCol, alpineTundra, valleyTundra * 0.88);
    groundCol = mix(groundCol, basinLow, seaBasin * 0.94);

    // Cohesive granite buttress ribs & wind-scoured couloir rock outcrops (steep rocky ledges stay continuous without snow speckles)
    let cragField = ridged3(sampleCoord * 0.28);
    let cragRibs = smoothstep(0.32, 0.56, cragField + 0.05 * (macroVal - 0.5)) * (1.0 - smoothstep(0.66, 0.89, slopeUp));
    let snowMask = saturate(snowFactor * (1.0 - cragRibs * 0.96) * (1.0 - seaBasin));
    let snowCol = mix(vec3f(0.76, 0.85, 0.94), vec3f(0.96, 0.98, 1.00), 0.36 + 0.64 * microGrain);
    let albedo = mix(groundCol, snowCol, snowMask);

    // Lighting rig: warm low winter alpine sun + deep cobalt sky fill + crevice AO + snow SSS/glints
    let NoL = max(dot(N, sunDir), 0.0);
    let wrap = max((dot(N, sunDir) + 0.16) / 1.3456, 0.0);

    // Crevice / couloir ambient occlusion from macro rock relief and slope
    var creviceAO = clamp(0.58 + 0.42 * smoothstep(-0.32, 0.32, dMacro.x * fadeMacro) * (0.45 + 0.55 * slopeUp), 0.50, 1.0);
    creviceAO = mix(creviceAO, 1.0, max(seaBasin, valleyTundra * 0.72));

    // Planetary terminator attenuation in cube-sphere mode so night side gently drops into blue starlight
    let planetDay = select(1.0, smoothstep(-0.18, 0.24, dot(upDir, sunDir)), view.ball == 1u);
    let twilight = select(0.0, smoothstep(-0.22, 0.05, dot(upDir, sunDir)) * (1.0 - smoothstep(0.05, 0.35, dot(upDir, sunDir))), view.ball == 1u);
    var sunCol = mix(vec3f(1.96, 1.58, 1.24), vec3f(2.2, 1.05, 0.48), twilight * 0.85) * planetDay;
    if (view.lightMode == 1 || view.lightMode == 2) {
        // Grazing mode: crisp warm raking sunlight
        sunCol = mix(vec3f(2.24, 1.54, 1.00), vec3f(2.2, 0.95, 0.42), twilight * 0.8) * planetDay;
    }

    let skyAmb = vec3f(0.115, 0.255, 0.525) * (0.12 + 0.88 * planetDay);
    let bounceCol = vec3f(0.14, 0.18, 0.26) * (0.10 + 0.90 * planetDay);
    let skyHemi = 0.5 + 0.5 * dot(N, upDir);

    // Cornice/crest wrap & glacial blue SSS glow at grazing sun
    let sss = pow(saturate(dot(V, -sunDir) * 0.5 + 0.5), 3.0) * snowMask * (0.25 + 0.75 * wrap) * planetDay;
    let direct = sunCol * mix(NoL, wrap, snowMask * 0.14);
    let ambient = mix(bounceCol, skyAmb, skyHemi) * creviceAO;
    var lit = albedo * (direct + ambient) + vec3f(0.12, 0.38, 0.65) * sss * 0.34;

    // Crystalline snow sheen + grazing snow catchlight glints + smooth oceanic specular
    let H = normalize(sunDir + V);
    let NoH = max(dot(N, H), 0.0);
    let specPow = mix(mix(22.0, 56.0, snowMask), 110.0, seaBasin);
    let specAmp = mix(mix(0.05, 0.38, snowMask), 0.60, seaBasin) * NoL * planetDay;
    let glint = pow(NoH, 120.0) * (0.5 + 0.9 * max(dFine.x, 0.0)) * fadeFine * snowMask * NoL * planetDay * 0.45;
    lit += sunCol * (pow(NoH, specPow) * specAmp + glint);

    // Aerial perspective / horizon haze (orbit-to-ground continuous)
    let mu = dot(-V, sunDir);
    if (view.ball == 1u) {
        let camAlt = max(length(view.camPos) - PLANET_RADIUS, 0.0);
        let viewCos = max(dot(upDir, V), 0.05);
        let orbitFactor = smoothstep(25.0, 120.0, camAlt);
        let groundHaze = 1.0 - exp(-dist * 0.0046 * (0.35 + 0.65 * exp(-max(alt, 0.0) / 14.0)));
        let limbScatter = pow(1.0 - viewCos, 2.8) * 0.72 + 0.06;
        let hazeAmt = mix(groundHaze, clamp(limbScatter, 0.0, 0.78), orbitFactor);
        var scatterCol = mix(vec3f(0.26, 0.48, 0.80), vec3f(0.76, 0.66, 0.56), pow(max(mu, 0.0), 4.0) * 0.65);
        scatterCol *= (0.10 + 0.90 * planetDay);
        lit = mix(lit, scatterCol, hazeAmt);
    } else {
        let heightFade = exp(-max(alt, 0.0) * 0.045);
        let expFog = 1.0 - exp(-dist * 0.0022 * (0.55 + 0.45 * heightFade));
        let farFade = smoothstep(230.0, 360.0, dist);
        let hazeAmt = max(expFog, farFade);
        let fogCol = mix(vec3f(0.46, 0.60, 0.78), vec3f(0.84, 0.72, 0.58), pow(max(mu, 0.0), 5.0) * 0.55);
        lit = mix(lit, fogCol, saturate(hazeAmt));
    }

    let outCol = linearToSrgb(tonemapACES(lit * view.exposure));
    return vec4f(outCol, 1.0);
}
