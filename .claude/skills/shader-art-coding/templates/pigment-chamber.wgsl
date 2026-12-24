// A warm ceiling panel lights a plaster sphere in a blue and terracotta room.
// @render time=2.0
// @variant DEBUG_MODE=6
// @mode 6 Direct / left / right bounce
// @knob BOUNCE 0 3 0.05 Wall bounce
// @knob PANEL_X -0.7 0.7 0.025 Lamp position
const DEBUG_MODE: i32 = 0; // 6 direct, left and right bounce contributions
const BOUNCE: f32 = 1.0;
const PANEL_X: f32 = 0.15;
const ORB = vec3f(-0.23,-0.39,-0.29);
const RADIUS: f32 = 0.60;

fn clearSegment(a: vec3f,b: vec3f) -> bool {
    let delta = b-a;
    let t = saturate(dot(ORB-a,delta)/max(dot(delta,delta),1e-7));
    return length(a+t*delta-ORB)>RADIUS-0.002;
}
fn panelLight(p: vec3f,n: vec3f) -> vec3f {
    var sum = vec3f(0.0);
    for (var i = 0; i<4; i++) {
        let source = vec3f(PANEL_X+0.25*(f32(i%2)-0.5),1.29,-0.50+0.5*(f32(i/2)-0.5));
        if (clearSegment(p+0.003*n,source)) {
            sum += vec3f(11.0,8.8,6.7)*diffusePatchWeight(p,n,source,vec3f(0,-1,0),0.125);
        }
    }
    return sum;
}
fn wallPigment(side: f32) -> vec3f {
    return select(vec3f(0.035,0.40,0.62), vec3f(0.82,0.135,0.044), side<0.0);
}
fn wallBounce(p: vec3f,n: vec3f,side: f32) -> vec3f {
    var sum = vec3f(0.0);
    let inward = vec3f(-side,0,0);
    for (var j = 0; j<3; j++) { for (var i = 0; i<3; i++) {
        let surfacePoint = vec3f(side*1.4,-1.0+(f32(i)+0.5)*2.3/3.0,-1.6+(f32(j)+0.5)*3.1/3.0);
        if (clearSegment(p+0.003*n,surfacePoint)) {
            sum += panelLight(surfacePoint,inward)*diffusePatchWeight(p,n,surfacePoint,inward,2.3*3.1/9.0);
        }
    } }
    return wallPigment(side)*sum;
}
// Light bounced off the walls. multipass/room-radiosity replaces it with solved patches.
fn indirectLight(p: vec3f,n: vec3f) -> vec3f { return wallBounce(p,n,-1.0)+wallBounce(p,n,1.0); }
// Debug mode 6: direct, left and right.
fn indirectDebug(p: vec3f,n: vec3f) -> vec3f {
    return vec3f(length(panelLight(p,n))*0.35,length(wallBounce(p,n,-1.0))*2.0,length(wallBounce(p,n,1.0))*2.0);
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let ro = vec3f(0.05,0.08,2.72);
    let rd = cameraRay(cameraMatrix(ro,vec3f(0,-0.12,-0.44),0.0),uv,1.55);
    // The camera looks into a five-sided room. Find the nearest forward plane.
    var t = (-1.6-ro.z)/rd.z;
    var n = vec3f(0,0,1);
    var base = vec3f(0.73,0.70,0.64);
    if (abs(rd.x)>1e-6) {
        let side = sign(rd.x);
        let wall = (side*1.4-ro.x)/rd.x;
        if (wall<t) { t = wall; n = vec3f(-side,0,0); base = wallPigment(side); }
    }
    if (abs(rd.y)>1e-6) {
        let plane = select(1.3, -1.0, rd.y<0.0);
        let wall = (plane-ro.y)/rd.y;
        if (wall<t) { t = wall; n = vec3f(0,-sign(rd.y),0); base = vec3f(0.72); }
    }
    let sphere = iSphere(ro,rd,ORB,RADIUS);
    if (sphere.x>0.0 && sphere.x<t) {
        t = sphere.x;n = normalize(ro+t*rd-ORB);base = vec3f(0.84,0.81,0.73);
    }
    let p = ro+t*rd;
    let direct = panelLight(p,n);
    let indirect = indirectLight(p,n);
    base *= 0.97+0.035*gradientNoise3d(p*34.0);
    var col = base*(vec3f(0.027)+direct+BOUNCE*indirect);
    if (n.y < -0.99 && abs(p.x-PANEL_X)<0.25 && abs(p.z+0.5)<0.5) { col = vec3f(4.0,3.4,2.4); }
    if (DEBUG_MODE == 6) {
        col = indirectDebug(p,n);
    }
    fragColor = vec4f(linearToSrgb(tonemapAgX(col*1.7)),1.0);
    return fragColor;
}
