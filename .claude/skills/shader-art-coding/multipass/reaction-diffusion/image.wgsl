// iChannel0 = the latest step, linear. DEBUG_MODE 3 displays the two concentrations.
// @mode 3 Concentrations U and V
const DEBUG_MODE: i32 = 0;
fn mainImage(fragCoord: vec2f) -> vec4f {
    var fragColor: vec4f;
    let uv = fragCoord/frame.resolution;
    let texel = 1.0/vec2f(textureDimensions(iChannel0,0));
    let state = textureSampleLevel(iChannel0, iChannel0Sampler, uv, 0.0).rg;
    let gx = textureSampleLevel(iChannel0, iChannel0Sampler, uv+vec2f(texel.x,0), 0.0).g-textureSampleLevel(iChannel0, iChannel0Sampler, uv-vec2f(texel.x,0), 0.0).g;
    let gy = textureSampleLevel(iChannel0, iChannel0Sampler, uv+vec2f(0,texel.y), 0.0).g-textureSampleLevel(iChannel0, iChannel0Sampler, uv-vec2f(0,texel.y), 0.0).g;
    let n = normalize(vec3f(-5.0*gx,-5.0*gy,1.0));
    let b = state.y;
    var ink = mix(vec3f(0.008,0.033,0.045),vec3f(0.013,0.36,0.34),smoothstep(0.03,0.17,b));
    ink = mix(ink,vec3f(0.98,0.49,0.16),smoothstep(0.17,0.30,b));
    ink = mix(ink,vec3f(0.93,0.79,0.48),smoothstep(0.31,0.40,b));
    let lamp = normalize(vec3f(-0.65,0.55,0.48));
    var color = ink*(0.38+1.15*max(dot(n,lamp),0.0))
              +0.45*pow(max(dot(n,normalize(lamp+vec3f(0,0,1))),0.0),24.0);
    if (DEBUG_MODE == 3) {
        color = vec3f(state,0.0);
    }
    fragColor = vec4f(linearToSrgb(tonemapNeutral(color)),1.0);
    return fragColor;
}
