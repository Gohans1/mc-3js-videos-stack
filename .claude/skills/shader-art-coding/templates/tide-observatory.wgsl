// Coastal observatory with a weather front, animated tide, moon terminator and layered night sky.
// @render time=1.0
// @variant DEBUG_MODE=3
// @mode 3 Clouds / moon / coast
// @knob HOUR 0 24 0.1 Solar hour
// @knob OVERCAST 0 1 0.01 Cloud cover
// @knob MOON_PHASE 0 1 0.01 Lunar phase
const DEBUG_MODE: i32 = 0; // 3 cloud coverage, moon illumination, land silhouette
const HOUR: f32 = 19.7;
const OVERCAST: f32 = 0.32;
const MOON_PHASE: f32 = 0.18;

fn landHeight(x: f32) -> f32 {
    return -0.44+0.14*sin(2.1*x+0.7)+0.06*sin(7.2*x)+0.035*fbm2d(vec2f(x*7.0,2.4),4);
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let p = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let px = 2.0/frame.resolution.y;
    let angle = TAU*(HOUR-6.0)/24.0;
    let elevation = sin(angle);
    let daylight = smoothstep(-0.24,0.16,elevation);
    let dusk = exp(-8.0*abs(elevation+0.10));
    let sky = mix(vec3f(0.007,0.012,0.045),vec3f(0.09,0.37,0.65),daylight);
    let horizon = mix(vec3f(0.055,0.09,0.15),vec3f(0.63,0.79,0.84),daylight)+dusk*vec3f(1.05,0.31,0.095);
    var col = mix(horizon,sky,smoothstep(-0.35,1.05,p.y));
    let sun = vec2f(-0.65*cos(angle),-0.22+1.23*elevation);
    col += vec3f(1.7,1.05,0.53)*(exp(-9.0*length(p-sun))*0.8+1.0-smoothstep(0.061,0.061+px,length(p-sun)));
    let star = p*85.0;
    let h = hash32(floor(star));
    let galaxy = exp(-7.0*abs(p.y-0.33*p.x-0.46))*smoothstep(-0.3,0.6,fbm2d(p*5.0,4));
    col += (1.0-daylight)*(galaxy*vec3f(0.16,0.092,0.15)+step(0.955,h.z)*exp(-39.0*lengthSq2d(fract(star)-h.xy))*0.9);
    let moon = (p-vec2f(-0.62,0.44))/0.13;
    let disk = 1.0-smoothstep(1.0-px/0.13,1.0+px/0.13,length(moon));
    let phase = TAU*MOON_PHASE;
    let lunar = lunarDiskLight(moon,vec3f(sin(phase),0.0,-cos(phase)));
    col = mix(col,mix(sky,vec3f(0.95,0.93,0.79),lunar)*(0.94+0.06*gradientNoise2d(moon*15.0)),disk*(1.0-0.8*daylight));
    let cloudUV = vec2f(1.35*p.x+0.028*frame.time,4.2*p.y);
    let density = fbm2d(cloudUV,5);
    let cloud = smoothstep(0.40-0.82*OVERCAST,0.70-0.82*OVERCAST,density);
    col = mix(col,mix(vec3f(0.029,0.047,0.10),vec3f(0.74,0.78,0.80),daylight)+dusk*vec3f(0.38,0.12,0.08),cloud*0.88);
    let land = landHeight(p.x);
    let shore = 1.0-smoothstep(land-px,land+px,p.y);
    col = mix(col,vec3f(0.019,0.038,0.046)*(0.6+daylight),shore);
    let ground = landHeight(0.62);
    let q = p-vec2f(0.62,ground);
    let tower = max(abs(q.x)-(0.058-0.026*saturate(q.y/0.33)),abs(q.y-0.15)-0.18);
    let lantern = max(abs(q.x)-0.047,abs(q.y-0.35)-0.03);
    let roof = max(abs(q.x)*0.8+q.y-0.423,0.378-q.y);
    col = mix(col,vec3f(0.064,0.065,0.066),1.0-smoothstep(-px,px,min(tower,roof)));
    col = mix(col,vec3f(2.8,1.2,0.34),1.0-smoothstep(-px,px,lantern));
    col += vec3f(0.8,0.24,0.055)*exp(-23.0*length(q-vec2f(0,0.35)))*(1.0-daylight);
    let tide = -0.70+0.025*sin(frame.time*0.3);
    if (p.y<tide) {
        let wave = sin(72.0*p.y+5.0*sin(3.0*p.x+frame.time)+0.6*frame.time);
        col = mix(vec3f(0.012,0.036,0.058),horizon,0.07+0.045*wave);
        col += vec3f(0.58,0.24,0.09)*exp(-7.0*abs(p.x-0.62+0.045*wave))*pow(0.5+0.5*wave,6.0);
    }
    if (DEBUG_MODE == 3) {
        col = vec3f(cloud,lunar*disk,shore);
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
    return fragColor;
}
