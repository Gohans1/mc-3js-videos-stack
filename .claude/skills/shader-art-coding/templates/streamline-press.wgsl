// Two-ink relief print of potential flow around a circular cylinder. No simulated wake.
// @render time=2.0
// @variant DEBUG_MODE=2
// @variant QUALITY=1
// @mode 2 Flow direction and speed
// @knob RADIUS 0.18 0.7 0.01 Cylinder radius
const DEBUG_MODE: i32 = 0; // 2 velocity direction and speed
const QUALITY: i32 = 2;    // 1 eight taps per side, 2 sixteen
const RADIUS: f32 = 0.37;
const CENTER = vec2f(-0.37,0.06);

fn flow(p: vec2f) -> vec2f {
    let r2 = max(dot(p,p),RADIUS*RADIUS);
    let scale = RADIUS*RADIUS/(r2*r2);
    return vec2f(1.0,0.0)-scale*vec2f(p.x*p.x-p.y*p.y,2.0*p.x*p.y);
}
fn direction(p: vec2f) -> vec2f {
    let v = flow(p);
    return v/max(length(v),0.0001);
}
fn paperNoise(p: vec2f,frequency: f32) -> f32 {
    return valueNoiseD(p*frequency).x;
}
fn streaks(p: vec2f,px: f32) -> f32 {
    var TAPS: i32;
    if (QUALITY == 1) {
        TAPS = 8;
    } else {
        TAPS = 16;
    }
    let h = 0.095/f32(TAPS);
    let freq = min(170.0,0.45/px);
    var total = paperNoise(p,freq);
    var weights = 1.0;
    for (var signIndex = 0; signIndex<2; signIndex++) {
        var s = p;
        let stepSize = select(-h, h, signIndex==0);
        for (var j = 1; j<=TAPS; j++) {
            let mid = s+0.5*stepSize*direction(s);
            s += stepSize*direction(mid);
            if (dot(s,s)<RADIUS*RADIUS) { break; }
            let w = 0.5+0.5*cos(PI*f32(j)/f32(TAPS+1));
            total += w*paperNoise(s,freq);
            weights += w;
        }
    }
    return total/weights;
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let p = rot2(-0.095)*((2.0*fragCoord-frame.resolution)/frame.resolution.y-CENTER);
    let px = 2.0/frame.resolution.y;
    let r2 = max(dot(p,p),RADIUS*RADIUS);
    let psi = p.y*(1.0-RADIUS*RADIUS/r2);
    let potential = p.x*(1.0+RADIUS*RADIUS/r2);
    let v = flow(p);
    let paper = vec3f(0.87,0.77,0.54);
    let ink = vec3f(0.018,0.092,0.11);
    let vermilion = vec3f(0.67,0.105,0.045);
    var col = paper;
    let distanceToBody = length(p)-RADIUS;
    if (distanceToBody>-px) {
        let lines = streaks(p,px);
        let grain = smoothstep(0.42,0.61,lines);
        let contour = filteredStripes(28.0*psi,28.0*px*max(length(v),0.01));
        let tracer = 0.5+0.5*cos(9.0*potential-1.9*frame.time+4.0*psi);
        let ribbon = 1.0-smoothstep(0.018,0.050,abs(psi-0.065));
        col = mix(paper,ink,saturate(0.80*grain+0.13*contour));
        col = mix(col,vermilion,ribbon*(0.50+0.40*tracer));
    }
    let interior = 1.0-smoothstep(-px,px,distanceToBody);
    let lacquer = mix(ink,vermilion,0.76+0.19*p.y/RADIUS);
    col = mix(col,lacquer,interior);
    col *= 0.96+0.07*hash12(fragCoord);
    if (DEBUG_MODE == 2) {
        col = mix(vec3f(0.5+0.22*v,0.28*length(v)),vec3f(0.03),interior);
    }
    fragColor = vec4f(linearToSrgb(col),1.0);
    return fragColor;
}
