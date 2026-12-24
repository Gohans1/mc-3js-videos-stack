//! water: finite-depth wave dispersion, analytic wave derivatives, exact dielectric Fresnel and RGB attenuation.
//! Units must agree: wavelength/depth/path in meters, gravity in m/s^2, extinction in 1/m. No textures or scene state.

/// Angular frequency sqrt(g*k*tanh(k*depth)) for finite-depth gravity waves. Nonpositive inputs are clamped.
/// @use shallow coasts, ocean swell, lake waves with depth-dependent speed
/// @range nonnegative
/// @see MIT Marine Hydrodynamics lecture 20: https://ocw.mit.edu/courses/2-20-marine-hydrodynamics-13-021-spring-2005/5d48a5937971d973fd8ca90c051a83f8_lecture20.pdf
fn waterDispersion(k_in: f32, depth: f32, gravity: f32) -> f32 {
    var k = k_in;
    k = max(k,0.0);
    let e = exp(-2.0*k*max(depth,0.0));
    return sqrt(max(gravity,0.0)*k*(1.0-e)/(1.0+e));
}

/// One sinusoidal wave: vec4f(height, dh/dx, dh/dz, Laplacian). Direction is normalized internally; zero uses +X.
/// wavelength > 0, amplitude in meters. footprint filters waves below 2-6 pixels; derivatives hold it constant.
/// @use analytic water normals, layered swell/chop, curvature foam, finite-depth lake and coastal waves
/// @see Mark Finch, GPU Gems chapter 1, "Effective Water Simulation from Physical Models"
fn waterWaveD(xz: vec2f, time: f32, direction: vec2f, wavelength: f32, amplitude: f32, depth: f32, footprint: f32) -> vec4f {
    let dl = length(direction);
    let dir = select(vec2f(1.0,0.0), direction/dl, dl>0.000001);
    let lengthM = max(wavelength,0.0001);
    let k = TAU/lengthM;
    let keep = smoothstep(2.0,6.0,lengthM/max(footprint,0.000001));
    let phase = k*dot(dir,xz)-waterDispersion(k,depth,9.81)*time;
    let h = amplitude*keep*sin(phase);
    return vec4f(h, amplitude*keep*k*cos(phase)*dir, -k*k*h);
}

/// Exact unpolarized dielectric Fresnel for a positive incident cosine and positive refractive indices.
/// Returns 1 for total internal reflection. Caller chooses etaIncident/etaTransmitted for the ray's side.
/// @use air-water interfaces (1.0,1.333), underwater views (1.333,1.0), glass
/// @range [0,1]
/// @see https://www.pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission
fn fresnelDielectric(cosIncident: f32, etaIncident: f32, etaTransmitted: f32) -> f32 {
    let ci = saturate(abs(cosIncident));
    let ei = max(etaIncident,0.000001);
    let et = max(etaTransmitted,0.000001);
    if (abs(ei-et)<0.0000001) { return 0.0; }
    let sinT2 = (ei*ei)/(et*et)*max(0.0,1.0-ci*ci);
    if (sinT2>=1.0) { return 1.0; }
    let ct = sqrt(max(0.0,1.0-sinT2));
    let rs = (ei*ci-et*ct)/max(ei*ci+et*ct,0.000001);
    let rp = (et*ci-ei*ct)/max(et*ci+ei*ct,0.000001);
    return saturate(0.5*(rs*rs+rp*rp));
}

/// Beer-Lambert RGB transmittance exp(-extinction*pathLength). Negative extinction/path is clamped to zero.
/// Use the refracted optical path, not vertical water depth. Attenuation alone does not add scattered light.
/// @use depth-colored water, underwater visibility, tinted glass, homogeneous fog
/// @range [0,1]
/// @see https://www.pbr-book.org/4ed/Volume_Scattering/Transmittance
fn beerTransmittance(extinction: vec3f, pathLength: f32) -> vec3f {
    return exp(-max(extinction,vec3f(0.0))*max(pathLength,0.0));
}

