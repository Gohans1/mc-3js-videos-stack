// Salt-marsh channels with connected topology: WFC hex-socket drainage network, glossy intertidal mudbanks,
// Spartina cordgrass & glasswort sward, raised dry earthen levees, shoreline WavesMask ripples and tidal animation.
// Reads solved topology/WavesMask textures from iChannel0/iChannel1 in the viewer, with an analytic standalone fallback.
// @render time=2.5
// @variant DEBUG_MODE=1
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
// @variant DEBUG_MODE=6
// @knob SEED 1 100 1 Seed
// @knob TIDE -0.24 0.6 0.01 Tide (m)
// @knob FAILED_SEED 0 1 1 Failed seed (#664)
// @knob SUN_ANGLE -1.2 1.2 0.05 Sun angle
// @knob CAMERA_YAW -1 1 0.05 Camera orbit
// @knob FLOOD_WAVE 0 2 0.05 Wave / flood
const DEBUG_MODE: i32 = 0; // 0 final | 1 sockets & levels | 2 normals | 3 drainage reachability | 4 WavesMask | 5 levee clearance | 6 failure diagnostics

const SEED: f32 = 40.0;
const TIDE: f32 = 0.10;
const FAILED_SEED: f32 = 0.0;
const SUN_ANGLE: f32 = 0.35;
const CAMERA_YAW: f32 = 0.0;
const FLOOD_WAVE: f32 = 1.0;

const SM_HEX_SPACING: f32 = 12.0;
const SM_HEX_ROW_STEP: f32 = 10.3923048; // 12 * sqrt(3) / 2
const SM_GRID = vec2f(9.0, 7.0);
const SM_ORIGIN = vec2f(51.0, 31.1769145);
const SM_WORLD_MIN = vec2f(-60.0, -42.0);
const SM_WORLD_SPAN = vec2f(120.0, 84.0);

// Shared vertical datum (m, +Y up), aligned with blood/shader_shapes/marsh.blood and glsl-studies fixtures
const SM_BED_L0: f32 = -0.86;
const SM_BED_L1: f32 = -0.68;
const SM_OPEN: f32 = -0.62;
const SM_BANK: f32 = 0.86;
const SM_LEVEE: f32 = 1.48;
const SM_TEST_TIDE: f32 = 0.18;
const SM_FAR: f32 = 180.0;
const SM_STEPS: i32 = 110;

const SM_EXTINCTION = vec3f(1.18, 0.86, 1.38); // warm amber-olive estuarine silt attenuation (1/m)
const SM_WATER_BODY = vec3f(0.026, 0.064, 0.056);

fn smHasBakedMap() -> bool {
    return vec2f(textureDimensions(iChannel0)).x > 16.0;
}

fn smFieldUV(xz: vec2f) -> vec2f {
    return clamp((xz - SM_WORLD_MIN) / SM_WORLD_SPAN, vec2f(0.002), vec2f(0.998));
}

// O(1) exact pointy-top odd-r hex lookup matching salt_marsh_solver.js (zero loops)
fn smWorldToHex(xz: vec2f) -> vec4f {
    let p = (xz + SM_ORIGIN) / SM_HEX_SPACING;
    let hg = hexGrid(p);
    let local = hg.xy * SM_HEX_SPACING;
    let centerP = p - hg.xy;
    let r = floor(centerP.y / 0.8660254 + 0.5);
    let odd = floorMod(abs(r), 2.0);
    let c = floor(centerP.x - 0.5 * odd + 0.5);
    return vec4f(local, c, r);
}

fn smInHexGrid(cr: vec2f) -> bool {
    return cr.x >= -0.5 && cr.x <= SM_GRID.x - 0.5 && cr.y >= -0.5 && cr.y <= SM_GRID.y - 0.5;
}

// Standalone analytic salt-marsh fallback (used when no solver textures are bound)
fn smFallbackField(p: vec2f) -> vec4f {
    let seedPhase = SEED * 1.37;
    let estuary = 1.0 - smoothstep(-28.0, -14.0, p.y + 3.2 * sin(p.x * 0.08 + seedPhase));
    var h = mix(SM_BANK, SM_OPEN, estuary);
    let wOff = mix(0.0, 0.14, smoothstep(-16.0, -4.0, p.y));

    let trunkAxis = 3.6 * sin(p.y * 0.075 + 0.4) - 1.5;
    let dTrunk = abs(p.x - trunkAxis);
    let forkY = -2.0;
    let branchSpan = max(p.y - forkY, 0.0);
    let leftAxis = trunkAxis - 0.62 * branchSpan - 2.2 * sin(branchSpan * 0.14);
    let rightAxis = trunkAxis + 0.58 * branchSpan + 1.8 * sin(branchSpan * 0.12 + 1.1);
    let dLeft = select(length(p - vec2f(trunkAxis, forkY)), abs(p.x - leftAxis), p.y > forkY);
    let dRight = select(length(p - vec2f(trunkAxis, forkY)), abs(p.x - rightAxis), p.y > forkY);
    let dTributary = abs(p.x - (rightAxis + 14.0 + 2.5 * sin(p.y * 0.09))) + max(-p.y - 6.0, 0.0) * 0.8;

    let mainD = select(min(dLeft, dRight), dTrunk, p.y <= forkY);
    let lvl = smoothstep(-6.0, 6.0, p.y);
    let chH = channelCrossSection(mainD, mix(0.65, 0.45, lvl), mix(3.2, 2.45, lvl), mix(SM_BED_L0, SM_BED_L1, lvl), SM_BANK).x;
    let tribH = channelCrossSection(dTributary, 0.35, 2.0, SM_BED_L1, SM_BANK).x;
    h = min(h, min(chH, tribH));

    // Raised dry earthen levee ridge flanking the eastern side of the fork (strictly SM_LEVEE = 1.48 m)
    let leveeAxis = 13.5 + 2.0 * sin(p.y * 0.08);
    let dLevee = length(vec2f(p.x - leveeAxis, max(abs(p.y - 3.0) - 14.0, 0.0)));
    let lvH = channelCrossSection(dLevee, 0.70, 3.10, SM_LEVEE, SM_BANK).x;
    let lvMask = saturate((lvH - SM_BANK) / (SM_LEVEE - SM_BANK));
    if (dLevee < 3.10) { h = max(h, lvH); }

    let waterRef = SM_TEST_TIDE + wOff;
    let shoreDist = clamp((waterRef - h) * 4.5, -12.0, 12.0);
    let feat = select(-saturate((SM_BANK - h) / (SM_BANK - SM_BED_L0)), lvMask, lvMask > 0.01);
    return vec4f(h, wOff, shoreDist, feat);
}

