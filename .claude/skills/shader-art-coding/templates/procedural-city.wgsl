// Parcel -> mass -> setback -> roof -> facade. Original texture-free city at blue hour.
// 3x3 neighbor checks plus an unvisited-cell distance cap prevent taller remote blocks being skipped.
// Windows are filtered material fields; their emission is illustrative, not global illumination.
// @render time=4.0
// @variant DEBUG_MODE=2
// @variant DEBUG_MODE=3
// @variant DEBUG_MODE=4
// @variant DEBUG_MODE=5
const DEBUG_MODE: i32 = 0; // 0 beauty | 2 normals | 3 parcel IDs | 4 steps | 5 window mask
const PARCEL: f32 = 3.6;
const CITY_SUN = normalize(vec3f(-0.6,0.6,0.4));
const AA: i32 = 1; // set 4 for stills

fn cityProfile(id: vec2f) -> vec4f {
    var b = buildingProfile(id,vec2f(2.8,13.0),vec2f(0.75,1.13));
    if (length(id)<0.5) { b = vec4f(18.0,1.15,1.15,2.0); }
    return b;
}

fn map(p: vec3f) -> vec2f {
    let id = domRepeatId2d(p.xz,vec2f(PARCEL));
    let local = p.xz-id*PARCEL;
    var res = vec2f(p.y,0.0);
    for (var z = -1; z<=1; z++) { for (var x = -1; x<=1; x++) {
        let cell = id+vec2f(f32(x),f32(z));
        let b = cityProfile(cell);
        let q = p-vec3f(cell.x*PARCEL,0.0,cell.y*PARCEL);
        let body = sdRoundBox(q-vec3f(0.0,b.x*0.38,0.0),vec3f(b.y,b.x*0.38,b.z)-0.035,0.035);
        let upper = sdRoundBox(q-vec3f(0.0,b.x*0.83,0.0),vec3f(b.y*0.72,b.x*0.17,b.z*0.72)-0.025,0.025);
        let podium = sdBox(q-vec3f(0.0,0.35,0.0),vec3f(b.y+0.15,0.35,b.z+0.15));
        var d = min(podium,min(body,upper));
        if (b.w>0.5) { d = min(d,sdBox(q-vec3f(0.0,b.x+0.22,0.0),vec3f(b.y*0.45,0.22,b.z*0.5))); }
        if (b.w>1.5) { d = min(d,sdCapsule(q,vec3f(0.0,b.x,0.0),vec3f(0.0,b.x+1.1,0.0),0.035)); }
        if (d<res.x) { res = vec2f(d,1.0); }
    } }
    let unvisited = min(1.5*PARCEL-abs(local.x),1.5*PARCEL-abs(local.y));
    res.x = min(res.x,unvisited);
    return res;
}

fn citySky(rd: vec3f) -> vec3f {
    let h = smoothstep(-0.12,0.7,rd.y);
    var c = mix(vec3f(0.10,0.12,0.19),vec3f(0.012,0.028,0.07),h);
    c += vec3f(0.12,0.055,0.025)*pow(max(dot(rd,CITY_SUN),0.0),12.0);
    return c;
}

fn renderCity(coord: vec2f) -> vec3f {
    let uv = (2.0*coord-frame.resolution)/frame.resolution.y;
    let orbit = 0.5+0.035*frame.time;
    let ro = vec3f(32.0*sin(orbit),17.0,32.0*cos(orbit));
    let rd = cameraRay(cameraMatrix(ro,vec3f(0.0,6.0,0.0),0.0),uv,1.85);
    let sky = citySky(rd);
    let hit = raymarch(ro,rd,0.05,110.0,0.95);
    if (DEBUG_MODE == 4) {
        return debugHeat(hit.z/256.0);
    }
    if (hit.x<0.0) { return sky; }
    let p = ro+rd*hit.x;
    let n = calcNormal(p,max(0.001,hit.x*0.00015));
    let id = domRepeatId2d(p.xz,vec2f(PARCEL));
    let b = cityProfile(id);
    let variation = hash12(id);
    var fp = 2.0*hit.x/(frame.resolution.y*1.85);
    fp /= max(abs(dot(n,rd)),0.15);
    var albedo = mix(vec3f(0.16,0.19,0.21),vec3f(0.32,0.29,0.25),variation);
    var windows = 0.0;
    var emission = vec3f(0.0);
    if (hit.y>0.5 && n.y<0.6) {
        let facade = vec2f(select(p.x, p.z, abs(n.x)>abs(n.z)),p.y);
        let grid = facade/vec2f(0.30,0.43);
        windows = facadeWindowMask(grid,vec2f(0.62,0.65),vec2f(fp*3.8,fp*2.5));
        var occupied = step(0.42,hash13(vec3f(floor(grid+0.5),variation*100.0)));
        let keep = 1.0-smoothstep(0.3,1.2,fp/0.30);
        occupied = mix(0.58,occupied,keep);
        let glass = vec3f(0.018,0.035,0.055)+citySky(reflect(rd,n))*0.3;
        albedo = mix(albedo,glass,windows);
        emission = windows*occupied*mix(vec3f(0.6,0.22,0.055),vec3f(1.2,0.74,0.33),variation)*0.8;
    } else if (hit.y<0.5) {
        albedo = vec3f(0.045,0.05,0.06);
        let streets = abs(domRepeat2d(p.xz,vec2f(PARCEL)));
        let marking = (1.0-smoothstep(0.025,0.025+fp,abs(streets.x-PARCEL*0.5)))
                     *filteredStripes(p.z*1.3,fp*1.3);
        albedo = mix(albedo,vec3f(0.42,0.32,0.13),marking);
    }
    let ao = calcAO(p,n,0.18);
    let shadow = softShadow(p+n*0.015,CITY_SUN,0.02,20.0,10.0);
    var col = shadePBR(n,-rd,CITY_SUN,albedo,0.4,0.15)*vec3f(0.9,0.75,0.6)*shadow;
    col += albedo*hemisphereLight(n,vec3f(0.30,0.43,0.66),vec3f(0.07,0.065,0.055))*ao;
    col += emission;
    if (DEBUG_MODE == 2) {
        return n*0.5+0.5;
    } else if (DEBUG_MODE == 3) {
        return hash33(vec3f(id,0.0));
    } else if (DEBUG_MODE == 5) {
        return vec3f(windows);
    }
    let haze = heightFog(ro,rd,hit.x,0.006,0.055);
    return mix(col,citySky(normalize(vec3f(rd.x,0.06,rd.z))),haze);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    var col = vec3f(0.0);
    for (var i = 0; i<AA; i++) {
        var pick1: vec2f;
        if (AA>1) { pick1 = aaOffset(i); } else { pick1 = vec2f(0.0); }
        var sampleColor = renderCity(fragCoord+pick1);
        if (DEBUG_MODE == 0) {
            sampleColor = tonemapAgX(sampleColor*1.05);
        }
        col += sampleColor/f32(AA);
    }
    if (DEBUG_MODE == 0) {
        col = linearToSrgb(col)+ditherTPDF(fragCoord,frame.index);
    }
    fragColor = vec4f(col,1.0);
    return fragColor;
}