/// Displace a rooted blade along the horizontal current, with zero offset and slope at its base.
/// heightFraction is zero at the root and one at the tip. Amplitude uses world units; phase uses radians.
/// @use kelp forests, sea grass, wind moving through reeds
/// @see Original two-frequency bending profile.
fn currentBend(heightFraction: f32, amplitude: f32, phase: f32) -> f32 {
    let h = saturate(heightFraction);
    return amplitude * h * h * (0.72 * sin(phase - 2.4*h) + 0.28 * sin(1.7*phase + 3.1*h));
}

/// Procedural caustic filaments on a receiving surface. Footprint is measured in input pattern units.
/// @use rippled sand, submerged timbers, shallow pools, shafts meeting the floor
/// @see Original crossed sine-field pattern. Unresolved bands fade to their average coverage.
fn causticLace(p: vec2f, time: f32, footprint: f32) -> f32 {
    let q =p+0.22*vec2f(sin(1.7*p.y+time),cos(1.3*p.x-0.7*time));
    let f =sin(2.9*q.x+q.y)+0.80*sin(2.6*q.y-1.2*q.x);
    let width =clamp(2.0*footprint,0.015,0.30);
    let line =1.0-smoothstep(0.055,0.055+width,abs(f));
    return mix(line,0.085,smoothstep(0.08,0.32,footprint));
}

/// Analytic C2-smooth tidal channel cross-section: returns vec2f(elevation, dh/ddist) for unsigned distance dist
/// from the channel centerline. Flat at bedDepth inside floorWidth and bankHeight beyond halfWidth, with zero
/// first and second derivatives at both endpoints for seam-free tile joins.
/// @use salt-marsh creeks, rivers, canals, levee cross-sections, connected WFC terrain tiles
fn channelCrossSection(dist: f32, floorWidth: f32, halfWidth: f32, bedDepth: f32, bankHeight: f32) -> vec2f {
    let fw = max(floorWidth, 0.0);
    let span = max(halfWidth - fw, 1e-4);
    let d = abs(dist);
    if (d <= fw) { return vec2f(bedDepth, 0.0); }
    if (d >= fw + span) { return vec2f(bankHeight, 0.0); }
    let t = (d - fw) / span;
    let s = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let ds = 30.0 * t * t * (t - 1.0) * (t - 1.0);
    return vec2f(mix(bedDepth, bankHeight, s), (bankHeight - bedDepth) * ds / span);
}

/// Shoreline-hugging wave ripples and foam mask from top-down shore distance (>= 0 in water) and water depth.
/// Returns vec2f(rippleOffset, foamMask). Vanishes on dry land (waterDepth <= 0) and attenuates subpixel bands.
/// @use estuary shorelines, salt-marsh banks, shallow coastal wave masks
/// @range foamMask in [0,1]
/// @see Felix Turner, hex-map-wfc WavesMask concept (original analytic formulation)
fn shorelineWaveMask(shoreDist: f32, waterDepth: f32, time: f32, wavelength: f32, footprint: f32) -> vec2f {
    if (waterDepth <= 0.0) { return vec2f(0.0); }
    let wl = max(wavelength, 0.05);
    let dist = max(shoreDist, 0.0);
    let keep = smoothstep(2.0, 6.0, wl / max(footprint, 1e-5));
    let shoreBand = exp(-dist / (2.5 * wl)) * smoothstep(0.0, 0.06, waterDepth);
    let phase = TAU * dist / wl + time * waterDispersion(TAU / wl, max(waterDepth, 0.05), 9.81);
    let ripple = 0.018 * shoreBand * keep * sin(phase);
    let crest = smoothstep(0.25, 0.92, 0.5 + 0.5 * sin(phase));
    let shallow = 1.0 - smoothstep(0.02, 0.34, waterDepth);
    let foam = saturate(shoreBand * (0.45 * shallow + 0.55 * crest * keep * exp(-dist / (1.4 * wl))));
    return vec2f(ripple, foam);
}