// Synthetic per-cell topology metadata for standalone fallback
fn smFallbackCell(cr: vec2f) -> vec4f {
    let c = cr.x;
    let r = cr.y;
    var kindBits = 0.0;
    var levelBits = 1365.0;
    var status = 0.0;
    var meta_ = 0.0;
    if (r < 0.5) {
        kindBits = 149796.0;
        levelBits = 0.0;
        status = 2.0;
    } else if (abs(c - 4.0) < 0.5 && r < 2.5) {
        kindBits = 64.0 + 65536.0;
        levelBits = 1365.0 - 16.0 - 1024.0;
        status = select(1.0, 2.0, r < 1.5);
        meta_ = r;
    } else if ((abs(c - 3.0) < 0.5 || abs(c - 5.0) < 0.5) && r >= 2.5 && r <= 5.5) {
        kindBits = 64.0 + 65536.0;
        status = 1.0;
        meta_ = r + 1.0;
    } else if (abs(c - 6.0) < 0.5 && r >= 2.5 && r <= 4.5) {
        kindBits = 3.0 + 1536.0;
        levelBits = 2.0 + 128.0 + 1365.0;
        status = 3.0;
    }
    if (FAILED_SEED > 0.5) {
        if (abs(c - 4.0) < 0.5 && abs(r - 2.0) < 0.5) {
            status = -1.0;
            meta_ = 45.0;
        } else if ((abs(c - 3.0) < 0.5 && abs(r - 2.0) < 0.5) ||
                   (abs(c - 5.0) < 0.5 && abs(r - 2.0) < 0.5) ||
                   (abs(c - 3.0) < 0.5 && abs(r - 3.0) < 0.5) ||
                   (abs(c - 4.0) < 0.5 && abs(r - 1.0) < 0.5)) {
            status = -2.0;
            meta_ = 63.0;
        }
    }
    return vec4f(kindBits, levelBits, status, meta_);
}

fn smSampleFieldRaw(xz: vec2f) -> vec4f {
    if (smHasBakedMap()) {
        // C1-smooth cubic sub-texel UV interpolation (Inigo Quilez 1-tap trick): eliminates bilinear diamond faceting
        let ts = vec2f(textureDimensions(iChannel0));
        let uv = smFieldUV(xz);
        let q = uv * ts - 0.5;
        let iq = floor(q);
        var fq = fract(q);
        fq = fq * fq * (3.0 - 2.0 * fq);
        return textureSampleLevel(iChannel0, iChannel0Sampler, (iq + fq + 0.5) / ts, 0.0);
    }
    return smFallbackField(xz);
}

// Interior-windowed organic bank warp: strictly zero at every hex edge (preserving exact socket continuity),
// gently meandering creek banks and estuary shorelines inside each cell in beauty mode.
fn smOrganicWarp(xz: vec2f, hexLocal: vec2f) -> vec2f {
    let win = hexInteriorWindow(hexLocal / SM_HEX_SPACING, 0.32);
    if (win <= 0.001) { return vec2f(0.0); }
    let seedOff = vec2f(SEED * 2.31, SEED * 1.17);
    let w = vec2f(valueNoise2d(xz * 0.16 + seedOff) - 0.5,
                  valueNoise2d(xz * 0.16 - seedOff + vec2f(11.3, 5.7)) - 0.5);
    return w * (1.75 * win);
}

fn smSampleField(xz: vec2f, hexLocal: vec2f) -> vec4f {
    if (DEBUG_MODE == 0) {
        let q = xz + smOrganicWarp(xz, hexLocal);
        var f0 = smSampleFieldRaw(q);
        // Broaden steep intertidal bank corners & creek confluences with a gentle 4-tap fillet
        // while keeping raised dry levees (f0.a > 0.04) and deep open water untouched.
        if (f0.a < 0.04 && f0.r > -0.78 && f0.r < 0.855) {
            const r: f32 = 0.95;
            let fx1 = smSampleFieldRaw(q + vec2f(r, 0.0));
            let fx2 = smSampleFieldRaw(q - vec2f(r, 0.0));
            let fz1 = smSampleFieldRaw(q + vec2f(0.0, r));
            let fz2 = smSampleFieldRaw(q - vec2f(0.0, r));
            let smoothH = 0.44 * f0.r + 0.14 * (fx1.r + fx2.r + fz1.r + fz2.r);
            let smoothB = 0.44 * f0.b + 0.14 * (fx1.b + fx2.b + fz1.b + fz2.b);
            let filletW = smoothstep(-0.78, -0.20, f0.r) * (1.0 - smoothstep(0.68, 0.855, f0.r));
            f0.r = mix(f0.r, smoothH, filletW * 0.85);
            f0.b = mix(f0.b, smoothB, filletW * 0.70);
        }
        return f0;
    } else {
        return smSampleFieldRaw(xz);
    }
}

