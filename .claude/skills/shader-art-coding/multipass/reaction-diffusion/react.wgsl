// Gray-Scott reaction-diffusion. iChannel0 = its own last step.
// The display pass is independent of the solver. Click and drag to seed the B field.
// @knob FEED 0.018 0.06 0.001 Feed
// @knob KILL 0.045 0.07 0.001 Removal
const DIFFUSION = vec2f(0.16, 0.08);
const FEED: f32 = 0.035;
const KILL: f32 = 0.061;

fn fieldAt(pixel: vec2i, size: vec2i) -> vec2f {
    // Clamp neighbors to impose zero outward flux.
    return textureLoad(iChannel0, clamp(pixel, vec2i(0), size - 1), 0).rg;
}

fn mainImage(fragCoord: vec2f) -> vec4f {
    let p = vec2i(fragCoord);
    let size = vec2i(frame.resolution);
    let uv = fragCoord / frame.resolution;
    var chemicals: vec2f;
    if (frame.index == 0) {
        let grid = fragCoord / 21.0;
        let id = floor(grid);
        let jitter = hash32(id);
        let center = mix(vec2f(0.22), vec2f(0.78), jitter.xy);
        let seed = step(length(fract(grid) - center), 0.12 + 0.09*jitter.z);
        chemicals = mix(vec2f(1,0),vec2f(0.43,0.30+0.17*jitter.x),seed);
    } else {
        chemicals = fieldAt(p,size);
        let lap = fieldAt(p+vec2i(1,0),size) + fieldAt(p-vec2i(1,0),size)
                 + fieldAt(p+vec2i(0,1),size) + fieldAt(p-vec2i(0,1),size) - 4.0*chemicals;
        // A spatial feed gradient gives the left and right sides different pattern regimes.
        let feed = FEED + 0.016 * (uv.x - 0.5);
        let reaction = chemicals.x * chemicals.y * chemicals.y;
        chemicals += DIFFUSION*lap + vec2f(feed*(1.0-chemicals.x)-reaction,
                                           reaction-(KILL+feed)*chemicals.y);
    }
    if (frame.mouse.z > 0.0 && length(fragCoord-frame.mouse.xy)<5.0) { chemicals = vec2f(0.42,0.48); }
    return vec4f(chemicals,0.0,1.0);
}
