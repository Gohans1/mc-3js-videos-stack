// Initialize from the emitter, then apply one Jacobi radiosity iteration per feedback step.
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let id = vec2i(fragCoord);
    fragColor = vec4f(0,0,0,1);
    if (id.x>=20 || id.y>=4) { return fragColor; }
    var p: vec3f;
    var n: vec3f;
    var albedo: vec3f;var area: f32;
    roomPatch(id,&p,&n,&albedo,&area);
    var incoming = panelLight(p,n);
    if (frame.index>0) { incoming += gatherRoom(p,n); }
    fragColor = vec4f(albedo*incoming,1.0);
    return fragColor;
}