fn smSampleCell(cr: vec2f) -> vec4f {
    if (smHasBakedMap()) {
        let ic = vec2i(clamp(cr, vec2f(0.0), SM_GRID - 1.0));
        return textureLoad(iChannel1, ic, 0);
    }
    return smFallbackCell(cr);
}

// Fast terrain height used inside coarse raymarch steps (single field fetch + cheap 1-octave relief)
fn smTerrainCoarse(xz: vec2f, field: vec4f, hexLocal: vec2f) -> f32 {
    let h = field.r;
    let win = hexInteriorWindow(hexLocal / SM_HEX_SPACING, 0.24);
    let bankMask = smoothstep(0.18, 0.78, h);
    let leveeMask = max(field.a, 0.0);
    let n0 = valueNoise2d(xz * 0.24 + vec2f(SEED * 1.7, SEED * 0.9)) - 0.5;
    let bankZone = smoothstep(-0.35, 0.20, h) * (1.0 - smoothstep(0.56, 0.90, h));
    let asym = (valueNoise2d(xz * 0.13 + vec2f(SEED * 0.71, -SEED * 0.43)) - 0.5) * 0.30;
    return h + win * (0.16 * n0 * bankMask * (1.0 - 0.72 * leveeMask)) + asym * bankZone * (1.0 - leveeMask);
}

// Lean C1-continuous macro terrain height for bisection & macro normals (world-space seamless across hex joins;
// fine micro-relief is applied analytically once at the hit point for sharper detail & higher GPU speed).
fn smTerrainHeight(xz: vec2f, field: vec4f, hexLocal: vec2f) -> f32 {
    let h = field.r;
    let win = hexInteriorWindow(hexLocal / SM_HEX_SPACING, 0.24);
    let leveeMask = max(field.a, 0.0);
    let bankMask = smoothstep(0.18, 0.78, h);
    let seedOff = vec2f(SEED * 1.7, SEED * 0.9);
    let n0 = valueNoise2d(xz * 0.24 + seedOff) - 0.5;
    let n1 = valueNoise2d(xz * 0.62 - seedOff * 0.5) - 0.5;

    // Seamless world-space creek bank sculpting: inner point-bar mud deposition shelf vs terraced outer scarp
    let bankZone = smoothstep(-0.35, 0.20, h) * (1.0 - smoothstep(0.56, 0.90, h)) * (1.0 - leveeMask);
    let asym = valueNoise2d(xz * 0.13 + vec2f(SEED * 0.71, -SEED * 0.43)) - 0.5;
    let pointBar = 0.30 * asym * bankZone;
    // Wave-cut micro-terracing & slumped mud shelves along steeper outer banks
    let slumpPhase = (h - 0.08) * 14.0 + 2.4 * n1;
    let terrace = 0.036 * sin(slumpPhase) * bankZone * (1.0 - smoothstep(-0.32, 0.16, asym));

    // Marsh plain broad undulation + world-space tussock hummocks
    let plainBroad = 0.16 * n0 * win;
    let plainMicro = 0.085 * n1 * bankMask * (1.0 - 0.80 * leveeMask);

    // Sculpted dry levee: compacted crown micro-relief (>= 0 so dry crest never drops below SM_LEVEE = 1.48 m)
    let crownMask = smoothstep(0.52, 0.92, leveeMask);
    let shoulderMask = smoothstep(0.08, 0.45, leveeMask) * (1.0 - crownMask);
    let leveeCrown = (0.060 * (1.0 - abs(2.0 * valueNoise2d(xz * 0.55 + seedOff) - 1.0)) + 0.024 * abs(n1)) * crownMask;
    let leveeShoulder = 0.055 * n1 * shoulderMask;

    return h + plainBroad * bankMask * (1.0 - 0.72 * leveeMask) + plainMicro + pointBar + terrace + leveeCrown + leveeShoulder;
}

fn smWaterLevel(field: vec4f) -> f32 {
    let surge = 0.035 * FLOOD_WAVE * sin(frame.time * 0.55);
    return TIDE + field.g + surge;
}

fn smSunDir() -> vec3f {
    let a = -0.88 + SUN_ANGLE;
    return normalize(vec3f(sin(a) * 0.95, 0.24 + 0.08 * cos(SUN_ANGLE), cos(a) * 0.95));
}

// Warm coastal late-afternoon estuary sky (rich linear cobalt zenith -> golden-apricot sunlit horizon)
fn smSky(rd: vec3f, sun: vec3f) -> vec3f {
    let y = max(rd.y, 0.002);
    let s = max(dot(rd, sun), 0.0);
    let zenith = vec3f(0.022, 0.095, 0.32);
    let horizon = mix(vec3f(0.24, 0.38, 0.52), vec3f(0.98, 0.52, 0.20), pow(s, 1.8));
    var col = mix(horizon, zenith, pow(saturate(y), 0.42));
    col += vec3f(0.75, 0.34, 0.10) * pow(s, 5.5) * (1.0 - 0.50 * saturate(y));
    var q = rd.xz / (y + 0.075);
    q = rot2(0.55) * q * vec2f(0.65, 1.35) + vec2f(8.0 + frame.time * 0.015, 3.0);
    let cl = 0.65 * (0.5 + 0.5 * fbm2d(q * 0.65, 3)) + 0.35 * (0.5 + 0.5 * valueNoise2d(q * 2.4));
    let vapor = smoothstep(0.47, 0.74, cl) * smoothstep(0.015, 0.18, y);
    let cDark = mix(vec3f(0.16, 0.22, 0.34), vec3f(0.52, 0.34, 0.22), pow(s, 2.2));
    let cLit = vec3f(1.52, 1.04, 0.62);
    col = mix(col, mix(cDark, cLit, smoothstep(0.45, 0.72, cl) * (0.50 + 0.50 * pow(s, 2.0))), vapor * 0.85);
    col += vec3f(5.8, 3.8, 1.8) * sunDisk(rd, sun, 0.014, 0.005);
    return col;
}

