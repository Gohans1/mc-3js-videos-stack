// Alpine firs drawn as bounded clusters. Subpixel branches collapse into a crown silhouette.
// @render time=2.0
// @variant DEBUG_MODE=4
// @mode 4 Branch refinement
// @knob ERROR_PX 0.2 8 0.1 Branch error (px)
// @knob WIND 0 1.8 0.05 Wind strength
const DEBUG_MODE: i32 = 0; // 4 warm = explicit boughs, blue = crown proxy
const ERROR_PX: f32 = 1.5;
const WIND: f32 = 0.55;

fn fir(p_in: vec2f,px: f32,errorPx: f32,seed: f32) -> vec2f {
    var p = p_in;
    let y = p.y;
    p.x -= currentBend(y,0.105*WIND,frame.time*0.62+seed);
    let crown = max(abs(p.x)-0.32*(1.0-y),max(-y,y-1.0));
    let trunk = max(abs(p.x)-0.029,abs(y+0.035)-0.10);
    let detail = smoothstep(ERROR_PX,2.0*ERROR_PX,errorPx);
    var d = crown;
    if (detail>0.0 && y<1.04 && y>-0.04 && abs(p.x)<0.42) {
        var bough = 1.0;
        for (var k = 0; k<6; k++) {
            let low = 0.14*f32(k);
            let h = 0.31-0.017*f32(k);
            let w = 0.32*(1.0-low);
            let u = (y-low)/h;
            let skirt = low+0.07*(1.0-abs(p.x)/max(w,0.01));
            bough = min(bough,max(abs(p.x)-w*(1.0-u),max(skirt-y,y-low-h)));
        }
        d = mix(crown,bough,detail);
    }
    return vec2f(1.0-smoothstep(-px,px,min(d,trunk)),detail);
}
fn mainImage(fragCoord: vec2f) -> vec4f {
    let uv = (2.0*fragCoord-frame.resolution)/frame.resolution.y;
    let sky = mix(vec3f(1.15,0.47,0.22),vec3f(0.14,0.28,0.50),smoothstep(-0.4,0.85,uv.y));
    let solar = uv-vec2f(-0.58,0.22);
    var col = sky+vec3f(1.2,0.72,0.3)*(exp(-4.5*length(solar))+1.0-smoothstep(0.125,0.131,length(solar)));
    let px = 2.0/frame.resolution.y;
    for (var layer = 0; layer<7; layer++) {
        let nearLevel = f32(layer)/6.0;
        let z = mix(55.0,2.8,pow(nearLevel,0.56));
        let scale = 1.5/z;
        let x = uv.x/scale+f32(layer)*16.31+frame.time*0.065;
        let id = floor(x/0.58);
        let ground = -0.05-0.77*nearLevel+0.13*sin(uv.x*(2.0+nearLevel)+f32(layer)*1.78)
                    +0.055*gradientNoise2d(vec2f(uv.x*4.0,f32(layer)));
        var forest = 1.0-smoothstep(ground-px,ground+px,uv.y);
        var refined = 0.0;
        for (var j = -1; j<=1; j++) {
            let tree = id+f32(j);
            let seed = hash32(vec2f(tree,f32(layer)));
            let height = 0.65+0.71*seed.y;
            let local = vec2f(x-(tree+0.24+0.40*seed.x)*0.58,(uv.y-ground)/scale)/height;
            let treeMask = fir(local,px/(scale*height),projectedErrorPx(0.042*height,z,1.5,frame.resolution.y),6.28*seed.z);
            forest = max(forest,treeMask.x);
            refined = max(refined,treeMask.x*treeMask.y);
        }
        var woodland = mix(vec3f(0.34,0.27,0.34),vec3f(0.012,0.042,0.053),pow(nearLevel,0.75));
        woodland += vec3f(0.10,0.055,0.045)*(1.0-nearLevel)*exp(-2.4*abs(uv.x+0.58));
        if (DEBUG_MODE == 4) {
            woodland = mix(vec3f(0.026,0.17,0.46),vec3f(0.97,0.35,0.055),refined);
        }
        col = mix(col,woodland,forest);
    }
    return vec4f(linearToSrgb(tonemapNeutral(col)),1.0);
}
