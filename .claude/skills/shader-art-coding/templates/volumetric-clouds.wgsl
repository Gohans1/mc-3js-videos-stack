// Cumulus at golden hour. Trace a finite slab with footprint-filtered density,
// a short march toward the sun and Beer-Powder lighting above layered ridges.
// @render time=4.0
// @variant QUALITY=1
// @variant QUALITY=3
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
// @variant DEBUG_MODE=6
// @knob COVERAGE 0 1 0.01 Cloud cover
// @knob DENSITY 0 32 0.5 Extinction
// @knob WIND 0 0.2 0.005 Wind speed
// @knob EXPOSURE 0.25 2.5 0.05 Exposure
const QUALITY: i32 = 2;      // 1 interactive | 2 balanced | 3 still
const DEBUG_MODE: i32 = 0;   // 0 final | 4 march cost | 5 opacity / density | 6 direct / ambient

// ---- art controls ----
const SUN_DIR = normalize(vec3f(0.63, 0.23, -0.80));
const SUN_COLOR = vec3f(1.6, 0.80, 0.33);
const CLOUD_BOTTOM: f32 = 1.5;
const CLOUD_TOP: f32 = 3.2;
const COVERAGE: f32 = 0.48;       // 0 = clear, 1 = overcast
const DENSITY: f32 = 18.0;
const WIND: f32 = 0.06;
const EXPOSURE: f32 = 1.0;

const STEPS: i32 = select(select(52, 96, QUALITY == 3), 30, QUALITY == 1);
const LIGHT_STEPS: i32 = select(select(3, 6, QUALITY == 3), 2, QUALITY == 1);
const OCTAVES: i32 = select(select(5, 6, QUALITY == 3), 4, QUALITY == 1);

fn cloudDensity(p: vec3f, octaves: i32, footprint: f32) -> f32 {
    let h = (p.y - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM);
    let profile = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.38, 1.0, h));
    if (profile <= 1.0 - COVERAGE) { return 0.0; }
    let q = p * 0.74 + vec3f(frame.time * WIND, 0.0, 0.0);
    let n = saturate(0.5 + 0.9 * fbmVolumeLod(q, octaves, footprint * 0.74));
    return saturate((n * profile - (1.0 - COVERAGE)) / max(COVERAGE, 1e-4)) * DENSITY;
}

fn horizon(rd: vec3f, pixelAngle: f32) -> vec3f {
    let mu = max(dot(rd, SUN_DIR), 0.0);
    var sky = mix(vec3f(1.2, 0.44, 0.15), vec3f(0.028, 0.11, 0.3), smoothstep(0.0, 0.68, rd.y));
    sky += SUN_COLOR * (0.14 * pow(mu, 8.0) + 0.6 * pow(mu, 96.0) + 2.5 * pow(mu, 750.0));
    sky += SUN_COLOR * 12.0 * sunDisk(rd, SUN_DIR, 0.027, pixelAngle);
    if (rd.y < 0.13) {
        let az = atan2(rd.x, -rd.z);
        for (var i = 0; i < 3; i++) {
            let layer = f32(i);
            let ridge = 0.005 - 0.055 * layer + 0.11 * fbmLod(vec2f(az * 5.0, 2.5 + 7.0 * layer), 7, 5.0 * pixelAngle);
            var haze = mix(vec3f(0.41, 0.21, 0.20), vec3f(0.015, 0.023, 0.052), 0.49 * layer);
            haze *= 0.65 + 0.35 * smoothstep(-0.24, ridge, rd.y);
            haze += SUN_COLOR * pow(mu, 12.0) * (0.18 - 0.08 * layer);
            sky = mix(sky, haze, 1.0 - smoothstep(ridge - pixelAngle, ridge + pixelAngle, rd.y));
        }
    }
    return sky;
}

fn render(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let ro = vec3f(0.0, 0.3, 0.0);
    let cam = cameraMatrix(ro, ro + vec3f(0.35, 0.32, -1.0), 0.0);
    let rd = cameraRay(cam, uv, 1.6);
    let pixelAngle = 2.0 / (frame.resolution.y * 1.6);
    var sky: vec3f;
    if (DEBUG_MODE == 0) {
        sky = horizon(rd, pixelAngle);
    } else {
        sky = vec3f(0.0);
    }
    if (rd.y <= 0.0 || COVERAGE <= 0.0 || DENSITY <= 0.0) { return sky; }
    let t0 = (CLOUD_BOTTOM - ro.y) / rd.y;
    let t1 = min((CLOUD_TOP - ro.y) / rd.y, 30.0);
    if (t1 <= t0 || t0 >= 27.0) { return sky; }
    let dt = (t1 - t0) / f32(STEPS);
    // Keep the sub-step offset fixed in screen space. There is no history pass to resolve animated noise.
    var t = t0 + dt * mix(0.44, 0.56, hash12(floor(fragCoord)));
    let mu = dot(rd, SUN_DIR);
    // Balance detail against aliasing along long, grazing rays. Shade the same
    // spectrum in both marches, with a coarser footprint for the light.
    let viewWidth = dt * mix(0.44, 0.75, rd.y);
    let phase = 4.0 * PI * phaseDualHG(mu, 0.67, -0.25, 0.65);
    var radiance = vec3f(0.0);
    var transmittance = vec3f(1.0);
    var lightAcc = 0.0;
    var ambientAcc = 0.0;
    var steps = 0;
    const lightDt: f32 = 1.55 / f32(LIGHT_STEPS);
    for (var i = 0; i < STEPS; i++) {
        let p = ro + rd * t;
        // Above the descending profile, even noise at its maximum cannot reach the threshold.
        let h = (p.y - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM);
        if (smoothstep(0.38, 1.0, h) >= COVERAGE) { break; }
        let sigma = cloudDensity(p, OCTAVES, max(viewWidth, t * pixelAngle));
        if (sigma > 0.001) {
            var depth = 0.0;
            for (var j = 0; j < LIGHT_STEPS; j++) {
                let q = p + SUN_DIR * ((f32(j) + 0.5) * lightDt);
                depth += cloudDensity(q, 3, lightDt * 0.45) * lightDt;
            }
            let sunlight = SUN_COLOR * phase * mix(exp(-depth), beerPowder(depth), 0.5 - 0.5 * mu);
            let ambient = vec3f(0.14, 0.17, 0.31) * (0.52 + 0.48 * h);
            let before = transmittance.x;
            volumeStep(&radiance, &transmittance, vec3f(sigma), sigma * (sunlight + ambient), dt);
            lightAcc += luminance(sunlight) * (before - transmittance.x);
            ambientAcc += luminance(ambient) * (before - transmittance.x);
        }
        steps++;
        if (transmittance.x < 0.01) { break; }
        t += dt;
    }

    if (DEBUG_MODE == 4) {
        return debugHeat(f32(steps) / f32(STEPS));
    } else if (DEBUG_MODE == 5) {
        let middle = cloudDensity(ro + rd * (t0 + 0.5 * (t1 - t0)), OCTAVES, max(viewWidth, 0.5 * (t0 + t1) * pixelAngle));
        return vec3f(1.0 - transmittance.x, middle / max(DENSITY, 1e-4), 0.0);
    } else if (DEBUG_MODE == 6) {
        return vec3f(lightAcc, 4.0 * ambientAcc, 0.0);
    } else {
        let fade = exp(-0.045 * t0) * (1.0 - smoothstep(12.0, 27.0, t0));
        return mix(sky, sky * transmittance + radiance, fade);
    }
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = render(fragCoord);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(tonemapAgX(col * EXPOSURE)) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