// Fast heightfield raymarch against max(terrain, water) + 6-step full-detail bisection
fn smTrace(ro: vec3f, rd: vec3f) -> vec3f {
    var t = 0.05;
    var prevT = 0.0;
    let ceiling = SM_LEVEE + 0.30;
    if (ro.y > ceiling) {
        if (rd.y >= -0.0001) { return vec3f(-1.0, 0.0, 0.0); }
        t = max(t, (ro.y - ceiling) / (-rd.y));
        prevT = t;
    }
    let closing = max(0.22, max(-rd.y, 0.0) + 1.50 * length(rd.xz));
    for (var i = 0; i < SM_STEPS; i++) {
        let p = ro + rd * t;
        if (p.y > ceiling + 0.1 && rd.y >= 0.0) { return vec3f(-1.0, 0.0, f32(i)); }
        let hx = smWorldToHex(p.xz);
        let f = smSampleField(p.xz, hx.xy);
        let surf = max(smTerrainCoarse(p.xz, f, hx.xy), smWaterLevel(f));
        let gap = p.y - surf;
        if (gap <= 0.0) {
            var lo = prevT;
            var hi = t;
            for (var j = 0; j < 6; j++) {
                let mid = 0.5 * (lo + hi);
                let q = ro + rd * mid;
                let hxq = smWorldToHex(q.xz);
                let fq = smSampleField(q.xz, hxq.xy);
                let sq = max(smTerrainHeight(q.xz, fq, hxq.xy), smWaterLevel(fq));
                if (q.y > sq) { lo = mid; } else { hi = mid; }
            }
            return vec3f(0.5 * (lo + hi), 1.0, f32(i));
        }
        prevT = t;
        t += max(0.10 + 0.011 * t, min(gap / closing, 3.0));
        if (t > SM_FAR) { break; }
    }
    return vec3f(-1.0, 0.0, f32(SM_STEPS));
}

fn smShadow(p: vec3f, sun: vec3f) -> f32 {
    var vis = 1.0;
    var t = 0.30;
    for (var i = 0; i < 18; i++) {
        let q = p + sun * t;
        if (q.y > SM_LEVEE + 0.25) { break; }
        let hxq = smWorldToHex(q.xz);
        let fq = smSampleField(q.xz, hxq.xy);
        let g = q.y - smTerrainCoarse(q.xz, fq, hxq.xy);
        vis = min(vis, saturate(0.5 + g / (0.08 + 0.07 * t)));
        if (vis < 0.01) { break; }
        t += clamp(g * 0.72, 0.30 + 0.11 * t, 2.8);
    }
    return vis;
}

fn smTerrainNormal(xz: vec2f, eps: f32) -> vec3f {
    let e = vec2f(eps, 0.0);
    let hpx = smWorldToHex(xz + e.xy);
    let hmx = smWorldToHex(xz - e.xy);
    let hpz = smWorldToHex(xz + e.yx);
    let hmz = smWorldToHex(xz - e.yx);
    let hx = smTerrainHeight(xz + e.xy, smSampleField(xz + e.xy, hpx.xy), hpx.xy) -
               smTerrainHeight(xz - e.xy, smSampleField(xz - e.xy, hmx.xy), hmx.xy);
    let hz = smTerrainHeight(xz + e.yx, smSampleField(xz + e.yx, hpz.xy), hpz.xy) -
               smTerrainHeight(xz - e.yx, smSampleField(xz - e.yx, hmz.xy), hmz.xy);
    return normalize(vec3f(-hx, 2.0 * eps, -hz));
}

fn smSocketColor(kind: i32) -> vec3f {
    if (kind == 1) { return vec3f(0.08, 0.85, 0.95); } // inlet: cyan
    if (kind == 2) { return vec3f(0.98, 0.52, 0.10); } // outlet: orange
    if (kind == 3) { return vec3f(0.96, 0.84, 0.22); } // levee: gold
    if (kind == 4) { return vec3f(0.10, 0.36, 0.86); } // open-water: blue
    return vec3f(0.32, 0.42, 0.24);                // mudbank: olive
}

fn smNearestEdgeDir(local: vec2f) -> i32 {
    var ang = atan2(local.y, local.x);
    if (ang < 0.0) { ang += TAU; }
    return i32(floorMod(floor(ang / (TAU / 6.0) + 0.5), 6.0));
}

