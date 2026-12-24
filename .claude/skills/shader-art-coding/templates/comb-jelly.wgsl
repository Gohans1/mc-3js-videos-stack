// Transparent sea gooseberry study. Two visible interfaces and eight longitudinal ciliary rows.
// @render time=2.5
// @variant DEBUG_MODE=3
// @mode 3 Front / rear / thickness
// @knob KEY_LIGHT 0 2 0.02 Side light
// @knob BEAT_SPEED 0 6 0.1 Comb beat
const DEBUG_MODE: i32 = 0; // 3 front and back rows and optical thickness
const RADII = vec3f(0.56,0.77,0.50);
const KEY_LIGHT: f32 = 1.0;
const BEAT_SPEED: f32 = 2.6;
const PLATES: f32 = 32.0;

fn waterField(p: vec2f) -> vec3f {
    var water = mix(vec3f(0.002,0.010,0.028),vec3f(0.011,0.086,0.095),exp(-1.7*length(p-vec2f(-0.7,0.65))));
    for (var layer = 0; layer<3; layer++) {
        let q = p*(8.0+f32(layer)*6.0)+vec2f(f32(layer)*4.3,0.035*frame.time);
        let id = floor(q);
        let h = hash32(id);
        let d = length(fract(q)-mix(vec2f(0.1),vec2f(0.9),h.xy));
        water += vec3f(0.10,0.24,0.25)*step(0.80,h.z)*exp(-d*d*(180.0+200.0*h.z));
    }
    return water;
}

fn combSurface(unitPos: vec3f,px: f32) -> vec4f {
    let lat = asin(clamp(unitPos.y,-1.0,1.0));
    let lon = atan2(unitPos.z,unitPos.x);
    let tracks = lon*8.0/TAU+0.15*sin(2.0*lat);
    let crossRow = abs(fract(tracks+0.5)-0.5)*max(0.12,cos(lat));
    let row = 1.0-smoothstep(0.022,0.055+px,crossRow);
    let beat = lat*8.0-frame.time*BEAT_SPEED+0.55*cos(lon);
    let phase = lat*PLATES/PI+0.18*sin(beat);
    var plate = 0.5+0.5*cos(TAU*phase);
    plate = mix(0.5,plate,1.0-smoothstep(0.22,0.5,px*PLATES/max(0.12,cos(lat))));
    let gate = 1.0-smoothstep(1.03,1.38,abs(lat));
    let spectrum = 0.5+0.5*cos(beat+vec3f(0.0,2.1,4.2)+1.3*sin(lon));
    let n = normalize(unitPos/RADII);
    let lamp = 0.16+0.84*max(dot(n,normalize(vec3f(-0.55,0.65,0.65))),0.0);
    let strength = KEY_LIGHT*gate*row*plate*lamp;
    return vec4f((0.09+spectrum*spectrum)*strength*2.5,strength);
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let px = 2.0/frame.resolution.y;
    let q = rot2(-0.35)*(uv-vec2f(0.03,0.12+0.035*sin(frame.time*0.5)));
    var col = waterField(uv);
    // Two trailing tentacles with fine lateral branches. Draw behind the transparent body.
    for (var i = 0; i<2; i++) {
        let side = select(1.0, -1.0, i==0);
        let along = max(-q.y-0.24,0.0);
        let x = side*(0.22+0.18*along)+0.12*sin(5.0*along+frame.time*0.6+side)*along;
        let dist = abs(q.x-x);
        let stem = 1.0-smoothstep(0.002,0.003+px,dist);
        let twig = abs(fract(along*27.0+(q.x-x)*side*16.0)-0.5);
        let fringe = (1.0-smoothstep(0.03,0.15,twig))*(1.0-smoothstep(0.0,0.07,dist));
        col += vec3f(0.12,0.34,0.34)*(stem+0.42*fringe)*smoothstep(0.0,0.07,along);
    }
    var ro = vec3f(q,2.0);
    var rd = vec3f(0,0,-1);
    let lanes1 = rot2(0.21)*ro.xz;
    ro = vec3f(lanes1.x, ro.y, lanes1.y);
    let lanes2 = rot2(0.21)*rd.xz;
    rd = vec3f(lanes2.x, rd.y, lanes2.y);
    let angle = 0.38+0.14*sin(0.4*frame.time);
    ro = vec3f(ro.x, rot2(angle)*ro.yz);
    rd = vec3f(rd.x, rot2(angle)*rd.yz);
    let hit = iEllipsoid(ro,rd,RADII);
    if (hit.y>0.0) {
        let front = (ro+rd*hit.x)/RADII;
        let back = (ro+rd*hit.y)/RADII;
        let n = normalize(front/RADII);
        let path = hit.y-hit.x;
        let rim = pow(1.0-saturate(dot(n,-rd)),2.2);
        let nearRows = combSurface(front,px);
        let farRows = combSurface(back,px);
        let transmission = exp(-path*vec3f(0.16,0.10,0.085));
        let refracted = waterField(uv-0.014*n.xy*path);
        col = mix(col,refracted,0.67)*transmission+farRows.rgb*transmission*0.38+nearRows.rgb;
        let gut = exp(-55.0*abs(q.x-0.035*sin(q.y*7.0)))*(1.0-smoothstep(0.12,0.58,abs(q.y)));
        col += vec3f(0.23,0.095,0.055)*gut+vec3f(0.012,0.082,0.081)*path;
        col += vec3f(0.20,0.57,0.53)*rim;
        if (DEBUG_MODE == 3) {
            col = vec3f(nearRows.a,farRows.a,path*0.6);
        }
    }
    return vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
}
