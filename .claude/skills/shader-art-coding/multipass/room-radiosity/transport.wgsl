// Five inward-facing room surfaces, 4x4 diffuse patches per surface.
// The sphere participates in visibility and receives bounced light.
fn roomPatch(index: vec2i,p: ptr<function, vec3f>,n: ptr<function, vec3f>,albedo: ptr<function, vec3f>,area: ptr<function, f32>) {
    let face = index.x/4;
    let uv = (vec2f(f32(index.x%4),f32(index.y))+0.5)/4.0;
    let v = vec3f(mix(-1.4,1.4,uv.x),mix(-1.0,1.3,uv.y),mix(-1.6,1.5,uv.x));
    if (face<2) {
        let side = select(1.0, -1.0, face==0);
        *p = vec3f(1.4*side,v.y,v.z);*n = vec3f(-side,0,0);
        *albedo = wallPigment(side);*area = 2.3*3.1/16.0;
    } else if (face<4) {
        let side = select(1.0, -1.0, face==2);
        *p = vec3f(v.x,select(1.3, -1.0, side<0.0),mix(-1.6,1.5,uv.y));*n = vec3f(0,-side,0);
        *albedo = vec3f(0.72);*area = 2.8*3.1/16.0;
    } else {
        *p = vec3f(v.x,v.y,-1.6);*n = vec3f(0,0,1);
        *albedo = vec3f(0.73,0.70,0.64);*area = 2.8*2.3/16.0;
    }
}
fn gatherRoom(p: vec3f,n: vec3f) -> vec3f {
    var incoming = vec3f(0.0);
    var totalWeight = 0.0;
    for (var y = 0; y<4; y++) { for (var x = 0; x<20; x++) {
        let id = vec2i(x,y);
        var center: vec3f;
        var normal: vec3f;
        var albedo: vec3f;var area: f32;
        roomPatch(id,&center,&normal,&albedo,&area);
        let weight = diffusePatchWeight(p,n,center,normal,area);
        if (weight>0.0 && clearSegment(p+0.003*n,center)) {
            incoming += weight*textureLoad(iChannel0,id,0).rgb;
            totalWeight += weight;
        }
    } }
    return incoming/max(1.0,totalWeight);
}