fn smDebugOverlay(p: vec3f, n: vec3f, field: vec4f, hx: vec4f, cellData: vec4f, ground: f32, waterLvl: f32, footprint: f32) -> vec3f {
    let inGrid = smInHexGrid(hx.zw);
    let relief = 0.38 + 0.62 * max(dot(n, normalize(vec3f(-0.4, 0.85, 0.3))), 0.0);
    let localUnit = hx.xy / SM_HEX_SPACING;
    let edgeDist = hexEdgeDistance(localUnit);
    let hexLine = select(0.0, 1.0 - smoothstep(0.012, 0.032, edgeDist), inGrid);
    let kindBits = i32(cellData.r + 0.5);
    let levelBits = i32(cellData.g + 0.5);
    let status = select(-4.0, cellData.b, inGrid);
    let meta_ = cellData.a;
    let dir = smNearestEdgeDir(hx.xy);
    let edgeKind = (kindBits >> u32((dir * 3))) & 7;
    let edgeLevel = (levelBits >> u32((dir * 2))) & 3;

    if (DEBUG_MODE == 1) {
        if (!inGrid) { return vec3f(0.10, 0.12, 0.13) * relief; }
        let base = select(select(select(select(vec3f(0.24, 0.30, 0.18), vec3f(0.10, 0.36, 0.38), status > 0.5), vec3f(0.10, 0.24, 0.42), status > 1.5), vec3f(0.54, 0.44, 0.22), status > 2.5), vec3f(0.18, 0.16, 0.22), status < -0.5);
        var col = base * relief;
        let edgeBand = 1.0 - smoothstep(0.025, 0.12, edgeDist);
        let lvlRing = smoothstep(0.12, 0.145, edgeDist) * (1.0 - smoothstep(0.165, 0.195, edgeDist));
        let lvlCol = select(select(vec3f(1.0, 0.92, 0.45), vec3f(0.45, 0.95, 0.55), edgeLevel == 1), vec3f(0.15, 0.55, 0.95), edgeLevel == 0);
        col = mix(col, smSocketColor(edgeKind), edgeBand * 0.88);
        col = mix(col, lvlCol, lvlRing * 0.85);
        col = mix(col, vec3f(0.05), hexLine * 0.75);
        return col;
    } else if (DEBUG_MODE == 2) {
        return n * 0.5 + 0.5;
    } else if (DEBUG_MODE == 3) {
        if (!inGrid) { return vec3f(0.10, 0.12, 0.13) * relief; }
        var col = vec3f(0.16, 0.18, 0.15) * relief;
        if (status > 1.5 && status < 2.5) {
            col = vec3f(0.08, 0.52, 0.95) * (0.55 + 0.45 * relief);
        } else if (status > 0.5 && status < 1.5) {
            let normDist = saturate(meta_ / 10.0);
            let drainCol = mix(vec3f(0.05, 0.88, 0.78), vec3f(0.65, 0.95, 0.22), normDist);
            let pulse = 0.5 + 0.5 * sin(length(hx.xy) * 1.1 - frame.time * 3.5 + meta_ * 1.4);
            col = drainCol * (0.55 + 0.45 * relief) + vec3f(0.12, 0.22, 0.18) * pulse * smoothstep(0.0, 0.2, waterLvl - ground);
        } else if (status > 2.5) {
            col = vec3f(0.72, 0.58, 0.24) * relief;
        } else if (status < -0.5 && status > -1.5) {
            col = vec3f(1.0, 0.10, 0.14) * (0.65 + 0.35 * sin(frame.time * 5.0));
        } else if (status < -1.5 && status > -2.5) {
            col = vec3f(0.95, 0.48, 0.08) * (0.65 + 0.35 * relief);
        }
        col = mix(col, vec3f(0.04), hexLine * 0.65);
        return col;
    } else if (DEBUG_MODE == 4) {
        let shoreDist = field.b;
        let depth = max(waterLvl - ground, 0.0);
        let wm = shorelineWaveMask(max(shoreDist, 0.0), depth, frame.time * FLOOD_WAVE, 1.45, footprint);
        let dryCol = mix(vec3f(0.28, 0.24, 0.18), vec3f(0.12, 0.14, 0.11), saturate(-shoreDist / 5.0));
        let wetCol = mix(vec3f(0.06, 0.72, 0.82), vec3f(0.04, 0.14, 0.36), saturate(shoreDist / 6.0));
        var col = select(dryCol, wetCol, shoreDist >= 0.0);
        col = mix(col, vec3f(0.96, 0.98, 1.0), wm.y * 0.90);
        let shoreLine = 1.0 - smoothstep(0.0, 0.28, abs(shoreDist));
        col = mix(col, vec3f(1.0, 0.88, 0.35), shoreLine * 0.85);
        return col;
    } else if (DEBUG_MODE == 5) {
        let clearance = ground - (SM_TEST_TIDE + field.g);
        var col: vec3f;
        if (clearance < 0.0) {
            col = mix(vec3f(0.04, 0.16, 0.44), vec3f(0.14, 0.56, 0.78), saturate(1.0 + clearance / 1.1));
        } else if (clearance < 0.75) {
            col = mix(vec3f(0.68, 0.50, 0.24), vec3f(0.42, 0.66, 0.28), clearance / 0.75);
        } else {
            col = mix(vec3f(0.20, 0.86, 0.42), vec3f(0.96, 0.99, 0.86), saturate((clearance - 0.75) / 0.55));
        }
        col *= (0.45 + 0.55 * relief);
        let testLine = 1.0 - smoothstep(0.0, 0.045, abs(clearance));
        let leveeLine = 1.0 - smoothstep(0.0, 0.055, abs(ground - 1.15));
        col = mix(col, vec3f(1.0, 0.28, 0.15), testLine);
        col = mix(col, vec3f(1.0, 1.0, 1.0), leveeLine * 0.85);
        return col;
    } else if (DEBUG_MODE == 6) {
        if (!inGrid) { return vec3f(0.09, 0.10, 0.12) * relief; }
        var col = vec3f(0.32, 0.34, 0.33) * relief;
        if (status < -2.5) {
            col = vec3f(0.14, 0.16, 0.19) * relief;
        } else if (status < -1.5) {
            let cMask = i32(meta_ + 0.5);
            let onConflictEdge = ((cMask >> u32(dir)) & 1) == 1;
            col = mix(vec3f(0.92, 0.46, 0.08), smSocketColor(edgeKind), 0.32) * (0.55 + 0.45 * relief);
            if (onConflictEdge && edgeDist < 0.11) {
                col = mix(vec3f(1.0, 0.92, 0.25), vec3f(1.0, 0.18, 0.08), 0.5 + 0.5 * sin(frame.time * 6.0));
            }
        } else if (status < -0.5) {
            let fMask = i32(meta_ + 0.5);
            let onConflictEdge = ((fMask >> u32(dir)) & 1) == 1;
            let hatch = smoothstep(0.35, 0.65, sin((hx.x + hx.y) * 2.4) * sin((hx.x - hx.y) * 2.4));
            let pulse = 0.72 + 0.28 * sin(frame.time * 5.0);
            col = mix(vec3f(0.95, 0.06, 0.12), vec3f(1.0, 0.92, 0.88), hatch * 0.35) * pulse;
            if (onConflictEdge && edgeDist < 0.13) {
                col = vec3f(1.0, 1.0, 0.25);
            }
        } else if (status > 2.5) {
            col = vec3f(0.56, 0.48, 0.32) * relief;
        } else if (status > 0.5) {
            col = vec3f(0.20, 0.42, 0.48) * relief;
        }
        col = mix(col, vec3f(0.03), hexLine * 0.75);
        return col;
    } else {
        return vec3f(0.0);
    }
}

