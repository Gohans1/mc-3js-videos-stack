// Null-ray orbits around a Schwarzschild black hole. Lengths in Schwarzschild radii.
// @render time=4.0
// @variant DEBUG_MODE=3
// @mode 3 Direct / secondary disk
// @knob INCLINATION 0.025 0.8 0.005 Disk elevation
// @knob EXPOSURE 0.2 3 0.05 Exposure
const DISK_PASS: i32 = 0; // 0 single pass, 1 bake camera transfer, 2 shade the retained transfer texture
const DEBUG_MODE: i32 = 0; // 3 direct disk (copper), higher-order disk (blue), capture (black)
const INCLINATION: f32 = 0.17;  // camera elevation above disk in radians
const CAMERA_RADIUS: f32 = 22.0;
const ANGLE_STEP: f32 = 0.048;
const EXPOSURE: f32 = 1.3;

fn diskLight(p: vec3f, shift: f32) -> vec3f {
    let r = length(p);
    let az = atan2(p.z, p.x);
    let phi = az - frame.time * 0.85 / pow(r / 3.0, 1.5);
    let orbit = vec2f(cos(phi), sin(phi));
    let turbulent = fbm2d(vec2f(r * 1.8, dot(orbit, vec2f(2.0, 1.3))) + 0.22 * orbit, 4);
    let filaments = 0.55 + 0.45 * sin(13.0 * r + 9.0 * turbulent + 3.0 * sin(phi + r));
    let heat = (0.45 + 0.9 * filaments) * (0.75 + 0.6 * turbulent);
    let radial = smoothstep(3.0, 3.55, r) * (1.0 - smoothstep(9.0, 13.0, r));
    let temperature = 6200.0 * pow(3.0 / r, 0.72) * shift * (0.85 + 0.2 * heat);
    return blackbody(max(1000.0, temperature)) * radial * heat * pow(shift, 4.0) * 5.0 / sqrt(r);
}

fn distantStars(dir: vec3f) -> vec3f {
    let uv = vec2f(atan2(dir.z, dir.x), asin(clamp(dir.y, -1.0, 1.0)));
    let q = uv * 115.0;
    let id = floor(q);
    let h = hash32(id);
    let star = exp(-65.0 * lengthSq2d(fract(q) - mix(vec2f(0.12), vec2f(0.88), h.xy))) * step(0.945, h.z);
    let dust = 0.5 + 0.5 * fbm3dWith(dir * 4.0, 4, 2.01, 0.5);
    return vec3f(0.004, 0.005, 0.011) + vec3f(0.065, 0.042, 0.065) * dust * dust
         + mix(vec3f(0.65, 0.77, 1.0), vec3f(1.0, 0.71, 0.40), h.x) * star;
}

fn diskTransfer(fragCoord: vec2f) -> vec4f {
    let uv = rot2(0.095) * ((2.0 * fragCoord - frame.resolution) / frame.resolution.y);
    let radial = vec3f(0.0, sin(INCLINATION), cos(INCLINATION));
    let ro = CAMERA_RADIUS * radial;
    let rd = cameraRay(cameraMatrix(ro, vec3f(0), 0.0), uv, 3.1);
    var side = rd - dot(rd, radial) * radial;
    let sine = length(side);
    side /= max(sine, 1e-8);
    let u0 = 1.0 / CAMERA_RADIUS;
    var orbit = vec2f(u0, -dot(rd, radial) * u0 * sqrt(1.0 - u0) / max(sine, 1e-8));
    // Intersections with the disk plane repeat every pi radians in the ray plane.
    var crossing = atan2(-radial.y, side.y);
    crossing = floorMod(crossing, PI);
    for (var i = 0; i < 220; i++) {
        let phi = f32(i) * ANGLE_STEP;
        let next = nullOrbitStep(orbit, ANGLE_STEP);
        if (phi + ANGLE_STEP >= crossing) {
            let atDisk = nullOrbitStep(orbit, clamp(crossing - phi, 0.0, ANGLE_STEP));
            if (atDisk.x > 1.0 / 13.0 && atDisk.x < 1.0 / 3.0) {
                let er = cos(crossing) * radial + sin(crossing) * side;
                let ep = -sin(crossing) * radial + cos(crossing) * side;
                let view = normalize(atDisk.y * er - atDisk.x * sqrt(1.0 - atDisk.x) * ep);
                let p = er / atDisk.x;
                let r = length(p);
                let speed = inverseSqrt(2.0 * (r - 1.0));
                let tangent = vec3f(-p.z, 0.0, p.x) / r;
                let shift = sqrt((1.0 - 1.0 / r) * (1.0 - speed * speed))
                            / (1.0 - speed * dot(tangent, view));
                return vec4f(p.xz,shift,select(3.0, 2.0, crossing < PI));
            }
            crossing += PI;
        }
        if (next.x >= 1.0 || sine < 1e-7) { break; }
        if (next.x <= 0.0) {
            let escape = phi + ANGLE_STEP * orbit.x / (orbit.x - next.x);
            return vec4f(cos(escape) * radial + sin(escape) * side, 1.0);
        }
        orbit = next;
    }
    return vec4f(0.0);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var transfer: vec4f;
    if (DISK_PASS == 2) {
        transfer = textureLoad(iChannel0, vec2i(fragCoord), 0);
    } else {
        transfer = diskTransfer(fragCoord);
    }
    if (DISK_PASS == 1) {
        fragColor = transfer;
        return fragColor;
    }
    var col = vec3f(0.0);
    if (transfer.w > 1.5) {
        col = diskLight(vec3f(transfer.x,0.0,transfer.y),transfer.z);
        if (DEBUG_MODE == 3) {
            col = select(vec3f(0.1,0.55,1.0), vec3f(0.8,0.28,0.08), transfer.w < 2.5);
        }
    } else if (transfer.w > 0.5) {
        col = distantStars(transfer.xyz);
    }
    fragColor = vec4f(linearToSrgb(tonemapAgX(EXPOSURE * col)) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
