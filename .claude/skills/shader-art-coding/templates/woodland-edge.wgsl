// A plan view of open meadow, oak groves and alder along a stream.
// @render time=1.0
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=5
// @mode 3 Fern / edge shrub / meadow flowers
// @mode 5 Root cover / moisture / crown silhouette
// @knob CLEARING 0 3.5 0.1 Clearing radius
// @knob BANK_WIDTH 0.2 3 0.1 Wet bank width
const DEBUG_MODE: i32 = 0;
const CLEARING: f32 = 0.7;
const BANK_WIDTH: f32 = 1.5;

// Lateral distance from the stream centre, in world units.
fn bankDistance(p: vec2f) -> f32 {
    let centre = 1.1 * sin(0.52 * p.y) + 0.32 * sin(1.47 * p.y + 0.5);
    return abs(p.x - centre);
}

fn dampGround(p: vec2f) -> f32 {
    return 1.0 - smoothstep(0.32, 0.32 + BANK_WIDTH, bankDistance(p));
}

// Accumulate nearby crowns at the shading point and at the ground plant's root.
// Each crown stays within 1.6 units of its 2-unit founder cell.
fn stand(p: vec2f, root: vec2f, px: f32, rootCover: ptr<function, f32>, shade: ptr<function, f32>,
         crownColor: ptr<function, vec3f>, crownAlpha: ptr<function, f32>) {
    let cell = floor(p * 0.5);
    *rootCover = 0.0;
    *shade = 0.0;
    *crownColor = vec3f(0.0);
    *crownAlpha = 0.0;
    var top = -1.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let id = cell + vec2f(f32(x), f32(y));
            let seed = hash32(id);
            let founder = 2.0 * (id + 0.2 + 0.6 * seed.xy);
            let wet = dampGround(founder);
            let alder = step(seed.z, wet);
            let suitability = max(wet, smoothstep(0.25, 0.75, valueNoise2d(founder * 0.26)));
            if (hash12(id + 91.0) > suitability) { continue; }
            for (var j = 0; j < 3; j++) {
                let r = hash33(vec3f(id, f32(j)));
                var centre = founder;
                var radius = mix(0.44, 0.76, r.z);
                if (j > 0) {
                    let angle = TAU * r.x;
                    centre += mix(0.40, 0.94, r.y) * vec2f(cos(angle), sin(angle));
                    radius *= 0.64;
                }
                if (bankDistance(centre) < 0.34 || distance(centre, vec2f(-2.5, 0.0)) < CLEARING) { continue; }
                let q = (p - centre) / radius;
                let d = length(q);
                *rootCover = max((*rootCover), 1.0 - smoothstep(0.70, 1.42, distance(root, centre) / radius));
                *shade = max((*shade), 1.0 - smoothstep(0.77, 1.12, length(q - vec2f(0.27, -0.24))));
                if (d > 1.18) { continue; }
                let lobes = valueNoise2d(3.5 * q + 16.0 * r.xy);
                let edge = d - (0.82 + 0.32 * lobes);
                let alpha = 1.0 - smoothstep(-px / radius, px / radius, edge);
                *crownAlpha = max((*crownAlpha), alpha);
                let height = radius * (1.25 - d * d + 0.24 * lobes);
                if (alpha > 0.0 && height > top) {
                    top = height;
                    let twigs = valueNoise2d(q * 8.0 + 24.0 * r.yz);
                    let leaves = mix(vec3f(0.16, 0.25, 0.061), vec3f(0.072, 0.22, 0.13), alder);
                    let light = clamp(0.68 + dot(q, vec2f(-0.34, 0.36)), 0.23, 1.0);
                    *crownColor = leaves * light * (0.40 + lobes + 0.42 * twigs) * (0.84 + 0.3 * r.z);
                }
            }
        }
    }
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let px = 8.0 / frame.resolution.y;
    let p = (fragCoord - 0.5 * frame.resolution) * px;
    let id = floor(p * 3.0);
    let seed = hash32(id);
    let root = (id + 0.28 + 0.44 * seed.xy) / 3.0;
    var cover: f32;
    var shade: f32;
    var alpha: f32;
    var crown: vec3f;
    stand(p, root, px, &cover, &shade, &crown, &alpha);

    let wet = dampGround(root);
    let edge = 4.0 * cover * (1.0 - cover);
    let fern = cover * wet;
    let shrub = edge * (1.0 - 0.5 * wet);
    let flowers = (1.0 - cover) * (1.0 - wet);
    let grain = valueNoise2d(p * 3.0) + 0.45 * valueNoise2d(p * 13.0);
    var ground = mix(vec3f(0.34, 0.32, 0.115), vec3f(0.13, 0.21, 0.086), dampGround(p));
    ground = mix(ground, vec3f(0.13, 0.085, 0.042), shade * 0.85) * (0.67 + 0.46 * grain);

    let blade = rot2(seed.y * TAU) * (p - root);
    let fernShape = min(length(blade * vec2f(0.7, 2.0)), length(blade * vec2f(2.0, 0.7)));
    var understory = vec3f(0.0);
    var plant = 0.0;
    if (bankDistance(root) > 0.34) {
        if (seed.z < fern) {
            plant = 1.0 - smoothstep(0.040 - px, 0.040 + px, fernShape);
            understory = vec3f(0.18, 0.36, 0.09);
        } else if (seed.z < fern + shrub) {
            plant = 1.0 - smoothstep(0.072 - px, 0.072 + px, length(blade));
            understory = vec3f(0.085, 0.17, 0.047);
        } else if (seed.z > 1.0 - 0.36 * flowers) {
            plant = 1.0 - smoothstep(0.028 - px, 0.028 + px, length(blade));
            understory = vec3f(0.82, 0.66, 0.26);
        }
    }
    let water = 1.0 - smoothstep(0.23, 0.31, bankDistance(p));
    let stream = vec3f(0.043, 0.19, 0.20) * (0.8 + 0.3 * valueNoise2d(vec2f(p.x * 19.0, p.y * 3.0 - frame.time)));
    var col = mix(mix(ground, understory, plant), stream, water);
    col = mix(col * (1.0 - 0.35 * shade), crown, alpha);
    if (DEBUG_MODE == 3) {
        col = vec3f(fern, shrub, flowers) * (1.0 - water);
    } else if (DEBUG_MODE == 5) {
        col = vec3f(cover, wet, alpha);
    }
    fragColor = vec4f(linearToSrgb(col), 1.0);
    return fragColor;
}
