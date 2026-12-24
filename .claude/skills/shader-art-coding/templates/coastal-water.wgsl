// Coastal water: analytic finite-depth waves, refracted seabed, reflected land, exact interface Fresnel,
// RGB Beer-Lambert attenuation, scattered-light approximation, shore/crest foam, GGX glints and filtered ripples.
// Single-pass visual study, not fluid simulation: caustics are artistic; reflected waves/multiple scattering are omitted.
// @render time=5.0
// @variant QUALITY=1
// @variant QUALITY=3
// @variant DEBUG_MODE=1
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
// @variant DEBUG_MODE=6
const QUALITY: i32 = 2; // 1 interactive: sky reflection | 2 high: land reflection | 3 still: 4x AA, more waves/steps
const DEBUG_MODE: i32 = 0; // 0 beauty | 1 optical path | 2 normals | 3 foam | 4 primary steps | 5 Fresnel | 6 transmission
const WATER_AA: i32 = select(1, 4, QUALITY==3);
const WATER_WAVES: i32 = select(8, 12, QUALITY==3);
const WATER_STEPS: i32 = select(180, 240, QUALITY==3);
const COAST_SUN = normalize(vec3f(-0.35,0.62,-0.55));
const EXTINCTION = vec3f(0.42,0.085,0.045); // illustrative clear turquoise water, 1/m
const WATER_IOR: f32 = 1.333;
const WATER_FAR: f32 = 95.0;

fn coastBed(p: vec2f) -> f32 {
    let a = p-vec2f(-7.0,-8.0);
    let b = p-vec2f(7.0,-19.0);
    let c = p-vec2f(-5.0,-1.0);
    let islands = 5.7*exp(-0.055*dot(a,a))+5.0*exp(-0.07*dot(b,b))+1.1*exp(-0.15*dot(c,c));
    return -2.4+islands*(1.0+0.18*gradientNoise2d(p*0.75))+0.12*sin(p.x*1.7)*sin(p.y*1.2);
}

fn coastBedNormal(p: vec2f,eps: f32) -> vec3f {
    let d = vec2f(coastBed(p+vec2f(eps,0.0))-coastBed(p-vec2f(eps,0.0)),
                coastBed(p+vec2f(0.0,eps))-coastBed(p-vec2f(0.0,eps)))/(2.0*eps);
    return normalize(vec3f(-d.x,1.0,-d.y));
}

fn coastWaves(p: vec2f,footprint: f32) -> vec4f {
    var sum = vec4f(0.0);
    for (var i = 0; i<WATER_WAVES; i++) {
        let fi = f32(i);
        let angle = 0.7+fi*2.39996;
        let wavelength = 4.5*pow(0.69,fi);
        let amp = 0.075*pow(0.58,fi);
        // Fixed reference depth in phase avoids spatially varying frequency drifting out of phase along the shore.
        sum += waterWaveD(p+vec2f(fi*1.37,fi*0.79),frame.time,vec2f(cos(angle),sin(angle)),wavelength,amp,3.0,footprint);
    }
    return sum;
}

fn traceCoast(ro: vec3f,rd: vec3f,includeWater: bool,maxSteps: i32) -> vec2f {
    var t = 0.01;
    var previous = 0.0;
    let closing = max(0.05,abs(rd.y)+4.0*length(rd.xz));
    for (var i = 0; i<WATER_STEPS; i++) {
        if (i>=maxSteps) { break; }
        let p = ro+rd*t;
        var h = coastBed(p.xz);
        if (includeWater) {
            let geometryFootprint = 2.0*t/(frame.resolution.y*1.75*max(abs(rd.y),0.1));
            h = max(h,coastWaves(p.xz,geometryFootprint).x);
        }
        let gap = p.y-h;
        if (gap<0.0) {
            var lo = previous;
            var hi = t;
            for (var j = 0; j<10; j++) {
                let mid = 0.5*(lo+hi);
                let q = ro+rd*mid;
                var surface = coastBed(q.xz);
                if (includeWater) {
                    let fp = 2.0*mid/(frame.resolution.y*1.75*max(abs(rd.y),0.1));
                    surface = max(surface,coastWaves(q.xz,fp).x);
                }
                if (q.y>surface) { lo = mid; } else { hi = mid; }
            }
            return vec2f(0.5*(lo+hi),f32(i));
        }
        previous = t;
        t += max(gap/closing,0.012+0.008*t);
        if (t>WATER_FAR) { break; }
    }
    if (includeWater && rd.y < -0.0001) { return vec2f(max(0.01,-ro.y/rd.y),f32(maxSteps)); }
    return vec2f(-1.0,f32(maxSteps));
}

fn coastSky(rd: vec3f) -> vec3f {
    var c = mix(vec3f(0.22,0.40,0.60),vec3f(0.025,0.13,0.36),sqrt(max(rd.y,0.0)));
    let clouds = smoothstep(0.1,0.55,fbm2d(rd.xz/max(rd.y+0.4,0.15)*1.3,4));
    c = mix(c,vec3f(0.95,0.97,1.0),clouds*0.18*smoothstep(0.03,0.3,rd.y));
    return c+vec3f(9.0,8.0,6.0)*sunDisk(rd,COAST_SUN,0.012,0.002);
}

