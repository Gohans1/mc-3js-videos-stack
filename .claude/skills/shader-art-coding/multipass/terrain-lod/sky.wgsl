// Behind the ground: the planet's thin air seen from inside or outside, or the sky over the flat map.
struct Fill { @builtin(position) position: vec4f, @location(0) clip: vec2f }

@vertex
fn fillVertex(@builtin(vertex_index) i: u32) -> Fill {
    let clip = vec2f(f32(i & 1u), f32(i >> 1u)) * 4.0 - 1.0;
    return Fill(raster(vec4f(clip, 1.0, 1.0)), clip);
}

fn valueNoise3(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
        mix(mix(hash13(i), hash13(i + vec3f(1, 0, 0)), u.x),
            mix(hash13(i + vec3f(0, 1, 0)), hash13(i + vec3f(1, 1, 0)), u.x), u.y),
        mix(mix(hash13(i + vec3f(0, 0, 1)), hash13(i + vec3f(1, 0, 1)), u.x),
            mix(hash13(i + vec3f(0, 1, 1)), hash13(i + vec3f(1, 1, 1)), u.x), u.y),
        u.z
    );
}

fn fbm3(p_in: vec3f) -> f32 {
    var p = p_in;
    var sum = 0.0;
    var amp = 0.5;
    for (var i = 0; i < 4; i++) {
        sum += amp * valueNoise3(p);
        p = p * 2.03 + vec3f(13.7, -7.1, 5.3);
        amp *= 0.5;
    }
    return sum / 0.9375;
}

fn intersectSphere(ro: vec3f, rd: vec3f, r: f32) -> vec2f {
    let b = dot(ro, rd);
    let c = dot(ro, ro) - r * r;
    let disc = b * b - c;
    if (disc < 0.0) { return vec2f(-1.0); }
    let s = sqrt(max(disc, 0.0));
    return vec2f(-b - s, -b + s);
}

fn starField(rd: vec3f) -> vec3f {
    let grid = rd * 190.0;
    let cell = floor(grid);
    let f = fract(grid) - 0.5;
    let rnd = hash33(cell);
    let offset = (rnd - 0.5) * 0.65;
    let d = length(f - offset);
    let spark = (1.0 - smoothstep(0.01, 0.16, d)) * smoothstep(0.84, 0.995, rnd.x);
    let tint = mix(vec3f(0.75, 0.86, 1.0), vec3f(1.0, 0.88, 0.72), rnd.y);
    return tint * spark * (0.45 + 1.8 * rnd.z * rnd.z);
}

