// Morpho in a forest clearing. Wing outline, venation, melanin margin and scale reflectance are independent.
// @render time=2.0
// @variant DEBUG_MODE=3
// @mode 3 Scale return / pigment / veins
// @knob LAYER_PERIOD_NM 145 184 1 Layer period (nm)
// @knob WING_BEAT 0 2 0.02 Wingbeat rate
const DEBUG_MODE: i32 = 0; // 3 scale return, pigment margin and vein masks
const SCALE_DENSITY: f32 = 105.0;
const LAYER_PERIOD_NM: f32 = 172.0;
const WING_BEAT: f32 = 0.62;

// Track minimum squared distance and even-odd crossings along a cubic outline.
fn wingArc(p: vec2f, a: vec2f, b: vec2f, c: vec2f, d: vec2f, dist2: ptr<function, f32>, side: ptr<function, f32>) {
    var prev = a;
    for (var i = 1; i<=9; i++) {
        let t = f32(i)/9.0;
        let q = mix(mix(mix(a,b,t),mix(b,c,t),t),mix(mix(b,c,t),mix(c,d,t),t),t);
        let edge = q-prev;
        let diff = p-prev;
        let delta = diff-edge*saturate(dot(diff,edge)/max(dot(edge,edge),1e-9));
        *dist2 = min((*dist2),dot(delta,delta));
        if ((q.y>p.y)!=(prev.y>p.y)) {
            if (p.x < prev.x+edge.x*diff.y/edge.y) { *side = -(*side); }
        }
        prev = q;
    }
}

fn wingOutline(p: vec2f, fore: bool) -> f32 {
    let root = vec2f(0.025,0.06);
    var d = 10.0;
    var side = 1.0;
    if (fore) {
        let tip = vec2f(1.30,0.67);
        let corner = vec2f(1.14,-0.08);
        wingArc(p,root,vec2f(0.28,0.40),vec2f(0.95,0.82),tip,&d,&side);
        wingArc(p,tip,vec2f(1.42,0.56),vec2f(1.33,0.12),corner,&d,&side);
        wingArc(p,corner,vec2f(0.84,-0.27),vec2f(0.31,-0.17),root,&d,&side);
    } else {
        let outer = vec2f(1.02,-0.22);
        let tail = vec2f(0.47,-0.76);
        wingArc(p,root,vec2f(0.34,0.11),vec2f(0.94,0.08),outer,&d,&side);
        wingArc(p,outer,vec2f(1.04,-0.46),vec2f(0.81,-0.73),tail,&d,&side);
        wingArc(p,tail,vec2f(0.21,-0.78),vec2f(0.065,-0.38),root,&d,&side);
    }
    return side*sqrt(d);
}

fn wingColor(p: vec2f,outline: f32,fore: bool,tilt: f32,px: f32) -> vec3f {
    let fromBase = p-vec2f(0.015,0.07);
    let r = length(fromBase);
    let a = atan2(fromBase.y,fromBase.x)+select(0.15, 0.0, fore);
    let phase = (a+0.15*r+0.025*sin(6.0*r))* select(6.0, 7.4, fore);
    let halfWidth = mix(0.008,0.002,smoothstep(0.0,1.1,r));
    let veinDist = abs(fract(phase+0.5)-0.5)*max(r,0.02)/select(6.0, 7.4, fore);
    var vein = 1.0-smoothstep(halfWidth,halfWidth+px,veinDist);
    // Secondary branches split from the radial veins near the leading edge.
    let branch = abs(fract(phase+0.5+0.56*smoothstep(0.51,1.26,r))-0.5)*max(r,0.02)/7.4;
    vein = max(vein,0.68*(1.0-smoothstep(0.002,0.002+px,branch))*smoothstep(0.55,0.82,r));
    let margin = 1.0-smoothstep(0.021,0.105,-outline+0.017*sin(a*38.0));
    var tile = vec2f(r*0.85,a*max(r,0.06))*SCALE_DENSITY;
    tile.x += 0.5*floorMod(floor(tile.y),2.0);
    let seed = hash12(floor(tile));
    let scales = (seed-0.5)*(1.0-smoothstep(0.25,1.0,px*SCALE_DENSITY));
    let bend = tilt+0.30*sin(3.0*p.x+2.0*p.y)+0.095*sin(phase*TAU)+0.18*scales;
    let nm = braggPeakNm(LAYER_PERIOD_NM,1.48,cos(bend));
    let cyan = smoothstep(450.0,501.0,nm);
    let reflected = mix(vec3f(0.018,0.08,0.83),vec3f(0.012,0.72,0.87),cyan);
    let flash = exp(-3.2*bend*bend)*(0.70+0.5*scales);
    let pigment = vec3f(0.023,0.011,0.009)*(1.0+0.5*scales);
    var color = mix(pigment+reflected*(0.19+1.75*flash),pigment,margin);
    let spots = exp(-130.0*abs(-outline-0.042))*pow(0.5+0.5*cos(phase*TAU),8.0);
    color += vec3f(0.55,0.49,0.36)*spots*smoothstep(0.65,1.14,r);
    if (DEBUG_MODE == 3) {
        return vec3f(flash,margin,vein);
    }
    return mix(color,pigment,vein*0.88);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let px = 2.0/frame.resolution.y;
    let blur = fbm2d(uv*2.3,3);
    var col = mix(vec3f(0.008,0.029,0.024),vec3f(0.13,0.22,0.105),smoothstep(-0.45,0.45,blur));
    for (var i = 0; i<18; i++) {
        let h = hash32(vec2f(f32(i),17.0));
        let d = length(uv-(h.xy-0.5)*vec2f(4.0,2.5));
        col += vec3f(0.12,0.14,0.065)*(1.0-smoothstep(0.035+0.09*h.z,0.13+0.09*h.z,d));
    }
    let q = rot2(-0.13)*(uv+vec2f(0.03,-0.04));
    let beat = 0.42+0.40*sin(WING_BEAT*frame.time);
    let p = vec2f(abs(q.x)/cos(0.51*beat),q.y);
    let hind = wingOutline(p,false);
    let fore = wingOutline(p,true);
    if (hind<px) { col = mix(col,wingColor(p,hind,false,beat+0.28,px),1.0-smoothstep(-px,px,hind)); }
    if (fore<px) { col = mix(col,wingColor(p,fore,true,beat+sign(q.x)*0.20,px),1.0-smoothstep(-px,px,fore)); }
    let antenna = sdQuadraticBezier2d(vec2f(abs(q.x),q.y),vec2f(0.012,0.21),vec2f(0.085,0.41),vec2f(0.19,0.46));
    let body = min(sdEllipse(q-vec2f(0.0,-0.04),vec2f(0.044,0.27)),length(q-vec2f(0,0.20))-0.054);
    col = mix(col,vec3f(0.024,0.014,0.009)*(1.0+0.5*sin(q.y*150.0)),1.0-smoothstep(-px,px,min(antenna-0.004,body)));
    return vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
}
