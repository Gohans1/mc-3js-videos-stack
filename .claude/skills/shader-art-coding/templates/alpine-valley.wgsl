// Alpine valley: designed lowland corridor, multiscale ridges, snow accumulation, strata and aerial depth.
// A heightfield cannot make overhangs. The controlled valley is not a drainage/erosion simulation.
// @render time=0.0
// @variant DEBUG_MODE=1
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=4
const DEBUG_MODE: i32 = 0; // 0 beauty | 1 elevation | 2 normal | 3 grass/rock/snow | 4 steps
const ALPINE_SUN = normalize(vec3f(-0.65,0.42,-0.25));
const SNOW_ALTITUDE: f32 = 1.9;
const FAR_DISTANCE: f32 = 70.0;
const ALPINE_TRACE_STEPS: i32 = 320;

fn alpineValleyMask(x: f32) -> f32 { return 1.0-exp(-0.085*x*x); }

// For each axis, quintic corner weights give mean squared offset <= f*(1-f) <= 1/4.
// Unit gradients thus bound |gradientNoise| by sqrt(1/2). Six eroded octaves sum to
// at most 1.393, while |fbm| and ridgedFbm stay below 1. Round bounds outward.
fn alpineCeiling(x: f32) -> f32 { return 0.25 + 13.2 * alpineValleyMask(x); }

fn alpineMayHit(p: vec3f) -> bool {
    if (p.y > alpineCeiling(p.x)) { return false; }
    // The last four eroded octaves contribute at most sqrt(1/2) * (1/4 + ... + 1/32).
    // Reject air after two bands, before computing the 17-band terrain.
    let low = erodedFbm(p.xz * vec2f(0.30, 0.25) + vec2f(2.0, 7.0), 2);
    return p.y <= 0.25 + (7.3 + 5.58 * low) * alpineValleyMask(p.x);
}

fn alpineHeightExact(p: vec2f) -> f32 {
    let valley = alpineValleyMask(p.x);
    let peaks = 0.65+1.8*erodedFbm(p*vec2f(0.30,0.25)+vec2f(2.0,7.0),6)
                +0.35*ridgedFbm(p*0.2,4);
    let broad = 0.5+0.5*fbm2d(p*0.12,4);
    let detail = 0.06*fbm2d(p*1.8,3);
    return 0.18+(1.3+3.1*peaks+1.0*broad)*valley+detail;
}

// The terrain every ray asks for. multipass/alpine-cache replaces it with a lookup.
fn alpineHeight(p: vec2f) -> f32 { return alpineHeightExact(p); }

fn map(p: vec3f) -> vec2f {return vec2f((p.y-alpineHeight(p.xz))*0.12,1.0);}

// Coarse-to-fine heightfield intersection. Distance-proportional sampling avoids the asymptotic
// slowdown of a small globally scaled gap near the horizon; crossings are refined by bisection.
fn traceAlpine(ro: vec3f,rd: vec3f) -> vec3f {
    var t = 0.02;
    var previous = 0.0;
    for (var i = 0; i<ALPINE_TRACE_STEPS; i++) {
        let p = ro+rd*t;
        if (rd.y >= 0.0 && p.y > 13.45) { break; }
        if (alpineMayHit(p) && p.y < alpineHeight(p.xz)) {
            var lo = previous;
            var hi = t;
            for (var j = 0; j<10; j++) {
                let mid = 0.5*(lo+hi);
                let q = ro+rd*mid;
                if (q.y>alpineHeight(q.xz)) { lo = mid; } else { hi = mid; }
            }
            return vec3f(0.5*(lo+hi),1.0,f32(i));
        }
        previous = t;
        t += 0.04+0.015*t;
        if (t>FAR_DISTANCE) { break; }
    }
    return vec3f(-1.0,0.0,f32(ALPINE_TRACE_STEPS));
}

fn alpineSky(rd: vec3f) -> vec3f {
    let c = simpleSky(rd,ALPINE_SUN);
    // A broad cloud mask in sky-direction space; it is not a cloud volume.
    let cloud = smoothstep(0.1,0.5,fbm2d(rd.xz/max(rd.y+0.45,0.15)*1.2,4));
    return mix(c,vec3f(0.86,0.88,0.91),cloud*0.45*smoothstep(0.05,0.4,rd.y));
}

fn alpineRender(coord: vec2f) -> vec3f {
    let uv = (2.0*coord-frame.resolution)/frame.resolution.y;
    var ro = vec3f(0.15,2.1,10.0-0.25*frame.time);
    ro.y = max(ro.y,alpineHeight(ro.xz)+0.7);
    let rd = cameraRay(cameraMatrix(ro,vec3f(0.0,1.9,-15.0),0.0),uv,1.8);
    let hit = traceAlpine(ro,rd);
    if (DEBUG_MODE == 4) {
        return debugHeat(hit.z/f32(ALPINE_TRACE_STEPS));
    }
    if (hit.x<0.0) { return alpineSky(rd); }
    let p = ro+rd*hit.x;
    let footprint = hit.x*2.0/(frame.resolution.y*1.8);
    let n = calcNormal(p,max(0.002,footprint*0.5));
    let snow = smoothstep(SNOW_ALTITUDE-0.3,SNOW_ALTITUDE+0.4,p.y+0.22*fbm2d(p.xz*2.0,3))
              *smoothstep(0.35,0.75,n.y);
    let grass = smoothstep(0.6,0.9,n.y)*(1.0-smoothstep(1.4,2.5,p.y));
    let detailKeep = 1.0-smoothstep(0.02,0.2,footprint);
    let grain = 0.5+0.5*fbm2d(p.xz*18.0,3)*detailKeep;
    let strata = 0.5+0.5*sin(p.y*35.0+fbm2d(p.xz*3.0,3)*2.0);
    let rock = mix(vec3f(0.16,0.15,0.14),vec3f(0.32,0.29,0.25),grain)*(0.85+0.15*strata*detailKeep);
    var albedo = mix(rock,mix(vec3f(0.075,0.12,0.035),vec3f(0.16,0.20,0.065),grain),grass);
    albedo = mix(albedo,vec3f(0.78,0.84,0.9),snow);
    let shadow = softShadow(p+n*0.03,ALPINE_SUN,0.03,15.0,12.0);
    var col = shadePBR(n,-rd,ALPINE_SUN,albedo,0.8,0.0)*vec3f(3.4,3.0,2.5)*shadow;
    col += albedo*hemisphereLight(n,vec3f(0.4,0.58,0.85),vec3f(0.16,0.13,0.095));
    if (DEBUG_MODE == 1) {
        return vec3f(p.y/6.0);
    } else if (DEBUG_MODE == 2) {
        return n*0.5+0.5;
    } else if (DEBUG_MODE == 3) {
        return vec3f(grass,1.0-grass,snow);
    }
    let haze = alpineSky(normalize(vec3f(rd.x,0.04,rd.z)));
    let fog = heightFog(ro,rd,hit.x,0.011,0.18);
    return mix(col,haze,fog);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = alpineRender(fragCoord);
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(tonemapAgX(col*1.15))+ditherTPDF(fragCoord,frame.index);
    }
    fragColor = vec4f(col,1.0);
    return fragColor;
}