fn sphereAtmosphereSky(ro: vec3f, rd: vec3f, sunDir: vec3f) -> vec3f {
    let rGround = PLANET_RADIUS - 3.5;
    let rAtmo = PLANET_RADIUS + 54.0;
    let alt = max(length(ro) - PLANET_RADIUS, 0.0);

    let atmoHit = intersectSphere(ro, rd, rAtmo);
    let starVis = smoothstep(38.0, 95.0, alt);
    var spaceCol = vec3f(0.014, 0.018, 0.026) + starField(rd) * starVis;

    let mu = dot(rd, sunDir);
    let sunDisc = smoothstep(0.99935, 0.99982, mu);
    spaceCol += vec3f(18.0, 14.5, 10.5) * sunDisc;
    spaceCol += vec3f(0.32, 0.22, 0.14) * pow(max(mu, 0.0), 14.0) * 0.35;

    if (atmoHit.y <= 0.0) {
        return spaceCol;
    }

    let groundHit = intersectSphere(ro, rd, rGround);
    let tStart = max(atmoHit.x, 0.0);
    let tEnd = select(atmoHit.y, min(atmoHit.y, groundHit.x), groundHit.x > 0.0);
    if (tEnd <= tStart) {
        return spaceCol;
    }

    const STEPS: i32 = 14;
    let dt = (tEnd - tStart) / f32(STEPS);
    let H = 11.5;
    let betaR = vec3f(0.014, 0.038, 0.096);
    let betaM = 0.011;

    let phaseR = 0.75 * (1.0 + mu * mu);
    let g = 0.76;
    let g2 = g * g;
    let phaseM = 1.5 * ((1.0 - g2) / (2.0 + g2)) * ((1.0 + mu * mu) / pow(max(1.0 + g2 - 2.0 * g * mu, 0.01), 1.5));

    var scatter = vec3f(0.0);
    var trans = vec3f(1.0);
    for (var i = 0; i < STEPS; i++) {
        let t = tStart + (f32(i) + 0.5) * dt;
        let p = ro + rd * t;
        let h = max(length(p) - rGround, 0.0);
        let dens = exp(-h / H);

        // Sun transmittance along limb
        let sunDot = dot(normalize(p), sunDir);
        let shadow = smoothstep(-0.22, 0.12, sunDot);
        let opticalSun = exp(-max(0.0, 0.55 - sunDot) * 2.1 * exp(-h / (H * 1.4)));
        let sunT = shadow * mix(vec3f(1.0, 0.52, 0.24), vec3f(1.0, 0.96, 0.90), opticalSun);

        let stepExt = (betaR + vec3f(betaM * 1.15)) * dens * dt;
        let stepTrans = exp(-stepExt);
        let stepScatter = sunT * dens * (betaR * phaseR + vec3f(betaM) * phaseM) * 2.6;
        let integ = (stepScatter / max(betaR + vec3f(betaM * 1.15), vec3f(1e-5))) * (1.0 - stepTrans);
        scatter += trans * integ * (1.0 / max(dens, 1e-4)) * dens;
        trans *= stepTrans;
    }

    // Fade stars behind bright daylight atmosphere
    let skyBright = saturate(dot(scatter, vec3f(0.25, 0.55, 0.2)));
    let bg = mix(spaceCol, vec3f(0.0), smoothstep(0.015, 0.35, skyBright) * (1.0 - smoothstep(25.0, 180.0, alt)));
    // Re-add sun disk through atmospheric transmittance
    let sunGlow = vec3f(18.0, 14.5, 10.5) * sunDisc * trans;
    return bg * trans + scatter + sunGlow * (1.0 - smoothstep(0.0, 0.5, skyBright) * 0.25);
}

fn flatSky(rd: vec3f, sunDir: vec3f) -> vec3f {
    let y = max(rd.y, 0.0);
    let mu = max(dot(rd, sunDir), 0.0);
    let zenith = vec3f(0.055, 0.165, 0.42);
    let horizon = vec3f(0.56, 0.68, 0.82);
    var col = mix(horizon, zenith, pow(saturate(y), 0.48));
    col = mix(col, vec3f(0.44, 0.56, 0.72), 1.0 - smoothstep(-0.12, 0.01, rd.y));

    // High wispy alpine cirrus
    let q = rd.xz / (y + 0.08);
    let cloud = fbm3(vec3f(q * 0.95, 2.4));
    let vapor = smoothstep(0.46, 0.68, cloud) * smoothstep(0.015, 0.18, y);
    let cloudCol = mix(vec3f(0.50, 0.60, 0.74), vec3f(1.15, 1.06, 0.95), smoothstep(0.44, 0.70, cloud));
    col = mix(col, cloudCol, vapor * 0.72);

    col += vec3f(0.48, 0.31, 0.16) * pow(mu, 7.0) * (1.0 - 0.45 * y);
    col += vec3f(0.60, 0.40, 0.20) * pow(mu, 32.0);
    col += vec3f(6.5, 5.2, 3.8) * smoothstep(0.99935, 0.99985, mu);
    return col;
}

@fragment
fn skyFragment(in: Fill) -> @location(0) vec4f {
    let rd = normalize(view.rays * vec3f(in.clip, 1.0));
    let sunDir = view.sunDir;

    if (view.debugMode == 1) {
        // Neutral grayscale sky background (strict R == G == B)
        let g = select(0.34 + 0.14 * saturate(rd.y), 0.16, view.ball == 1u);
        return vec4f(vec3f(g), 1.0);
    }
    if (view.debugMode == 2) {
        // Neutral dark slate behind normal debug mesh
        return vec4f(0.06, 0.07, 0.09, 1.0);
    }
    if (view.debugMode == 3 || view.debugMode == 4) {
        return vec4f(0.04, 0.055, 0.075, 1.0);
    }

    var col: vec3f;
    if (view.ball == 1u) { col = sphereAtmosphereSky(view.camPos, rd, sunDir); } else { col = flatSky(rd, sunDir); }

    col = linearToSrgb(tonemapACES(col * view.exposure));
    return vec4f(col, 1.0);
}
