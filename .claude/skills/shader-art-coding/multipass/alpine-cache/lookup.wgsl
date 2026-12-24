// Image: reads the baked height with linear filtering in place of the noise.
// Exact evaluation outside the baked region keeps long camera runs continuous.
fn alpineHeight(p: vec2f) -> f32 {
    let uv = (p - CACHE_LOW) / (CACHE_HIGH - CACHE_LOW);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return alpineHeightExact(p); }
    let size = vec2f(textureDimensions(iChannel0, 0));
    return textureSampleLevel(iChannel0, iChannel0Sampler, (uv * (size - 1.0) + 0.5) / size, 0.0).r;
}

// The lookup is cheap and can span either side of the procedural bound.
fn alpineMayHit(p: vec3f) -> bool { return true; }
