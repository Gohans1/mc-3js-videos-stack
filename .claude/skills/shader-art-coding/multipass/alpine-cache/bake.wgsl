// Terrain height over the cached rectangle. Draw once into a floating-point texture and keep it.
fn mainImage(fragCoord: vec2f) -> vec4f {
    let size = vec2i(frame.resolution);
    let pixel = vec2i(fragCoord);
    let xz = mix(CACHE_LOW, CACHE_HIGH, vec2f(pixel) / max(vec2f(size - 1), vec2f(1.0)));
    return vec4f(alpineHeightExact(xz), 0.0, 0.0, 1.0);
}