fn shadeCoastBed(p: vec3f,n: vec3f,submerged: bool,footprint: f32) -> vec3f {
    let grain = 0.5+0.5*fbm2d(p.xz*2.5,4)*(1.0-smoothstep(0.03,0.25,footprint));
    let rock = smoothstep(0.45,1.0,p.y)*(1.0-smoothstep(0.65,0.9,n.y));
    let sand = mix(vec3f(0.38,0.29,0.15),vec3f(0.7,0.59,0.37),grain);
    var albedo = mix(sand,vec3f(0.17,0.15,0.12),rock);
    let vegetation = smoothstep(1.2,2.0,p.y)*smoothstep(0.5,0.82,n.y);
    albedo = mix(albedo,vec3f(0.07,0.12,0.025),vegetation);
    var direct = vec3f(2.5,2.3,1.9)*max(dot(n,COAST_SUN),0.0);
    if (submerged) {
        direct *= beerTransmittance(EXTINCTION,max(-p.y,0.0)/COAST_SUN.y);
        let caustic = pow(max(0.0,sin(p.x*7.0+sin(p.z*4.0+frame.time)*1.3)*sin(p.z*6.0+cos(p.x*4.0-frame.time)*1.2)),9.0);
        let keep = 1.0-smoothstep(0.02,0.12,footprint);
        direct *= 1.0+caustic*keep*1.2; // projected artistic caustic pattern, not photon transport
    }
    return albedo*(direct+hemisphereLight(n,vec3f(0.35,0.43,0.5),vec3f(0.12,0.10,0.07)));
}

fn renderCoast(coord: vec2f) -> vec3f {
    let uv = (2.0*coord-frame.resolution)/frame.resolution.y;
    let ro = vec3f(0.0,3.5,7.5);
    let rd = cameraRay(cameraMatrix(ro,vec3f(-0.8,-0.1,-6.0),0.0),uv,1.75);
    let sky = coastSky(rd);
    let hit = traceCoast(ro,rd,true,WATER_STEPS);
    if (DEBUG_MODE == 4) {
        return debugHeat(hit.y/f32(WATER_STEPS));
    }
    if (hit.x<0.0) { return sky; }
    let p = ro+rd*hit.x;
    let footprint = 2.0*hit.x/(frame.resolution.y*1.75);
    let bed = coastBed(p.xz);
    var col: vec3f;
    if (bed>p.y-0.015) {
        let n = coastBedNormal(p.xz,max(footprint,0.003));
        col = shadeCoastBed(p,n,false,footprint);
    } else {
        let waves = coastWaves(p.xz,footprint/max(abs(rd.y),0.1));
        let n = normalize(vec3f(-waves.y,1.0,-waves.z));
        let v = -rd;
        let F = fresnelDielectric(max(dot(n,v),0.0),1.0,WATER_IOR);
        let refracted = refract(rd,n,1.0/WATER_IOR);
        let bottomHit = traceCoast(p-n*0.006,refracted,false,WATER_STEPS);
        let path = select(30.0, bottomHit.x, bottomHit.x>0.0);
        let bottomPoint = p-n*0.006+refracted*path;
        let bottomColor = shadeCoastBed(bottomPoint,coastBedNormal(bottomPoint.xz,0.01),true,footprint);
        let T = beerTransmittance(EXTINCTION,path);
        let body = bottomColor*T+vec3f(0.012,0.19,0.24)*(1.0-T); // approximate in-scattered body light
        let reflected = reflect(rd,n);
        var reflection = coastSky(normalize(vec3f(reflected.x,max(reflected.y,0.01),reflected.z)));
        if (QUALITY >= 2) {
            let reflectedHit = traceCoast(p+n*0.015,reflected,false,WATER_STEPS);
            if (reflectedHit.x>0.0) {
                let rp = p+n*0.015+reflected*reflectedHit.x;
                if (rp.y>0.02) { reflection = shadeCoastBed(rp,coastBedNormal(rp.xz,0.015),false,footprint); }
            }
        }
        let unresolved = smoothstep(0.02,0.18,footprint);
        let rough = mix(0.075,0.20,unresolved);
        let glint = specularGGX(n,v,COAST_SUN,rough,vec3f(0.02037))*vec3f(3.5,3.2,2.7);
        let shallow = 1.0-smoothstep(0.08,0.5,max(p.y-bed,0.0));
        let shorePulse = 0.5+0.5*sin((p.y-bed)*19.0-frame.time*1.5+fbm2d(p.xz*2.0,3)*3.0);
        var foam = shallow*smoothstep(0.25,0.7,shorePulse)*0.8;
        foam += 0.12*smoothstep(0.18,0.6,-waves.w)*(1.0-unresolved);
        foam = saturate(foam);
        col = mix(body*(1.0-F)+reflection*F+glint,vec3f(0.8,0.84,0.82),foam);
        if (DEBUG_MODE == 1) {
            return vec3f(path/12.0);
        } else if (DEBUG_MODE == 2) {
            return n*0.5+0.5;
        } else if (DEBUG_MODE == 3) {
            return vec3f(foam);
        } else if (DEBUG_MODE == 5) {
            return vec3f(F);
        } else if (DEBUG_MODE == 6) {
            return T;
        }
    }
    return mix(col,coastSky(normalize(vec3f(rd.x,0.025,rd.z))),1.0-exp(-hit.x*0.003));
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = vec3f(0.0);
    for (var i = 0; i<WATER_AA; i++) {
        var pick1: vec2f;
        if (WATER_AA>1) { pick1 = aaOffset(i); } else { pick1 = vec2f(0.0); }
        var c = renderCoast(fragCoord+pick1);
        if (DEBUG_MODE == 0) {
            c = tonemapAgX(c*1.05);
        }
        col += c/f32(WATER_AA);
    }
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(col)+ditherTPDF(fragCoord,frame.index);
    }
    fragColor = vec4f(col,1.0);
    return fragColor;
}
