// The picture, or one of the views that explain it.
@group(1) @binding(0) var hdrTreeTex: texture_2d<f32>;
@group(1) @binding(1) var normalDepthTex: texture_2d<f32>;
@group(1) @binding(2) var prevWorldRepTex: texture_2d<f32>;
@group(1) @binding(3) var diagTex: texture_2d<f32>;

@fragment
fn displayFragment(in: Fill) -> @location(0) vec4f {
    let hdrTree = textureLoad(hdrTreeTex, vec2i(in.position.xy), 0);
    let normDepth = textureLoad(normalDepthTex, vec2i(in.position.xy), 0);
    let prevWRep = textureLoad(prevWorldRepTex, vec2i(in.position.xy), 0);
    let diag = textureLoad(diagTex, vec2i(in.position.xy), 0);

    let mode = i32(view.debugMode);
    var outCol = vec3f(0.0);
    if (mode == 0) {
        outCol = linearToSrgb(tonemapAgX(hdrTree.rgb));
    } else if (mode == 1) {
        // Silhouette / coverage mask: crisp tree coverage (white = tree, dark slate = ground, sky blue-grey = sky gap)
        let cov = min(hdrTree.a, 1.0);
        let rep = prevWRep.w;
        let bg = select(vec3f(0.03, 0.04, 0.03), vec3f(0.08, 0.14, 0.24), rep < 0.5);
        let fg = select(vec3f(0.68, 0.56, 0.42), vec3f(0.95, 0.98, 0.90), hdrTree.a > 1.5);
        outCol = mix(bg, fg, cov);
    } else if (mode == 2) {
        // World normals
        let rep = prevWRep.w;
        outCol = select(0.5 + 0.5 * normalize(normDepth.xyz), vec3f(0.04, 0.05, 0.08), rep < 0.5);
    } else if (mode == 3) {
        // LOD band / representation ID
        outCol = repColor(prevWRep.w);
    } else if (mode == 4) {
        // Motion-compensated luminance shimmer error (amplified 6x for visual inspection)
        let err = diag.r;
        let rep = prevWRep.w;
        let base = select(vec3f(0.06, 0.06, 0.07), vec3f(0.02, 0.02, 0.03), rep < 0.5);
        outCol = mix(base, debugHeat(saturate(err * 6.0)), smoothstep(0.004, 0.03, err));
        if (diag.g > 0.5) { outCol = vec3f(0.18, 0.04, 0.24); } // subtle purple marks disoccluded pixels
    } else if (mode == 5) {
        // Disocclusion mask: bright cyan/white for newly disoccluded pixels, dark navy for mutually visible
        let dis = diag.g;
        let rep = prevWRep.w;
        let base = select(vec3f(0.06, 0.09, 0.12), vec3f(0.02, 0.03, 0.05), rep < 0.5);
        outCol = mix(base, vec3f(0.25, 0.92, 0.98), dis);
    }

    return vec4f(saturate(outCol), 1.0);
}
