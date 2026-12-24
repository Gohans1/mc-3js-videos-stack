// A broken wooden hull embedded in a sand bank. Orbit the wreck or dive closer with the camera controls.
// @render time=3.2
// @variant DEBUG_MODE=4
// @mode 4 Trace cost
// @knob CAMERA_ARC 0 6.28 0.02 Orbit angle
// @knob DIVE_DEPTH 0 1 0.02 Dive depth
// @knob MURK 0.03 0.6 0.01 Water attenuation
const DEBUG_MODE: i32 = 0; // 4 primary trace cost
const CAMERA_ARC: f32 = 0.63;
const DIVE_DEPTH: f32 = 0.45;
const MURK: f32 = 0.16;

fn sandHeight(p: vec2f) -> f32 { return -0.60+0.12*sin(0.86*p.x-0.42*p.y)+0.042*sin(3.1*p.y+0.4*p.x); }
fn wreckMap(p: vec3f) -> vec2f {
    let nearest = vec2f((p.y-sandHeight(p.xz))*0.93,0.0);
    // Bounding box culls timber detail when a step is well clear of the wreck.
    var q = p;q = vec3f(rot2(0.19)*q.xy, q.z);
    let bound = sdBox(q-vec3f(0,0.32,0),vec3f(1.25,1.3,2.75));
    if (bound>0.22) { return vec2f(min(bound,nearest.x),nearest.y); }
    let taper = 1.0-0.60*pow(saturate(abs(q.z)/2.5),2.0);
    let hull = q.xy-vec2f(0.0,0.98);
    let ring = abs(length(vec2f(hull.x/taper,hull.y*0.74))-1.0)*min(taper,1.0)-0.054;
    let rib = abs(floorMod(q.z+0.18,0.36)-0.18)-0.055;
    let brokenTop = 0.83+0.23*sin(4.2*floor(q.z/0.36+0.5)+sign(q.x));
    let frame_ = max(max(ring,rib),max(q.y-brokenTop,abs(q.z)-2.5));
    let plank = abs(floorMod(q.y+0.10,0.20)-0.10)-0.081;
    let shell = max(max(ring-0.016,plank),max(q.y-select(0.42, 0.12, q.x<0.0),abs(q.z)-2.42));
    let timber = min(frame_,shell);
    let mast = sdCapsule(q,vec3f(0.0,-0.25,-0.57),vec3f(0.52,1.43,-0.93),0.075);
    let yard = sdCapsule(q,vec3f(-0.42,0.96,-0.88),vec3f(1.04,0.85,-0.66),0.045);
    let d = 0.70*min(timber,min(mast,yard));
    return select(nearest, vec2f(d,1.0), d<nearest.x);
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let a = CAMERA_ARC+0.05*sin(frame.time*0.19);
    let ro = vec3f(4.5*cos(a),2.4-1.8*DIVE_DEPTH,4.5*sin(a));
    let rd = cameraRay(cameraMatrix(ro,vec3f(0,0.18,0),0.035),uv,1.65);
    let water = mix(vec3f(0.006,0.052,0.092),vec3f(0.055,0.24,0.27),smoothstep(-0.6,0.5,rd.y));
    var col = water;
    var t = 0.02;
    var work = 0.0;
    for (var i = 0; i<105; i++) {
        let p = ro+t*rd;
        let h = wreckMap(p);work = f32(i+1)/105.0;
        if (h.x<0.001+0.0004*t) {
            let e = vec2f(0.002,0.0);
            let n = normalize(vec3f(wreckMap(p+e.xyy).x-wreckMap(p-e.xyy).x,
                                  wreckMap(p+e.yxy).x-wreckMap(p-e.yxy).x,
                                  wreckMap(p+e.yyx).x-wreckMap(p-e.yyx).x));
            let fp = 2.0*t/(1.65*frame.resolution.y);
            let caustic = causticLace(2.2*p.xz+0.42*p.y,frame.time*0.43,2.2*fp);
            var base = vec3f(0.31,0.39,0.30)*(0.85+0.15*sin(19.0*p.z+2.3*sin(2.0*p.x)));
            if (h.y>0.5) {
                let grain = fbmLod(vec2f(p.z*2.0,p.y*28.0+p.x*7.0),4,fp*28.0);
                base = mix(vec3f(0.075,0.042,0.024),vec3f(0.32,0.18,0.084),0.5+0.5*grain);
                base = mix(base,vec3f(0.09,0.18,0.09),0.38*smoothstep(0.32,0.84,n.y));
            }
            let lit = base*(0.22+max(dot(n,normalize(vec3f(-0.3,0.84,-0.32))),0.0)*(1.05+1.5*caustic));
            col = mix(water,lit,beerTransmittance(MURK*vec3f(1.45,0.90,0.74),t));
            break;
        }
        t += max(h.x,0.001);
        if (t>18.0) { break; }
    }
    // Integrate the light shaft pattern along the visible segment; geometry caps its extent.
    let span = min(t,12.0);
    var shaft = 0.0;
    for (var j = 0; j<8; j++) {
        let s = (f32(j)+0.5)*span/8.0;
        let q = ro+s*rd;
        shaft += exp(-0.27*s)*causticLace(0.85*q.xz+q.y*vec2f(0.24,0.10),0.22*frame.time,0.07)*span/8.0;
    }
    col += shaft*vec3f(0.035,0.065,0.058);
    if (DEBUG_MODE == 4) {
        col = vec3f(work,work*work,1.0-work);
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
    return fragColor;
}
