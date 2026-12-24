// Putting noise together: warped broad hills + ridged mountains + cellular breakup,
// with a separate warped contour used as an artistic river mask. No erosion or hydrology simulation.
// A top-down relief map keeps the composition legible and the height/mask debug views directly comparable.
// @render time=2.0
const DEBUG_MODE: i32 = 0; // 0 shaded biome map | 1 height | 2 normals | 5 river mask
const OCTAVES: i32 = 5;
const WORLD_SCALE: f32 = 5.0;
const RIVER_WIDTH: f32 = 0.10;

fn terrainMapFields(p: vec2f) -> vec2f {
    var h = hybridTerrainHeight(p, OCTAVES);
    let bend = 0.9 * fbm2d(vec2f(p.y * 0.36, 2.7), 4);
    let riverDistance = abs(p.x - bend);
    let river = 1.0 - smoothstep(RIVER_WIDTH, RIVER_WIDTH + 0.075, riverDistance);
    h = mix(h, 0.19, river);
    return vec2f(h, river);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0 * fragCoord - frame.resolution) / frame.resolution.y;
    let p = uv * WORLD_SCALE;
    let field = terrainMapFields(p);
    let e = 2.0 * WORLD_SCALE / frame.resolution.y;
    let slope = vec2f(terrainMapFields(p+vec2f(e,0.0)).x-terrainMapFields(p-vec2f(e,0.0)).x,
                      terrainMapFields(p+vec2f(0.0,e)).x-terrainMapFields(p-vec2f(0.0,e)).x) / (2.0*e);
    let n = normalize(vec3f(-slope.x,0.7,-slope.y));
    let hills = smoothstep(0.38,0.63,field.x);
    let rock = smoothstep(0.58,0.78,field.x) * smoothstep(0.2,0.75,length(slope));
    var land = mix(srgbToLinear(vec3f(0.32,0.42,0.20)),srgbToLinear(vec3f(0.61,0.57,0.35)),hills);
    land = mix(land,srgbToLinear(vec3f(0.57,0.56,0.50)),rock);
    let diffuse = max(dot(n,normalize(vec3f(-0.5,0.9,0.3))),0.0);
    var col = land * (0.3 + 1.2 * diffuse);
    let bank = 1.0 - smoothstep(0.02,0.11,abs(field.y-0.4));
    col = mix(col,srgbToLinear(vec3f(0.64,0.58,0.37)),bank*0.65);
    let water = mix(vec3f(0.01,0.12,0.15),vec3f(0.05,0.31,0.36),0.5+0.5*sin(p.y*7.0+p.x*3.0));
    col = mix(col,water,field.y);
    if (DEBUG_MODE == 1) {
        col = vec3f(field.x);
    } else if (DEBUG_MODE == 2) {
        col = n*0.5+0.5;
    } else if (DEBUG_MODE == 5) {
        col = vec3f(field.y);
    } else {
        col = linearToSrgb(tonemapAgX(col*1.2));
    }
    fragColor = vec4f(col+ditherTPDF(fragCoord,frame.index),1.0);
    return fragColor;
}
