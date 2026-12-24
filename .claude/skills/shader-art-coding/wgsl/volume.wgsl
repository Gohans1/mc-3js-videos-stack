//! volume: participating media (fog, smoke, clouds, haze) and sparse volumetric transport.
//! mu = dot(rd, l): the cosine between the view ray and the direction TOWARD the light, so forward scattering peaks
//! when looking at the light.
//! Integration follows Hillaire (Frostbite, SIGGRAPH 2015/2016); cloud tricks follow Schneider (Horizon Zero Dawn, 2015);
//! null-scattering and finite-cap tracking separation follow MuTracer (volumeTracking.wgsl.ts) and Novak et al. (2014).

/// Isotropic phase function (scatters equally in all directions).
/// @use dusty fog, thick smoke interiors
fn phaseIsotropic() -> f32 { return 1.0 / (4.0 * PI); }

/// Rayleigh phase function.
/// @use sky scattering by air molecules (blue sky)
fn phaseRayleigh(mu: f32) -> f32 { return 3.0 / (16.0 * PI) * (1.0 + mu * mu); }

/// Henyey-Greenstein phase function. g in (-1, 1): > 0 forward (silver linings), < 0 backward.
/// @use clouds (g ~ 0.6-0.85), fog glow around lights, underwater light shafts
fn phaseHG(mu: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

/// Two-lobe Henyey-Greenstein: a forward lobe gF and a backward lobe gB, mixed by w (weight of the forward lobe).
/// Keeps the silver lining while clouds lit from behind the camera still show detail.
/// @use clouds, smoke lit from varying angles
fn phaseDualHG(mu: f32, gF: f32, gB: f32, w: f32) -> f32 {
    return mix(phaseHG(mu, gB), phaseHG(mu, gF), w);
}

/// Cornette-Shanks phase (a better-normalized Mie approximation). g = 0.8 for atmospheric haze.
/// @use sun halo in hazy skies, aerosols
fn phaseCornetteShanks(mu: f32, g: f32) -> f32 {
    let g2 = g * g;
    return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu)
         / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

/// Beer-Powder lighting term for clouds: 2 e^-d (1 - e^-2d), where d is optical depth toward the sun.
/// Darkens cloud edges that face the light like powdered sugar. Not energy-conserving; use it on the direct term only.
/// @use cumulus clouds, puffy smoke
fn beerPowder(d: f32) -> f32 { return 2.0 * exp(-d) * (1.0 - exp(-2.0 * d)); }

/// One energy-conserving step of volume integration. sigmaT is extinction per unit length (RGB for tinted media),
/// inScatter is in-scattered radiance at this point (including sigmaS, phase and light), ds is step length.
/// Accumulates into radiance and transmittance. At zero extinction the source contributes inScatter * ds.
/// @use any raymarched volume: clouds, smoke, fog, fire, nebulae
fn volumeStep(radiance: ptr<function, vec3f>, transmittance: ptr<function, vec3f>, sigmaT: vec3f, inScatter: vec3f, ds: f32) {
    let tau = sigmaT * ds;
    let stepT = exp(-tau);
    // (1 - exp(-x)) / x loses precision near zero. Use its Taylor limit per channel.
    let x = min(tau, vec3f(0.05));
    let thin = 1.0 + x * (x * (1.0 / 6.0 - x / 24.0) - 0.5);
    let weight = mix(thin, (1.0 - stepT) / max(tau, vec3f(0.05)), step(vec3f(0.05), tau));
    *radiance += (*transmittance) * inScatter * (ds * weight);
    *transmittance *= stepT;
}

/// Distance fog amount (0 = clear, 1 = fully fogged) for distance t.
/// @use depth cueing, haze, underwater murk
fn distanceFog(t: f32, density: f32) -> f32 { return 1.0 - exp(-t * density); }

/// Analytic height fog for density a * exp(-b * y) along the ray segment [0, t]. Thick near the ground, thin above.
/// Returns the fog amount in [0,1].
/// @use valley mist, ground fog, layered haze in landscapes
/// @see https://iquilezles.org/articles/fog/
fn heightFog(ro: vec3f, rd: vec3f, t: f32, a: f32, b: f32) -> f32 {
    if (a <= 0.0 || t <= 0.0) { return 0.0; }
    // Integrate from the denser end so the exponential in the ratio never grows.
    let rise = t * rd.y * b;
    let x = abs(rise);
    let mean = select((1.0 - exp(-x)) / x, 1.0 - x * (0.5 - x / 6.0), x < 0.01);
    let peak = a * exp(-ro.y * b - min(rise, 0.0));
    return 1.0 - exp(-peak * t * mean);
}

/// Analytic uniform slab transmission exp(-sigmaT * distance) for scalar extinction sigmaT >= 0.
/// Negative inputs are clamped to zero so homogeneous analytical baselines never exceed 1.
/// @use homogeneous fog slabs, analytical validation baselines, uniform optical segments
/// @range [0,1]
/// @see https://www.pbr-book.org/4ed/Volume_Scattering/Transmittance
fn slabTransmittance(sigmaT: f32, distance: f32) -> f32 {
    return exp(-max(sigmaT, 0.0) * max(distance, 0.0));
}

/// Clip a ray (ro, rd) to the axis-aligned box [boxMin, boxMax] and [0, tMax].
/// Returns vec2f(tEnter, tExit), or vec2f(-1.0) when the clipped interval is empty.
/// @use bounding heterogeneous density grids, clipping volumetric marches to an AABB
fn volumeBoxBounds(ro: vec3f, rd: vec3f, boxMin: vec3f, boxMax: vec3f, tMax: f32) -> vec2f {
    let center = 0.5 * (boxMin + boxMax);
    let halfExtents = max(0.5 * (boxMax - boxMin), vec3f(1e-6));
    let hit = iBox(ro - center, rd, halfExtents);
    if (hit.y < 0.0) { return vec2f(-1.0); }
    let tEnter = max(hit.x, 0.0);
    let tExit = min(hit.y, tMax);
    if (tExit <= tEnter) { return vec2f(-1.0); }
    return vec2f(tEnter, tExit);
}

/// Accumulate one deterministic quadrature step into opticalDepth and return updated transmittance exp(-opticalDepth).
/// @use deterministic fine-step quadrature reference for heterogeneous media
/// @range [0,1]
fn quadratureStep(opticalDepth: ptr<function, f32>, sigmaT: f32, ds: f32) -> f32 {
    *opticalDepth += max(sigmaT, 0.0) * max(ds, 0.0);
    return exp(-(*opticalDepth));
}

/// Exponential free-flight distance -ln(1 - u) / majorant for delta and ratio tracking in bounded media.
/// Clamps u away from 1 and majorant away from 0 to prevent NaN or division by zero.
/// @use delta tracking (Woodcock) and ratio tracking shadow transmittance
/// @see https://pbr-book.org/4ed/Volume_Scattering/Transmittance
fn deltaTrackFreeFlight(majorant: f32, u: f32) -> f32 {
    let xi = clamp(u, 0.0, 0.999999);
    return -log(max(1.0 - xi, 1e-6)) / max(majorant, 1e-6);
}

/// Ratio-tracking null-collision weight (1 - sigmaT / majorant) with explicit majorant bound checking.
/// Increments boundViolations when sigmaT exceeds majorant beyond floating-point tolerance.
/// @use ratio-tracked shadow transmission in heterogeneous grids with brick or global majorants
/// @range [0,1]
/// @see Novak et al., "Residual Ratio Tracking for Estimating Attenuation in Participating Media" (SIGGRAPH Asia 2014)
fn ratioTrackNullWeight(sigmaT: f32, majorant: f32, boundViolations: ptr<function, i32>) -> f32 {
    let maj = max(majorant, 1e-6);
    if (sigmaT > maj + 1e-5) { *boundViolations += 1; }
    return saturate(1.0 - max(sigmaT, 0.0) / maj);
}

/// Apply one ratio-tracking null-scattering event, updating transmittance, randomEvents and boundViolations.
/// @use unbiased finite-cap ratio tracking along shadow and camera segments
/// @see https://github.com/pissang/mutracer/blob/84bb2849f98906156100b7be81ca93c0515af640/src/renderer/wgsl/chunks/volumeTracking.wgsl.ts#L16
fn ratioTrackStep(transmittance: ptr<function, f32>, sigmaT: f32, majorant: f32, randomEvents: ptr<function, i32>, boundViolations: ptr<function, i32>) {
    *randomEvents += 1;
    *transmittance *= ratioTrackNullWeight(sigmaT, majorant, boundViolations);
}

/// Evaluate one delta-tracking (Woodcock) collision test against uAccept in [0,1).
/// Returns true on a real collision (scatter/absorption) and false on a null collision, while logging events and bound checks.
/// @use unbiased single-scattering free-flight sampling in heterogeneous media
/// @see https://github.com/pissang/mutracer/blob/84bb2849f98906156100b7be81ca93c0515af640/src/renderer/wgsl/chunks/volumeTracking.wgsl.ts#L1
fn deltaTrackAccept(sigmaT: f32, majorant: f32, uAccept: f32, randomEvents: ptr<function, i32>, boundViolations: ptr<function, i32>) -> bool {
    *randomEvents += 1;
    let maj = max(majorant, 1e-6);
    if (sigmaT > maj + 1e-5) { *boundViolations += 1; }
    return clamp(uAccept, 0.0, 0.999999) * maj < max(sigmaT, 0.0);
}

/// Map a 3D lattice index idx in [0, dims - 1] to a 2D texture coordinate packed with slicesPerRow z-slices per row.
/// @use packing 3D density lattices and brick majorant tables into 2D floating-point buffers
fn atlasCoord3D(idx: vec3i, dims: vec3i, slicesPerRow: i32) -> vec2i {
    let c = clamp(idx, vec3i(0), dims - 1);
    let sx = c.z % slicesPerRow;
    let sy = c.z / slicesPerRow;
    return vec2i(sx * dims.x + c.x, sy * dims.y + c.y);
}

/// Maximum of the 8 corner densities of a trilinear cell, giving its exact trilinear upper bound.
/// @use computing and verifying rigorous cell and brick majorants on trilinearly interpolated grids
fn trilinearCornerMax(c000: f32, c100: f32, c010: f32, c110: f32,
                      c001: f32, c101: f32, c011: f32, c111: f32) -> f32 {
    return max(max(max(c000, c100), max(c010, c110)),
               max(max(c001, c101), max(c011, c111)));
}

/// Sample a trilinearly interpolated scalar density field from a 2D atlas storing (cellDims + 1) lattice nodes in .r.
/// Clamping cell indices to [minCell, maxCell] keeps all 8 corners inside the brick's +1-padded sample block.
/// @use rigorous brick-bounded density reconstruction in sparse volume tracking
fn sampleTrilinearAtlasIn(atlas: texture_2d<f32>, p: vec3f, boxMin: vec3f, boxMax: vec3f, cellDims: vec3i,
                          slicesPerRow: i32, minCell: vec3i, maxCell: vec3i) -> f32 {
    let u = clamp((p - boxMin) / max(boxMax - boxMin, vec3f(1e-6)), vec3f(0.0), vec3f(1.0)) * vec3f(cellDims);
    let c = clamp(vec3i(floor(u)), minCell, maxCell);
    let f = clamp(u - vec3f(c), vec3f(0.0), vec3f(1.0));
    let sampleDims = cellDims + 1;
    let c000 = textureLoad(atlas, atlasCoord3D(c + vec3i(0, 0, 0), sampleDims, slicesPerRow), 0).r;
    let c100 = textureLoad(atlas, atlasCoord3D(c + vec3i(1, 0, 0), sampleDims, slicesPerRow), 0).r;
    let c010 = textureLoad(atlas, atlasCoord3D(c + vec3i(0, 1, 0), sampleDims, slicesPerRow), 0).r;
    let c110 = textureLoad(atlas, atlasCoord3D(c + vec3i(1, 1, 0), sampleDims, slicesPerRow), 0).r;
    let c001 = textureLoad(atlas, atlasCoord3D(c + vec3i(0, 0, 1), sampleDims, slicesPerRow), 0).r;
    let c101 = textureLoad(atlas, atlasCoord3D(c + vec3i(1, 0, 1), sampleDims, slicesPerRow), 0).r;
    let c011 = textureLoad(atlas, atlasCoord3D(c + vec3i(0, 1, 1), sampleDims, slicesPerRow), 0).r;
    let c111 = textureLoad(atlas, atlasCoord3D(c + vec3i(1, 1, 1), sampleDims, slicesPerRow), 0).r;
    let x00 = mix(c000, c100, f.x);
    let x10 = mix(c010, c110, f.x);
    let x01 = mix(c001, c101, f.x);
    let x11 = mix(c011, c111, f.x);
    return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}
fn sampleTrilinearAtlas(atlas: texture_2d<f32>, p: vec3f, boxMin: vec3f, boxMax: vec3f, cellDims: vec3i, slicesPerRow: i32) -> f32 {
    return sampleTrilinearAtlasIn(atlas, p, boxMin, boxMax, cellDims, slicesPerRow, vec3i(0), cellDims - 1);
}

/// Fetch a precomputed brick majorant stored in .r of a 2D atlas starting at row yOffset.
/// @use skipping empty bricks and choosing per-brick majorants in 3D DDA traversal
fn brickMajorantFetch(atlas: texture_2d<f32>, brick: vec3i, brickDims: vec3i, slicesPerRow: i32, yOffset: i32) -> f32 {
    return textureLoad(atlas, vec2i(0, yOffset) + atlasCoord3D(brick, brickDims, slicesPerRow), 0).r;
}

/// Initialize Amanatides-Woo 3D DDA brick traversal at ray parameter tEnter inside [boxMin, boxMax].
/// Sets the starting brick index, integer step sign, distance to next brick boundary tNext, and per-axis step tDelta.
/// @use empty-brick skipping in sparse volumetric tracking and raymarching
/// @see Amanatides and Woo, "A Fast Voxel Traversal Algorithm for Ray Tracing" (Eurographics 1987)
fn brickDdaInit(ro: vec3f, rd: vec3f, tEnter: f32, boxMin: vec3f, boxMax: vec3f, brickDims: vec3i,
                brick: ptr<function, vec3i>, stepDir: ptr<function, vec3i>, tNext: ptr<function, vec3f>, tDelta: ptr<function, vec3f>) {
    let extent = max(boxMax - boxMin, vec3f(1e-6));
    let brickSize = extent / vec3f(brickDims);
    let pStart = ro + rd * (tEnter + 1e-5);
    let g = clamp((pStart - boxMin) / brickSize, vec3f(0.0), vec3f(brickDims) - 1e-4);
    *brick = clamp(vec3i(floor(g)), vec3i(0), brickDims - 1);
    for (var a = 0; a < 3; a++) {
        let d = rd[a];
        if (abs(d) < 1e-8) {
            (*stepDir)[a] = 1;
            (*tDelta)[a] = 1e20;
            (*tNext)[a] = 1e20;
        } else if (d > 0.0) {
            (*stepDir)[a] = 1;
            let nextPlane = boxMin[a] + f32((*brick)[a] + 1) * brickSize[a];
            (*tDelta)[a] = brickSize[a] / d;
            (*tNext)[a] = max(tEnter, (nextPlane - ro[a]) / d);
        } else {
            (*stepDir)[a] = -1;
            let nextPlane = boxMin[a] + f32((*brick)[a]) * brickSize[a];
            (*tDelta)[a] = -brickSize[a] / d;
            (*tNext)[a] = max(tEnter, (nextPlane - ro[a]) / d);
        }
    }
}

/// Ray parameter t where the DDA exits the current brick.
/// @use clamping per-brick ratio tracking or quadrature to the brick exit boundary
fn brickDdaNextT(tNext: vec3f) -> f32 {
    return min(tNext.x, min(tNext.y, tNext.z));
}

/// Advance the 3D DDA state by one brick across the nearest exit plane.
/// @use stepping through sparse brick grids
fn brickDdaStep(brick: ptr<function, vec3i>, stepDir: vec3i, tNext: ptr<function, vec3f>, tDelta: vec3f) {
    if ((*tNext).x <= (*tNext).y && (*tNext).x <= (*tNext).z) {
        (*brick).x += stepDir.x;
        (*tNext).x += tDelta.x;
    } else if ((*tNext).y <= (*tNext).z) {
        (*brick).y += stepDir.y;
        (*tNext).y += tDelta.y;
    } else {
        (*brick).z += stepDir.z;
        (*tNext).z += tDelta.z;
    }
}

/// Return true if brick lies inside [0, brickDims - 1].
/// @use terminating 3D DDA brick loops cleanly
fn brickInBounds(brick: vec3i, brickDims: vec3i) -> bool {
    return all(brick >= vec3i(0)) && all(brick < brickDims);
}
