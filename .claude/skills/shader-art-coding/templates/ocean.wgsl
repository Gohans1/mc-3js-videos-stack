// Open ocean at golden hour under a physically based sky.
// Shows: a sum of dispersive exp-sine waves with analytic slope and curvature (normals and foam with no extra samples),
// a heightfield tracer clipped to the wave slab, distance filtering that hands the slope of vanished waves to GGX
// roughness (the glitter path widens with distance), simplex flow-noise ripples, Fresnel sky reflection, a sun glint,
// light glowing through thin crests, curvature foam broken up by billow noise, aerial perspective, AgX.
// Units are meters; the atmosphere functions take kilometers.
// @render time=12.5

const DEBUG_MODE: i32 = 0;   // 0 final | 1 height | 2 normals | 3 foam mask | 4 trace steps | 5 fresnel | 6 light terms

// ---- art controls ----
const SUN_DIR = normalize(vec3f(0.2, 0.14, -1.0));    // low sun ahead of the camera, a little to the right
const SUN_INTENSITY: f32 = 20.0;
const WIND_ANGLE: f32 = 1.9;          // direction the waves travel, radians from +X toward +Z (camera looks down -Z)
const SWELL_LENGTH: f32 = 34.0;       // longest wavelength, meters
const SWELL_HEIGHT: f32 = 0.8;        // amplitude of the longest wave, meters
const CHOP: f32 = 0.7;                // amplitude ratio between successive waves: higher = choppier
const CREST_SHARPNESS: f32 = 2.4;     // 1 rolling swell .. 3 peaky crests
const RIPPLE: f32 = 0.008;            // capillary ripple amplitude, meters
const FOAM_AMOUNT: f32 = 1.0;
const WATER_DEEP = vec3f(0.004, 0.02, 0.04);      // linear albedo of the deep body
const WATER_GLOW = vec3f(0.05, 0.26, 0.25);       // color of sunlight scattered through thin crests
const HAZE: f32 = 6.0;                // aerial perspective strength (multiplies sea-level air extinction)
const CAMERA_HEIGHT: f32 = 3.0;       // meters above mean sea level
const EXPOSURE: f32 = 0.9;
const FOCAL: f32 = 2.0;

const GRAVITY: f32 = 9.81;
const WAVELENGTH_RATIO: f32 = 0.8;    // wavelength ratio between successive waves
const TRACE_WAVES: i32 = 12;          // waves in the traced surface
const SHADE_WAVES: i32 = 28;          // waves in the shading normal (adds fine chop)
const FOAM_WAVES: i32 = 6;            // waves whose crests make foam
const TRACE_FAR: f32 = 400.0;         // beyond this, intersect the mean plane and rely on filtering

// Wave i of the sum: unit direction, wavenumber, amplitude and phase. Wavelengths fall geometrically from the swell;
// long waves run with the wind, short chop spreads wider around it.
fn wave(i: i32, dir: ptr<function, vec2f>, k: ptr<function, f32>, amp: ptr<function, f32>, phase: ptr<function, f32>) {
    let fi = f32(i);
    let h = hash32(vec2f(fi, 17.0));
    let a = WIND_ANGLE + mix(0.35, 1.3, min(fi / 12.0, 1.0)) * (2.0 * h.x - 1.0);
    *dir = vec2f(cos(a), sin(a));
    *k = TAU / (SWELL_LENGTH * pow(WAVELENGTH_RATIO, fi) * mix(0.85, 1.15, h.y));
    *amp = SWELL_HEIGHT * pow(CHOP, fi);
    *phase = TAU * h.z;
}

// Deep-water dispersion: a wave of wavenumber k moves at angular frequency sqrt(g k), so long swell outruns chop.
fn wavePhase(dir: vec2f, k: f32, phase: f32, xz: vec2f) -> f32 {
    return k * dot(dir, xz) - sqrt(GRAVITY * k) * frame.time + phase;
}

// How much of a wave survives filtering: 1 while its wavelength spans 6+ pixel footprints, 0 below 2.
// A pixel covers an ellipse on the water: fp.zw = its size across and along the view, fp.xy = the unit view
// direction projected on the water. At grazing angles it is far longer along the view, which is where waves alias.
fn waveKeep(dir: vec2f, k: f32, fp: vec4f) -> f32 {
    let footprint = length(vec2f(dot(dir, vec2f(-fp.y, fp.x)) * fp.z, dot(dir, fp.xy) * fp.w));
    return smoothstep(2.0, 6.0, TAU / (k * footprint));
}

