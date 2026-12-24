// A stamped brass panel. The repeat supplies fine breakup and relief; a separate
// object-local mask allows patina to collect inside engraved paths.
// @render time=1.2
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=5
// @mode 2 Relief normals
// @mode 5 Grain / recess / patina
// @knob SHUFFLE 0 1 1 Stochastic grain
const DEBUG_MODE: i32 = 0;
const SHUFFLE: f32 = 1.0;

// Periodic brushed grain. Integer frequencies make both axes wrap.
fn rolledGrain(uv: vec2f) -> f32 {
    let phase = TAU * uv;
    return 0.5 + 0.22 * sin(phase.y + 2.6 * sin(phase.x))
               + 0.18 * sin(3.0 * phase.y + 1.8 * cos(phase.x))
               + 0.10 * cos(phase.x + 5.0 * phase.y);
}

fn sheetGrain(p: vec2f) -> f32 {
    let tiles = triangleTileWeights(p);
    var grain = 0.0;
    var total = 0.0;
    for (var i = 0; i < 3; i++) {
        let vertex = tiles[i];
        let seed = hash32(vertex.xy);
        let weight = vertex.z * vertex.z;
        let uv = rot2(TAU * seed.x) * p + seed.yz;
        grain += weight * rolledGrain(uv);
        total += weight;
    }
    return mix(rolledGrain(p), grain / total, SHUFFLE);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let p = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let cell = fract(p * 1.35 + 0.5) - 0.5;
    let r = length(cell);
    let ring = min(abs(r - 0.33), abs(r - 0.385));
    let diamond = abs(abs(cell.x) + abs(cell.y) - 0.42) * 0.7071;
    let groove = min(ring, diamond);
    let width = max(fwidth(groove), 0.0001);
    let recess = 1.0 - smoothstep(0.004, 0.019 + width, groove);
    let grain = sheetGrain(p * 4.3);
    let deposit = smoothstep(0.20, 0.72, grain);
    let patina = recess * deposit;
    let height = 0.01 * grain - 0.022 * recess;
    let pixel = 2.0 / frame.resolution.y;
    let normal = normalize(vec3f(-dpdx(height), -dpdy(height), pixel));
    let light = normalize(vec3f(cos(frame.time * 0.45), sin(frame.time * 0.45), 1.1));
    let brass = mix(vec3f(0.29, 0.13, 0.035), vec3f(0.58, 0.34, 0.11), grain);
    let base = mix(brass, vec3f(0.025, 0.17, 0.13), patina);
    let spec = pow(max(dot(normal, normalize(light + vec3f(0.0, 0.0, 1.0))), 0.0), 48.0);
    let lit = base * (0.28 + 0.72 * max(dot(normal, light), 0.0))
             + brass * spec * (1.0 - patina);
    if (DEBUG_MODE == 2) {
        fragColor = vec4f(0.5 + 0.5 * normal, 1.0);
    } else if (DEBUG_MODE == 5) {
        fragColor = vec4f(deposit, recess, patina, 1.0);
    } else {
        fragColor = vec4f(linearToSrgb(lit), 1.0);
    }
    return fragColor;
}
