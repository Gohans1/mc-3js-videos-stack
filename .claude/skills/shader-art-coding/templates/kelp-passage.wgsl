// Moving through staggered curtains of kelp below a shoal and a gliding manta.
// @render time=3.0
// @variant DEBUG_MODE=3
// @mode 3 Kelp / wildlife / shafts
// @knob CURRENT 0 1.5 0.05 Current strength
// @knob SHAFTS 0 2 0.05 Sun shafts
const DEBUG_MODE: i32 = 0; // 3 fronds, wildlife, shafts
const CURRENT: f32 = 0.7;
const SHAFTS: f32 = 0.8;

fn kelpCurtain(p: vec2f, layer: f32, px: f32) -> f32 {
    let cellWidth = 0.47;
    var cover = 0.0;
    for (var k = -1; k<=1; k++) {
        let id = floor(p.x/cellWidth)+f32(k);
        let h = hash32(vec2f(id,layer));
        let root = (id+0.22+0.55*h.x)*cellWidth;
        let height = 0.46+1.55*h.y;
        let y = p.y+1.0;
        let t = saturate(y/height);
        let x = p.x-root-currentBend(t,0.28*CURRENT,frame.time*0.65+5.0*h.z);
        let stem = abs(x)-0.009*(1.2-0.7*t);
        let row = t*12.0;
        let side = floorMod(floor(row),2.0)*2.0-1.0;
        let span = (0.08+0.07*sin(PI*t))*(0.9-0.5*t);
        let along = side*x/span;
        let leaf = abs(fract(row)-0.16-0.65*along-0.10*sin(along*PI))-0.20*sin(PI*saturate(along));
        let d = min(stem, max(max(-along,along-1.0)*span,leaf*height/12.0));
        cover = max(cover,1.0-smoothstep(-px,px,max(d,max(-y,y-height))));
    }
    return cover;
}

fn mantaShape(p: vec2f,px: f32) -> f32 {
    let x = abs(p.x);
    let y = p.y-0.15*x*sin(frame.time*1.15)-0.22*x*x;
    let wing = max(x-1.0,abs(y-0.08*x)-0.32*pow(max(1.0-x,0.0),1.55));
    let tail = sdQuadraticBezier2d(p,vec2f(0,-0.18),vec2f(0.07,-0.40),vec2f(0.19,-0.69))-0.012;
    let fins = sdSegment(vec2f(x,p.y),vec2f(0.07,0.21),vec2f(0.12,0.36))-0.022;
    return 1.0-smoothstep(-px,px,min(min(wing,tail),fins));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let p = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let px = 2.0/frame.resolution.y;
    let rays = pow(0.5+0.5*sin(9.5*p.x-3.3*p.y+1.15*sin(4.2*p.x+0.21*frame.time)),8.0);
    let water = mix(vec3f(0.005,0.042,0.065),vec3f(0.055,0.50,0.52),smoothstep(-1.3,1.2,p.y));
    var col = water+SHAFTS*vec3f(0.21,0.34,0.22)*rays*(0.32+0.34*p.y);
    var mask = 0.0;
    var animals = 0.0;
    for (var i = 0; i<4; i++) {
        let z = f32(i);
        var q = vec2f(p.x*(1.95-0.30*z)+z*3.5+frame.time*(0.025+0.014*z),p.y+0.10*z);
        let gap = smoothstep(0.15,1.05,abs(p.x+0.10+0.10*sin(z)));
        q.y += (1.0-gap)*(0.75+0.20*z);
        let blades = kelpCurtain(q,z,px*(1.95-0.30*z));
        let frond = mix(vec3f(0.032,0.27,0.25),vec3f(0.011,0.090,0.052),z/3.0);
        col = mix(col,frond*(1.0+0.35*rays+0.15*sin(q.y*17.0)),blades);
        mask = max(mask,blades);
    }
    let hero = rot2(-0.16)*(p-vec2f(-0.15+0.18*sin(frame.time*0.25),0.42))/0.58;
    let manta = mantaShape(hero,px/0.58);
    col = mix(col,vec3f(0.021,0.10,0.13)*(1.0+0.55*exp(-6.0*abs(hero.x))),manta);
    for (var j = 0; j<18; j++) {
        let h = hash32(vec2f(f32(j),31.0));
        var q = (p-vec2f(0.43+0.86*(h.x-0.5)+0.15*sin(frame.time*0.47),0.04+0.39*(h.y-0.5)+0.024*sin(frame.time*2.0+8.0*h.x)))/(0.027+0.029*h.z);
        let fish = min(length(q*vec2f(1.05,3.1))-1.0,max(abs(q.y)-0.55*max(-q.x-0.5,0.0),abs(q.x+0.98)-0.36));
        animals = max(animals,1.0-smoothstep(-px*20.0,px*20.0,fish));
    }
    col = mix(col,vec3f(0.075,0.26,0.25),animals);
    let silt = p*22.0+vec2f(0.12*frame.time,-0.26*frame.time);
    let mote = hash32(floor(silt));
    col += vec3f(0.28,0.43,0.32)*step(0.78,mote.z)*exp(-150.0*lengthSq2d(fract(silt)-mote.xy));
    if (DEBUG_MODE == 3) {
        col = vec3f(mask,max(animals,manta),rays);
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
    return fragColor;
}
