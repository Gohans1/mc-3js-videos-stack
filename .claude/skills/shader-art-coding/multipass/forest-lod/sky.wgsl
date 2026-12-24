// The sky behind everything; its direction stands in for a position when the metric looks back.
@fragment
fn skyFragment(in: Fill) -> Surface {
    let rd = normalize(view.rays * vec3f(in.uv * 2.0 - 1.0, 1.0));
    let col = forestSky(rd, forestSunDir(), true);
    let hdrTree = vec4f(col, 0.0);
    let normalDepth = vec4f(0.0, 1.0, 0.0, 10000.0);
    let prevWorldRep = vec4f(rd, REP_SKY);
    return Surface(hdrTree, normalDepth, prevWorldRep);
}