// Exp-sine profile: sharp crests, broad troughs. exp(s (sin - 1)) - 0.3 keeps the mean level near 0.
// Waves too small for the footprint are faded out, so distant geometry does not alias into streaks.
fn oceanHeight(xz: vec2f, count: i32, fp: vec4f) -> f32 {
    var h = 0.0;
    for (var i = 0; i < SHADE_WAVES; i++) {
        if (i >= count) { break; }
        var dir: vec2f; var k: f32;
        var amp: f32;
        var phase: f32;
        wave(i, &dir, &k, &amp, &phase);
        h += waveKeep(dir, k, fp) * amp * (exp(CREST_SHARPNESS * (sin(wavePhase(dir, k, phase, xz)) - 1.0)) - 0.3);
    }
    return h;
}

// Steepest slope one wave of amplitude a and wavenumber k can reach: a k max|s cos(t) e^(s (sin(t) - 1))|.
fn profileMaxSlope() -> f32 {
    let s = CREST_SHARPNESS;
    let sn = (sqrt(1.0 + 4.0 * s * s) - 1.0) / (2.0 * s);
    return s * sqrt(1.0 - sn * sn) * exp(s * (sn - 1.0));
}

// Bounds of the traced surface: vec3f(lowest height, highest height, steepest slope).
fn oceanBounds() -> vec3f {
    var ampSum = 0.0;
    var slopeSum = 0.0;
    for (var i = 0; i < TRACE_WAVES; i++) {
        var dir: vec2f; var k: f32;
        var amp: f32;
        var phase: f32;
        wave(i, &dir, &k, &amp, &phase);
        ampSum += amp;
        slopeSum += amp * k;
    }
    return vec3f(-0.3 * ampSum, 0.7 * ampSum, slopeSum * profileMaxSlope());
}

// Ray vs the traced wave surface. The surface lies inside the slab bounds.x <= y <= bounds.y, so clip the ray to it,
// then step by the height gap over the fastest rate the gap can close (the ray's descent plus the steepest slope times
// its horizontal speed). The slope bound is relaxed by 0.6 for speed; a secant step refines the crossing.
// Returns vec2f(t, steps); t < 0 when the ray reaches TRACE_FAR first.
fn traceOcean(ro: vec3f, rd: vec3f, bounds: vec3f, pixelSpread: vec4f) -> vec2f {
    if (rd.y >= 0.0) { return vec2f(-1.0, 0.0); }
    var t = max((ro.y - bounds.y) / -rd.y, 0.0);
    let tEnd = min((ro.y - bounds.x) / -rd.y, TRACE_FAR);
    let closing = -rd.y + 0.6 * bounds.z * length(rd.xz);
    var tPrev = t;
    var gapPrev = 1e10;
    for (var i = 0; i < 200; i++) {
        let p = ro + rd * t;
        let gap = p.y - oceanHeight(p.xz, TRACE_WAVES, pixelSpread * vec4f(1.0, 1.0, t, t));
        if (gap < 0.0) { return vec2f(mix(tPrev, t, gapPrev / (gapPrev - gap)), f32(i)); }
        if (t >= tEnd) { break; }
        tPrev = t;
        gapPrev = gap;
        t = min(t + max(gap / closing, 0.004 * t), tEnd);
    }
    return vec2f(-1.0, 200.0);
}

