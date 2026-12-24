// Studio still life: a smooth-blended sculpture on a plinth, with a gold ring.
// Shows: SDF modeling (smooth union whose blend weight also blends color), PBR key light with soft shadows,
// sky fill + bounce with AO, sky reflections, ray-footprint filtering, fog, AgX, supersampling, DEBUG_MODE.
// Paste-ready version: python3 scripts/glsl_tools.py bundle templates/raymarch-sdf.glsl -o scene.glsl
// @render time=1.2

const DEBUG_MODE: i32 = 0;   // 0 final | 1 distance slice | 2 normals | 3 material ids | 4 steps | 5 shadow/AO/blend | 6 light terms
const AA: i32 = 1;           // samples per pixel (4-8 for stills)

// ---- art controls ----
const SUN_DIR = normalize(vec3f(0.7, 0.6, -0.4));
const SUN_COLOR = vec3f(3.2, 2.8, 2.3);
const SKY_FILL = vec3f(0.35, 0.45, 0.6);
const GROUND_FILL = vec3f(0.18, 0.15, 0.12);
const BLEND: f32 = 0.25;        // smooth-union width: larger = softer, fleshier join
const EXPOSURE: f32 = 1.0;
const FOCAL: f32 = 2.2;         // larger = more telephoto

// Material ids: integer part = material, fractional part = blend weight between the two glazes.
const MAT_FLOOR: f32 = 1.0;
const MAT_PLINTH: f32 = 2.0;
const MAT_GLAZE: f32 = 3.0;
const MAT_GOLD: f32 = 4.0;

fn map(p: vec3f) -> vec2f {
    var res = vec2f(p.y, MAT_FLOOR);

    let plinth = sdRoundBox(p - vec3f(0.0, 0.3, 0.0), vec3f(0.9, 0.3, 0.9), 0.04);
    if (plinth < res.x) { res = vec2f(plinth, MAT_PLINTH); }

    // Sculpture: a rounded block and a ball melted together. sminBlend's weight drives the glaze color.
    var q = p - vec3f(0.0, 1.0, 0.0);
    let lanes1 = rot2(0.6) * q.xz;
    q = vec3f(lanes1.x, q.y, lanes1.y);
    let block = sdRoundBox(q, vec3f(0.32, 0.38, 0.32), 0.08);
    let ball = sdSphere(q - vec3f(0.16, 0.44, 0.05), 0.3);
    var blob = sminBlend(block, ball, BLEND);
    blob.x = smoothSubtract(blob.x, sdTorus(q - vec3f(0.0, -0.08, 0.0), vec2f(0.4, 0.05)), 0.04);
    if (blob.x < res.x) { res = vec2f(blob.x, MAT_GLAZE + 0.99 * blob.y); }

    // Gold ring standing on the plinth.
    var r = p - vec3f(-0.45, 0.8, -0.5);
    r = vec3f(r.x, rot2(1.25) * r.yz);
    let ring = sdTorus(r, vec2f(0.17, 0.035));
    if (ring < res.x) { res = vec2f(ring, MAT_GOLD); }
    return res;
}

// footprint = world-space size of one pixel at the hit, used to filter the floor pattern without derivatives.
fn material(id: f32, p: vec3f, footprint: f32, albedo: ptr<function, vec3f>, rough: ptr<function, f32>, metal: ptr<function, f32>) {
    let m = floor(id);
    *rough = 0.5;
    *metal = 0.0;
    if (m == MAT_FLOOR) {
        let checker = filteredChecker(p.xz * 2.0, vec2f(footprint * 2.0));
        *albedo = mix(vec3f(0.30, 0.28, 0.26), vec3f(0.42, 0.40, 0.37), checker);
        *rough = 0.7;
    } else if (m == MAT_PLINTH) {
        *albedo = vec3f(0.55, 0.53, 0.5);
        *rough = 0.85;
    } else if (m == MAT_GLAZE) {
        let w = fract(id) / 0.99;
        *albedo = mixOklab(srgbToLinear(vec3f(0.95, 0.45, 0.25)), srgbToLinear(vec3f(0.15, 0.55, 0.6)), w);
        *rough = 0.25;
    } else {
        *albedo = vec3f(1.0, 0.78, 0.34);
        *rough = 0.2;
        *metal = 1.0;
    }
}

fn render(fragCoord: vec2f) -> vec3f {
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let an = 0.35 * frame.time;
    let ro = vec3f(3.4 * sin(an), 1.9, -3.4 * cos(an));
    let ta = vec3f(0.0, 0.85, 0.0);
    let cam = cameraMatrix(ro, ta, 0.0);
    let rd = cameraRay(cam, uv, FOCAL);

    if (DEBUG_MODE == 1) {
        return debugDistance(map(vec3f(uv.x * 1.6, uv.y * 1.6 + 0.9, 0.0)).x);   // slice at z = 0

    }

    let sky = simpleSky(rd, SUN_DIR);
    let hit = raymarch(ro, rd, 0.1, 30.0, 1.0);
    if (DEBUG_MODE == 4) {
        return debugHeat(hit.z / f32(RAYMARCH_MAX_STEPS));
    }
    if (hit.x < 0.0) { return sky; }

    let t = hit.x;
    let p = ro + rd * t;
    let n = calcNormal(p, 0.0005 * t);
    let v = -rd;
    var albedo: vec3f;
    var rough: f32;
    var metal: f32;
    material(hit.y, p, t * 2.0 / (frame.resolution.y * FOCAL), &albedo, &rough, &metal);

    let sha = softShadow(p + n * 0.002, SUN_DIR, 0.01, 8.0, 12.0);
    let ao = calcAO(p, n, 0.15);
    let refl = reflect(rd, n);
    let f0 = mix(vec3f(0.04), albedo, metal);

    let key = shadePBR(n, v, SUN_DIR, albedo, rough, metal) * SUN_COLOR * sha;
    let fill = albedo * (1.0 - metal) * hemisphereLight(n, SKY_FILL, GROUND_FILL) * ao;
    let spec = envBRDFApprox(f0, max(dot(n, v), 0.0), rough) * simpleSky(refl, SUN_DIR)
              * ao * smoothstep(-0.1, 0.3, refl.y);
    let bounceDir = normalize(vec3f(-SUN_DIR.x, 0.0, -SUN_DIR.z));
    let bounce = albedo * (1.0 - metal) * vec3f(0.25, 0.18, 0.12) * saturate(dot(n, bounceDir)) * ao;

    if (DEBUG_MODE == 2) {
        return debugNormal(n);
    } else if (DEBUG_MODE == 3) {
        return debugIdColor(floor(hit.y));
    } else if (DEBUG_MODE == 5) {
        return vec3f(sha, ao, fract(hit.y) / 0.99);
    } else if (DEBUG_MODE == 6) {
        return vec3f(luminance(key), luminance(fill + bounce), luminance(spec));
    }

    let col = key + fill + spec + bounce;
    return mix(col, sky, distanceFog(t, 0.02));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var acc = vec3f(0.0);
    for (var i = 0; i < AA; i++) {
        var pick1: vec2f;
        if (AA > 1) { pick1 = aaOffset(i); } else { pick1 = vec2f(0.0); }
        var c = render(fragCoord + pick1);
        if (DEBUG_MODE == 0) {
            c = tonemapAgX(c * EXPOSURE);   // tonemap per sample so bright edges antialias

        }
        acc += c;
    }
    var col = acc / f32(AA);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(col) + ditherTPDF(fragCoord, frame.index);
    }
    fragColor = vec4f(col, 1.0);
    return fragColor;
}
