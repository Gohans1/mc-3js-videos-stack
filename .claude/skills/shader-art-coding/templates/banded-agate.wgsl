// Backlit agate cross-section: iron-oxide rind, chalcedony growth bands and a faceted quartz pocket.
// @render time=2.5
// @variant DEBUG_MODE=3
const DEBUG_MODE: i32 = 0;   // 0 final | 3 quartz, chalcedony and rind masks

const BAND_COUNT: f32 = 27.0;
const BACKLIGHT: f32 = 1.25;
const DRIFT: f32 = 0.035;

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    var p = rot2(-0.32) * (uv - vec2f(-0.22, 0.02));
    p *= vec2f(0.82, 1.32);
    let px = 2.64 / frame.resolution.y;
    let warp = fbmLod(p * 2.1 + vec2f(3.2, 0.8), 6, px * 2.1);
    let field = length(p) + 0.23 * warp + 0.07 * sin(4.0 * p.x - p.y);
    let phase = field * BAND_COUNT + 0.36 * sin(18.0 * field);
    let veins = filteredStripes(phase, fwidth(phase));
    let micro = filteredStripes(phase * 3.0, 3.0 * fwidth(phase));
    let cloud = fbmLod(p * 10.0, 6, px * 10.0);
    let teal = mix(vec3f(0.012, 0.087, 0.11), vec3f(0.10, 0.49, 0.43), veins);
    let honey = mix(vec3f(0.31, 0.069, 0.022), vec3f(1.05, 0.50, 0.14), veins);
    let iron = smoothstep(-0.22, 0.65, sin(field * 19.0 + 1.0) + 0.45 * warp);
    var bands = mix(teal, honey, iron) * (0.80 + 0.24 * micro + 0.36 * cloud);
    let milky = filteredStripes(phase * 0.27, fwidth(phase) * 0.27) * (0.17 + 0.12 * cloud);
    bands = mix(bands, vec3f(0.83, 0.84, 0.66), milky);

    let w = max(fwidth(field), 0.0001);
    let core = 1.0 - smoothstep(0.35 - w, 0.35 + w, field);
    let rind = smoothstep(1.03 - w, 1.03 + w, field);
    var stone = mix(bands, vec3f(0.18, 0.087, 0.038) * (1.0 + cloud), rind);
    if (core > 0.0) {
        let crystalUV = p * 18.0;
        let cell = voronoiBorder(crystalUV, 0.95);
        let id = floor(crystalUV + cell.yz);
        let face = hash12(id);
        let ridge = 1.0 - smoothstep(0.0, 0.085 + px * 18.0, cell.x);
        let flash = pow(max(0.0, cos(6.283 * face + DRIFT * frame.time)), 18.0);
        let quartz = mix(vec3f(0.09, 0.19, 0.22), vec3f(0.68, 0.81, 0.77), face);
        // Plane breaks meet at the seed inside each crystal.
        let axis = vec2f(cos(6.283 * face), sin(6.283 * face));
        let facet = dot(cell.yz, axis) + 0.35 * abs(dot(cell.yz, vec2f(-axis.y, axis.x)));
        let plane = smoothstep(-px * 18.0, px * 18.0, facet);
        stone = mix(stone, quartz * (0.46 + 0.44 * plane + 0.5 * cell.x) + ridge * (0.18 + flash), core);
    }
    let outline = 1.0 - smoothstep(1.085 - w, 1.085 + w, field);
    let glow = exp(-1.9 * length(p - vec2f(-0.42, 0.24)));
    let backdrop = vec3f(0.013, 0.020, 0.025) * (1.0 + 0.4 * uv.y);
    var color = mix(backdrop, stone * (0.74 + BACKLIGHT * glow), outline);
    if (DEBUG_MODE == 3) {
        color = outline * vec3f(core, (1.0 - core) * (1.0 - rind), rind);
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(color)) + ditherTPDF(fragCoord, frame.index), 1.0);
    return fragColor;
}
