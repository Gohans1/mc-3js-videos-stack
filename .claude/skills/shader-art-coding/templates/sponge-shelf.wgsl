// A macro camera among open barrel sponges. The rims, bores and silty shelf share one distance field.
// @render time=1.0
// @variant DEBUG_MODE=2
// @mode 2 Surface normals
// @knob LANTERN 0 3 0.05 Rim fluorescence
const DEBUG_MODE: i32 = 0; // 2 normals
const LANTERN: f32 = 1.2;
fn seabed(p: vec2f) -> f32 { return -0.50+0.09*sin(p.x*2.0)+0.07*sin(1.8*p.y+p.x); }
fn shelfField(p: vec3f) -> vec2f {
    var best = vec2f((p.y-seabed(p.xz))*0.9,0.0);
    const spacing: f32 = 1.55;
    let id = floor(p.xz/spacing);
    let h = hash32(id);
    let root = (id+0.42+0.16*h.xy)*spacing;
    let y = p.y-seabed(root);
    let height = 0.43+1.18*h.z;
    let t = saturate(y/height);
    let q = p.xz-root-vec2f(0.13,-0.055)*t*t;
    let angle = atan2(q.y,q.x+1e-7);
    var radius = (0.16+0.15*h.y)*(0.62+0.42*t)+0.088*sin(PI*t);
    radius += 0.018*sin(7.0*angle+2.2*t)*smoothstep(0.08,0.24,length(q));
    let rim = height+0.048*sin(3.0*angle+4.0*h.x)+0.023*sin(7.0*angle);
    let radial = length(q);
    let outer = max(radial-radius,max(-y,y-rim));
    let inner = max(radial-(radius-0.043),0.12-y);
    let d = 0.56*max(outer,-inner);
    if (d<best.x) { best = vec2f(d,1.0+h.x); }
    // Every barrel fits at least 0.07 units inside its tile. A positive guard also lets rays cross tile seams.
    let edge = 0.5*spacing-abs(floorMod2d(p.xz,vec2f(spacing))-0.5*spacing);
    best.x = min(best.x,min(edge.x,edge.y)+0.07);
    return best;
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let ro = vec3f(1.12,1.10,3.23+0.12*sin(0.32*frame.time));
    let rd = cameraRay(cameraMatrix(ro,vec3f(0.65,0.42,0.0),0.04),uv,1.65);
    let water = mix(vec3f(0.012,0.022,0.065),vec3f(0.034,0.17,0.19),smoothstep(-0.38,0.5,rd.y));
    var col = water;
    var n = vec3f(0.0);
    var t = 0.03;
    for (var i = 0; i<85; i++) {
        let p = ro+t*rd;
        let hit = shelfField(p);
        if (hit.x<0.0015+0.0003*t) {
            let e = vec2f(0.002,0.0);
            n = normalize(vec3f(shelfField(p+e.xyy).x-shelfField(p-e.xyy).x,
                             shelfField(p+e.yxy).x-shelfField(p-e.yxy).x,
                             shelfField(p+e.yyx).x-shelfField(p-e.yyx).x));
            let light = normalize(vec3f(-0.55,0.75,0.32));
            let grain = 0.5+0.5*gradientNoise3d(p*14.0);
            var base = mix(vec3f(0.05,0.07,0.12),vec3f(0.14,0.11,0.16),grain);
            if (hit.y>0.5) {
                let root = (floor(p.xz/1.55)+0.42+0.16*hash32(floor(p.xz/1.55)).xy)*1.55;
                var surface = vec2f(atan2(p.z-root.y,p.x-root.x+1e-7)*3.82,p.y*13.0);
                surface.x += 0.5*floorMod(floor(surface.y),2.0);
                let pore = fract(surface)-0.5;
                let pores = 1.0-smoothstep(0.10,0.28,length(pore*vec2f(1.0,0.72)));
                base = mix(vec3f(0.19,0.065,0.26),vec3f(0.63,0.19,0.21),hit.y-1.0)*(0.6+0.4*grain)*(1.0-0.4*pores);
                base += LANTERN*vec3f(0.62,0.10,0.25)*pow(max(n.y,0.0),6.0);
            }
            let caustic = pow(0.5+0.5*sin(9.0*p.x+2.3*sin(5.0*p.z+frame.time*0.4)),8.0);
            col = base*(0.25+1.25*max(dot(n,light),0.0))*(1.0+0.35*caustic);
            col += vec3f(0.025,0.13,0.15)*pow(1.0-saturate(dot(-rd,n)),3.0);
            col = mix(water,col,beerTransmittance(vec3f(0.19,0.13,0.11),t));
            break;
        }
        t += max(hit.x,0.001);
        if (t>10.0) { break; }
    }
    if (DEBUG_MODE == 2) {
        col = 0.5+0.5*n;
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
    return fragColor;
}
