// Raw linear HDR beauty (RGB) + linear forward depth (A, negative for sky).
fn mainImage(fragCoord: vec2f) -> vec4f {
    let tc = getTemporalCam();
    var primaryHit: HitInfo;
    var reflHit: HitInfo;
    var waterCurv: f32;
    return evalSceneBeauty(fragCoord, tc, true, &primaryHit, &reflHit, &waterCurv);
}