// Shading detail at xz: height, slope and Laplacian of all SHADE_WAVES, each wave faded out as its wavelength nears
// the pixel footprint. Returns vec4f(height, dh/dx, dh/dz, laplacian). lostSlope2 collects the slope variance of the
// faded waves (it becomes roughness); crest is the convexity of the big waves, 1 where all their crests meet (foam).
fn oceanDetail(xz: vec2f, fp: vec4f, lostSlope2: ptr<function, f32>, crest: ptr<function, f32>) -> vec4f {
    const slopeRms: f32 = 0.3 + 0.06 * CREST_SHARPNESS;   // RMS of the profile's slope per unit a k
    var s = vec4f(0.0);
    *lostSlope2 = 0.0;
    *crest = 0.0;
    var crestMax = 0.0;
    for (var i = 0; i < SHADE_WAVES; i++) {
        var dir: vec2f; var k: f32;
        var amp: f32;
        var phase: f32;
        wave(i, &dir, &k, &amp, &phase);
        let keep = waveKeep(dir, k, fp);
        let theta = wavePhase(dir, k, phase, xz);
        let sn = sin(theta);
        let cs = cos(theta);
        let e = exp(CREST_SHARPNESS * (sn - 1.0));
        let d1 = CREST_SHARPNESS * cs * e;                                      // dW/dtheta
        let d2 = CREST_SHARPNESS * (CREST_SHARPNESS * cs * cs - sn) * e;        // d2W/dtheta2
        s += keep * amp * vec4f(e - 0.3, k * d1 * dir, k * k * d2);
        *lostSlope2 += (1.0 - keep) * (amp * k * slopeRms) * (amp * k * slopeRms);
        if (i < FOAM_WAVES) {
            *crest -= keep * amp * k * k * d2;
            crestMax += amp * k * k * CREST_SHARPNESS;   // a crest's curvature: -W'' = s at the top
        }
    }
    *crest /= crestMax;
    return s;
}

// Transmittance from a point at heightKm toward dir, through the atmosphere (colors the sunlight).
fn sunTransmittance(heightKm: f32, dir: vec3f) -> vec3f {
    let ro = vec3f(0.0, ATMOSPHERE_GROUND_KM + heightKm, 0.0);
    if (iSphere(ro, dir, vec3f(0.0), ATMOSPHERE_GROUND_KM).x > 0.0) { return vec3f(0.0); }
    let tl = iSphere(ro, dir, vec3f(0.0), ATMOSPHERE_TOP_KM).y;
    var depth = vec3f(0.0);
    for (var i = 0; i < 12; i++) {
        let q = ro + dir * ((f32(i) + 0.5) * tl / 12.0);
        depth += atmosphereExtinction(atmosphereDensity(length(q) - ATMOSPHERE_GROUND_KM)) * tl / 12.0;
    }
    return exp(-depth);
}