fn renderSaltMarsh(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let yaw = CAMERA_YAW * 0.85;
    let target_ = vec3f(0.5, 0.35, 3.0);
    let orbit = rot2(yaw) * vec2f(-16.0, -37.0);
    let ro = vec3f(orbit.x, 12.2, orbit.y);
    let rd = cameraRay(cameraMatrix(ro, target_, 0.0), uv, 1.65);
    let sun = smSunDir();
    let skyCol = smSky(rd, sun);

    let hit = smTrace(ro, rd);
    if (hit.x < 0.0) {
        if (DEBUG_MODE != 0) {
            return linearToSrgb(tonemapAgX(skyCol * 0.82));
        } else {
            return skyCol;
        }
    }

    let p = ro + rd * hit.x;
    let footprint = max(0.002, 2.0 * hit.x / (frame.resolution.y * 1.65));
    let hx = smWorldToHex(p.xz);
    let field = smSampleField(p.xz, hx.xy);
    let cellData = smSampleCell(hx.zw);
    let ground = smTerrainHeight(p.xz, field, hx.xy);
    let waterLvl = smWaterLevel(field);
    let depth = max(waterLvl - ground, 0.0);
    var n = smTerrainNormal(p.xz, max(0.24, footprint * 0.90));

    if (DEBUG_MODE != 0) {
        let dbg = smDebugOverlay(p, n, field, hx, cellData, ground, waterLvl, footprint);
        return mix(dbg, vec3f(0.14, 0.17, 0.21), 1.0 - exp(-hit.x * 0.0024));
    }

    // Rich coastal salt-marsh materials in linear space (world-space continuous across all hex tile boundaries)
    let seedShift = SEED * 0.73;
    let micro = 0.5 + 0.5 * fbm2d(p.xz * 1.35 + seedShift, 3);
    let patchN = 0.5 + 0.5 * fbm2d(p.xz * 0.14 - seedShift, 3);
    let glassN = 0.5 + 0.5 * fbm2d(p.xz * 0.085 + vec2f(4.2, -2.7), 3);
    let tussockN = ridgedFbm(p.xz * 1.35 + vec2f(seedShift, -seedShift * 0.5), 3);
    let detailFade = 1.0 - smoothstep(0.025, 0.22, footprint);
    let fineFade = 1.0 - smoothstep(0.012, 0.11, footprint);
    let leveeMask = max(field.a, 0.0);
    let slopeAmt = saturate(1.0 - n.y);

    // Multi-scale Spartina cordgrass & russet glasswort drifts with tussock micro-clumping & trough AO
    let oliveSward = vec3f(0.048, 0.102, 0.022);
    let goldenSward = vec3f(0.31, 0.215, 0.052);
    let cordgrass = mix(oliveSward, goldenSward, saturate(patchN * 0.85 + 0.35 * (micro - 0.5) + 0.18 * (tussockN - 0.5)));
    let glasswort = vec3f(0.23, 0.078, 0.034);
    var sward = mix(cordgrass, glasswort, smoothstep(0.52, 0.78, glassN) * 0.58);
    // Tussock root darkening in shaded hollows + footprint-filtered anisotropic grass blades
    let clumpAO = 0.74 + 0.26 * smoothstep(0.18, 0.82, tussockN);
    let bladeVal = valueNoise2d(vec2f(p.x + 0.42 * p.z, p.z) * vec2f(9.0, 2.6) + 2.4 * micro);
    sward *= clumpAO * (0.84 + 0.38 * bladeVal * detailFade);

    // Exposed intertidal mudflat & slumped bank scarp: capillary darkening + mineral silt banding
    let heightAboveWater = ground - waterLvl;
    let capillaryWet = exp(-max(heightAboveWater, 0.0) / 0.26);
    let dampZone = 1.0 - smoothstep(0.04, 0.72, heightAboveWater);
    let mudRipple = 0.5 + 0.5 * sin(field.b * 8.5 + 3.2 * fbm2d(p.xz * 0.95, 2));
    let drySilt = mix(vec3f(0.145, 0.118, 0.082), vec3f(0.225, 0.182, 0.122), micro);
    let wetSilt = mix(vec3f(0.032, 0.027, 0.021), vec3f(0.068, 0.056, 0.042), micro * 0.7 + 0.3 * mudRipple);
    var mud = mix(drySilt, wetSilt, saturate(0.45 * dampZone + 0.65 * capillaryWet));
    // Darker humic peat strata exposed on steep eroded scarp faces
    let scarpStrata = smoothstep(0.08, 0.34, slopeAmt) * smoothstep(0.20, 0.78, ground);
    mud = mix(mud, vec3f(0.042, 0.032, 0.022), scarpStrata * (0.45 + 0.35 * sin(ground * 22.0 + micro * 3.0)));

    // Tufted grass shoulder & dark wrack line along high-tide bank edge and levee toe
    let shoulderNoise = 0.22 * (tussockN - 0.5) + 0.14 * (micro - 0.5);
    let grassMask = smoothstep(0.56, 0.86, ground + shoulderNoise) * (1.0 - smoothstep(0.20, 0.48, slopeAmt));
    // Wrack drift (dried dark sea-reeds & kelp litter at mean high-water line ~0.78 m)
    let wrackBand = exp(-((ground - 0.78) * (ground - 0.78)) / 0.014) * smoothstep(0.45, 0.78, fbm2d(p.xz * 0.85 + 3.1, 2));
    let wrackCol = vec3f(0.052, 0.042, 0.025);

    // Sculpted dry levee: grass-tufted lower shoulders transitioning organically to compacted clay-loam & shell-hash crown
    let crownNoise = 0.24 * (micro - 0.5) + 0.14 * (tussockN - 0.5);
    let crownMask = smoothstep(0.46, 0.84, leveeMask + crownNoise);
    let shoulderTufts = smoothstep(0.24, 0.70, tussockN * 0.70 + 0.40 * patchN) * (1.0 - crownMask) * smoothstep(0.05, 0.40, leveeMask);
    let shellHash = smoothstep(0.78, 0.94, valueNoise2d(p.xz * 9.5 + vec2f(3.1 * micro, -2.4 * micro))) * fineFade;
    let crownTrack = smoothstep(0.32, 0.85, ridgedFbm(p.xz * 0.85 + seedShift, 2));
    let leveeClay = mix(vec3f(0.145, 0.112, 0.070), vec3f(0.275, 0.218, 0.132), micro * 0.60 + 0.40 * crownTrack);
    // Warm compacted earth with subtle pale shell-hash flecks & dry wind-bleached upland sedge
    var leveeCrown = mix(leveeClay, vec3f(0.42, 0.37, 0.26), shellHash * 0.36);
    leveeCrown = mix(leveeCrown, vec3f(0.24, 0.195, 0.085), smoothstep(0.52, 0.84, patchN) * 0.38);
    // Subtle moist toe darkening where levee base meets marsh plain
    let leveeToe = smoothstep(0.03, 0.18, leveeMask) * (1.0 - smoothstep(0.18, 0.44, leveeMask));
    var leveeCol = mix(sward * 0.94, leveeCrown, crownMask);
    leveeCol = mix(leveeCol, cordgrass * 1.06, shoulderTufts * 0.72);
    leveeCol *= 1.0 - 0.18 * leveeToe * dampZone;

    var albedo = mix(mud, sward, grassMask * (1.0 - 0.88 * crownMask));
    albedo = mix(albedo, leveeCol, smoothstep(0.08, 0.52, leveeMask));
    albedo = mix(albedo, wrackCol, wrackBand * 0.62 * (1.0 - crownMask));

    // Seamless world-space multi-scale micro-bump normal: wind-combed Spartina blades, compacted levee grain,
    // and smooth slumped wet-mud rills (carefully scaled so close-ups read organic, never pebbly/gravelly).
    let grassCoord = rot2(0.42) * p.xz * vec2f(1.45, 3.20) + seedShift;
    let earthCoord = p.xz * mix(2.2, 3.4, crownMask) - seedShift * 0.6;
    let gnGrass = gradientNoiseD2d(grassCoord);
    let gnEarth = gradientNoiseD2d(earthCoord);
    let gnFine = gradientNoiseD2d(p.xz * 6.8 + seedShift * 0.3);
    let grassBump = rot2(-0.42) * gnGrass.yz * 0.105 + gnFine.yz * (0.045 * fineFade);
    let earthBump = gnEarth.yz * 0.120 + gnFine.yz * (0.055 * fineFade);
    let microGrad = mix(earthBump, grassBump, grassMask * (1.0 - crownMask));
    // Gentle intertidal mud-ripple micro-ridges & drainage rills on exposed wet banks
    let gnRill = gradientNoiseD2d(p.xz * vec2f(1.6, 3.0) + vec2f(field.b * 1.2, -field.b * 0.7));
    let mudRillW = dampZone * (1.0 - grassMask) * (1.0 - leveeMask) * 0.095 * detailFade;
    n = normalize(n + vec3f(microGrad.x, 0.0, microGrad.y) * detailFade + vec3f(gnRill.y, 0.0, gnRill.z) * mudRillW);

    // Warm late-afternoon sun + cool coastal sky hemisphere + soft shadows
    let vis = smShadow(p + n * 0.06, sun);
    let sunCol = vec3f(3.15, 2.02, 1.08);
    let skyAmb = hemisphereLight(n, vec3f(0.20, 0.32, 0.50), vec3f(0.09, 0.075, 0.05));
    let ndl = max(dot(n, sun), 0.0);
    var col = albedo * (skyAmb + sunCol * ndl * vis);

    // Glossy capillary wet-mud sheen + silky Fresnel sky reflection on wet mudflats (velvety, zero noisy sparkles)
    let wetSpecMask = saturate(0.38 * dampZone + 0.85 * capillaryWet) * (1.0 - grassMask) * (1.0 - crownMask);
    let scarpTame = 1.0 - 0.74 * smoothstep(0.18, 0.48, slopeAmt);
    let mudRough = mix(0.40, 0.19, capillaryWet);
    col += specularGGX(n, -rd, sun, mudRough, vec3f(0.036)) * sunCol * vis * wetSpecMask * scarpTame * 1.05;
    let mudFres = fresnelDielectric(max(dot(n, -rd), 0.0), 1.0, 1.333) * capillaryWet * wetSpecMask * (0.45 + 0.55 * scarpTame);
    let mudRefl = smSky(normalize(vec3f(reflect(rd, n).x, max(reflect(rd, n).y, 0.025), reflect(rd, n).z)), sun);
    col = mix(col, col + mudRefl * 0.50, mudFres * 0.58);
    let swardBack = grassMask * (1.0 - crownMask) * pow(saturate(dot(rd, sun)), 3.0) * vis;
    col += albedo * vec3f(1.55, 1.25, 0.45) * swardBack * 0.55;

    // Reflective tidal water with non-periodic multi-scale capillary ripples (gradientNoiseD) + shallow Beer-Lambert silt glow
    if (depth > 0.0) {
        let organicWarp = 0.65 * (valueNoise2d(p.xz * 0.55 + vec2f(frame.time * 0.10, 0.0)) - 0.5);
        let shoreDist = max(field.b + organicWarp, 0.0);
        let shoreWM = shorelineWaveMask(shoreDist, depth, frame.time * FLOOD_WAVE, 1.55, footprint);
        let wfp = footprint / max(abs(rd.y), 0.15);
        let rippleFade = 1.0 - smoothstep(0.02, 0.25, wfp);
        let fineRippleFade = 1.0 - smoothstep(0.008, 0.10, wfp);
        let tFlow = frame.time * max(FLOOD_WAVE, 0.05);

        // 3 rotated, independently advected gradient-noise capillary layers -> crisp organic ripples, zero zebra striping!
        let q0 = rot2(0.32) * p.xz * vec2f(0.48, 0.96) + vec2f(tFlow * 0.28, -tFlow * 0.48);
        let q1 = rot2(-0.88) * p.xz * vec2f(1.12, 1.95) + vec2f(-tFlow * 0.58, tFlow * 0.42);
        let q2 = rot2(1.42) * p.xz * vec2f(2.55, 3.85) + vec2f(tFlow * 0.95, tFlow * 0.68);
        let rn0 = gradientNoiseD2d(q0);
        let rn1 = gradientNoiseD2d(q1);
        let rn2 = gradientNoiseD2d(q2);
        var capSlope = (rot2(-0.32) * rn0.yz * 0.044 + rot2(0.88) * rn1.yz * 0.032) * rippleFade
                      + (rot2(-1.42) * rn2.yz * 0.018) * fineRippleFade;
        capSlope *= (0.35 + 0.65 * FLOOD_WAVE);

        // Gentle non-periodic shoreline lapping wavelet strictly near wet bank margin
        let shoreGrad = vec2f(smSampleFieldRaw(p.xz + vec2f(0.65, 0.0)).b - smSampleFieldRaw(p.xz - vec2f(0.65, 0.0)).b,
                              smSampleFieldRaw(p.xz + vec2f(0.0, 0.65)).b - smSampleFieldRaw(p.xz - vec2f(0.0, 0.65)).b);
        let shoreDir = select(vec2f(0.0, 1.0), normalize(shoreGrad), length(shoreGrad) > 1e-4);
        let shoreAtten = exp(-shoreDist * 0.95) * (0.55 + 0.45 * rn0.x);
        let slope = capSlope + shoreDir * (shoreWM.x * 0.42 * shoreAtten);
        let wn = normalize(vec3f(-slope.x, 1.0, -slope.y));

        let v = -rd;
        let F = fresnelDielectric(max(dot(wn, v), 0.0), 1.0, 1.333);
        let reflDir = reflect(rd, wn);
        let reflCol = smSky(normalize(vec3f(reflDir.x, max(reflDir.y, 0.012), reflDir.z)), sun) * (0.76 + 0.24 * vis);

        // Beer-Lambert shallow silt translucency: warm rippled submerged mud glows cleanly through shallow margins
        // before attenuating into deep olive-teal estuarine water
        let optPath = depth / max(abs(rd.y), 0.28);
        let trans = beerTransmittance(SM_EXTINCTION, optPath);
        let subBed = mix(vec3f(0.11, 0.085, 0.052), vec3f(0.19, 0.15, 0.092), 0.5 + 0.5 * rn1.x) * (skyAmb + sunCol * 0.68 * vis);
        let waterCol = subBed * trans + SM_WATER_BODY * (skyAmb + sunCol * 0.36) * (1.0 - trans);
        let glint = specularGGX(wn, v, sun, mix(0.038, 0.14, smoothstep(0.02, 0.20, footprint)), vec3f(0.02037)) * sunCol * vis * 2.4;
        var surface = waterCol * (1.0 - F) + reflCol * F + glint;

        // Delicate patchy sea-foam wisps strictly hugging the shallow meniscus
        let foamPatch = smoothstep(0.38, 0.78, valueNoise2d(p.xz * 2.1 + vec2f(tFlow * 0.16, -tFlow * 0.09)));
        let shoreEdge = (1.0 - smoothstep(0.0, 0.42, shoreDist)) * shoreWM.y * foamPatch;
        surface = mix(surface, vec3f(0.80, 0.82, 0.78) * (skyAmb + sunCol * 0.38 * vis), shoreEdge * 0.32);
        // Smooth capillary meniscus transition at water contact (no hard dark seam)
        col = mix(col * 0.82, surface, smoothstep(0.0, 0.045, depth));
    }

    // In beauty mode, when viewing a failed seed, outline the exact failing cell & conflicting neighbors
    if (smInHexGrid(hx.zw) && cellData.b < -0.5 && cellData.b > -2.5) {
        let edgeDist = hexEdgeDistance(hx.xy / SM_HEX_SPACING);
        let rim = 1.0 - smoothstep(0.02, 0.085, edgeDist);
        let pulse = 0.65 + 0.35 * sin(frame.time * 5.0);
        let alertCol = select(vec3f(1.4, 0.55, 0.08), vec3f(1.8, 0.10, 0.12) * pulse, cellData.b > -1.5);
        col = mix(col, alertCol, rim * 0.90);
    }

    // Subtle warm coastal horizon haze
    let haze = 1.0 - exp(-hit.x * 0.0022);
    col = mix(col, smSky(normalize(vec3f(rd.x, 0.03, rd.z)), sun) * 0.90, haze);
    return col;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = renderSaltMarsh(fragCoord);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(tonemapAgX(col * 1.15));
    }
    fragColor = vec4f(col + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
