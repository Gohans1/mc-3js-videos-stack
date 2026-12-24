//! architecture: stable building parameters and filtered facade fields. These are massing/material helpers,
//! not a mesh generator or a full shape-grammar engine. Keep the generated footprint inside its parcel.

/// Stable building profile: vec4f(height, half-width, half-depth, roof style 0/1/2) from an integer parcel ID.
/// Height and half-width ranges are ordered, positive world-space values. The same ID always gives the same profile.
/// @use city blocks, towers, deterministic chunk generation, architectural massing
/// @see Mueller et al., "Procedural Modeling of Buildings", SIGGRAPH 2006 (hierarchical massing principle)
fn buildingProfile(parcel: vec2f, heightRange: vec2f, halfWidthRange: vec2f) -> vec4f {
    let h = hash32(parcel);
    return vec4f(mix(heightRange.x,heightRange.y,h.x*h.x),
                mix(halfWidthRange.x,halfWidthRange.y,h.y),
                mix(halfWidthRange.x,halfWidthRange.y,h.z),
                floor(3.0*hash12(parcel+vec2f(83.0,19.0))));
}

/// Box-filtered rectangular windows centered on integer facade coordinates. fill is the opening fraction per
/// cell in [0,1]; footprint is the pixel's width/height in cell units. At large footprints it converges to fill.x*fill.y.
/// @use distant city facades, office windows, floor bands, architectural grids without moire
/// @range [0,1]
/// @see https://iquilezles.org/articles/filterableprocedurals/ (integrate a periodic pattern over a footprint)
fn facadeWindowMask(uv: vec2f, fill_in: vec2f, footprint: vec2f) -> f32 {
    var fill = fill_in;
    fill = saturate(fill);
    let w = max(footprint,vec2f(0.0001));
    let a = uv + 0.5*fill + 0.5*w;
    let b = uv + 0.5*fill - 0.5*w;
    let ia = floor(a)*fill + min(fract(a),fill);
    let ib = floor(b)*fill + min(fract(b),fill);
    let coverage = saturate((ia-ib)/w);
    return coverage.x*coverage.y;
}