fn render(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let pixelAngle = 2.0 / (frame.resolution.y * FOCAL);
    let viewKm = CAMERA_HEIGHT * 0.001;

    if (DEBUG_MODE == 1) {
        return vec3f(0.5 + 0.5 * oceanHeight(uv * 30.0, SHADE_WAVES, vec4f(1.0, 0.0, 1e-4, 1e-4)) / SWELL_HEIGHT);
    }

    let ro = vec3f(0.0, CAMERA_HEIGHT, 0.0);
    let cam = cameraMatrix(ro, ro + vec3f(0.0, -0.06, -1.0), 0.0);
    let rd = cameraRay(cam, uv, FOCAL);

    let sunColor = SUN_INTENSITY * 0.12 * sunTransmittance(viewKm, SUN_DIR);
    if (rd.y >= 0.0) {
        let sky = atmosphereSky(rd, SUN_DIR, viewKm, SUN_INTENSITY);
        return sky + sunColor * 40.0 * sunDisk(rd, SUN_DIR, 0.012, pixelAngle);
    }

    // pixel footprint on the water per meter of distance: pixelAngle across the view, stretched by 1/sin(grazing
    // angle) along it
    let pixelSpread = vec4f(normalize(rd.xz), pixelAngle, pixelAngle / max(-rd.y, 0.01));
    let bounds = oceanBounds();
    let hit = traceOcean(ro, rd, bounds, pixelSpread);
    if (DEBUG_MODE == 4) {
        return debugHeat(hit.y / 200.0);
    }
    // past TRACE_FAR the waves are below pixel size anyway: use the mean plane and let filtering do the rest
    let t = select(ro.y / -rd.y, hit.x, hit.x > 0.0);
    let p = ro + rd * t;

    let fp = pixelSpread * vec4f(1.0, 1.0, t, t);
    var lostSlope2: f32;
    var crest: f32;
    let wv = oceanDetail(p.xz, fp, &lostSlope2, &crest);
    var slope = wv.yz;

    // capillary ripples: two octaves of simplex flow noise whose gradients spin, so they churn instead of sliding
    let footprint = sqrt(fp.z * fp.w);   // ripples are isotropic: use the ellipse's mean size
    let keepRipple = smoothstep(2.0, 6.0, 0.8 / footprint);
    let keepFine = smoothstep(2.0, 6.0, 0.3 / footprint);
    if (keepRipple > 0.0) {
        let r1 = simplexNoiseDRotated(p.xz * 1.3 + vec2f(0.3, 0.9) * frame.time, 1.3 * frame.time);
        slope += RIPPLE * keepRipple * 1.3 * r1.yz;
        if (keepFine > 0.0) {
            let r2 = simplexNoiseDRotated(p.xz * 3.7 - vec2f(0.6, 0.2) * frame.time, -2.1 * frame.time);
            slope += RIPPLE * keepRipple * 0.5 * 3.7 * keepFine * r2.yz;
        }
    }
    lostSlope2 += RIPPLE * RIPPLE * 4.0 * (1.0 - keepRipple);
    let n = normalize(vec3f(-slope.x, 1.0, -slope.y));

    // foam: the convexity of the big waves' crests sets how much of a billow-noise lace is covered, so patches
    // grow from crisp filaments on mild crests to solid caps on the sharpest ones
    let coverage = 0.7 * smoothstep(0.08, 0.3, crest);
    var foam = 0.0;
    var lace = 0.0;
    if (coverage > 0.0) {
        lace = billowFbm2d(p.xz * vec2f(1.2, 2.4) + vec2f(0.0, 0.5 * frame.time), 6);
        foam = FOAM_AMOUNT * coverage * smoothstep(1.0 - coverage, 1.15 - coverage, lace);
        var bubbleTone = 0.75;
        if (foam > 0.0 && keepFine > 0.0) {
            let border = voronoiBorder(p.xz * vec2f(2.5, 4.0), 1.0).x;
            let bubbles = 1.0 - smoothstep(0.0, 0.22, border);
            bubbleTone = mix(bubbleTone, mix(0.4, 1.0, bubbles), keepFine);
        }
        foam *= bubbleTone;
    }

    let v = -rd;
    let NoV = max(dot(n, v), 1e-3);
    let F = fresnelSchlick(NoV, vec3f(0.02));
    var refl = reflect(rd, n);
    refl.y = abs(refl.y);   // a reflection into the water would hit the next wave: fold it back to the sky
    let skyRefl = atmosphereSky(refl, SUN_DIR, viewKm, SUN_INTENSITY);
    let skyAmbient = atmosphereSky(vec3f(0.0, 1.0, 0.0), SUN_DIR, viewKm, SUN_INTENSITY);

    // sun glint: GGX whose roughness absorbs the slope variance of the waves filtered away at this distance
    let alpha = sqrt(0.02 * 0.02 + 2.0 * lostSlope2);
    let glint = specularGGX(n, v, SUN_DIR, sqrt(alpha), vec3f(0.02)) * sunColor;
    let reflection = F * skyRefl;

    // body: refracted light scattered back out, plus sunlight glowing through thin crests seen against the sun
    let backlit = pow(saturate(dot(rd, SUN_DIR)), 4.0);
    let thin = smoothstep(0.45, 0.9, (wv.x - bounds.x) / (bounds.y - bounds.x));   // crest tops only
    let body = (1.0 - F) * (WATER_DEEP * (skyAmbient + sunColor * max(dot(n, SUN_DIR), 0.0))
                             + WATER_GLOW * sunColor * backlit * thin);

    // foam is a thin white scatterer: diffuse sun and sky light, plus sunlight shining through it from behind
    let foamColor = vec3f(0.9) * (sunColor * (max(dot(n, SUN_DIR), 0.0) + 0.5 * backlit) + 3.0 * skyAmbient);

    if (DEBUG_MODE == 2) {
        return debugNormal(n);
    } else if (DEBUG_MODE == 3) {
        return vec3f(foam, saturate(crest), lace);
    } else if (DEBUG_MODE == 5) {
        return sqrt(F);
    } else if (DEBUG_MODE == 6) {
        return vec3f(luminance(reflection), luminance(glint) * 0.1, luminance(body) * 10.0);
    }

    let col = mix(reflection + glint + body, foamColor, foam);
    // aerial perspective, with the haze color taken from the sky just above the horizon so the two meet without a seam
    let fogColor = atmosphereSky(normalize(vec3f(rd.x, 0.0, rd.z)), SUN_DIR, viewKm, SUN_INTENSITY);
    let airT = exp(-t * 0.001 * HAZE * atmosphereExtinction(atmosphereDensity(0.0)));
    return col * airT + fogColor * (1.0 - airT);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = render(fragCoord);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(tonemapAgXPunchy(col * EXPOSURE)) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
