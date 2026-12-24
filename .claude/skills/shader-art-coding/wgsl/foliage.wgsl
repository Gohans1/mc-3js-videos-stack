//! foliage: rest-pose wind deformation, world-anchored toroidal contact field, and LOD ground-cover shading.
//! Original MIT implementation; inspired techniques cited in @see.

/// Harmonic transfer response of a damped spring at frequency ratio n / 3.35.
/// @use periodic wind gust modeling inside foliageWindGust
fn foliageSpringHarmonic(phase: f32, n: f32) -> f32 {
    let ratio = n / 3.35;
    let realPart = 1.0 - ratio * ratio;
    let loss = 2.0 * 0.24 * ratio;
    return (realPart * cos(n * phase) + loss * sin(n * phase))
         / (realPart * realPart + loss * loss);
}

/// Orthonormal bending frame whose Z column points along axis and Y column aligns with the transverse part of bendDir.
/// Falls back cleanly when bendDir is zero or parallel to axis.
/// @use anchoring grass blades, stems, kelp and trees before wind/contact deformation
/// @see https://github.com/gokayfem/glsl-studies/blob/main/common/wind.glsl
fn foliageWindFrame(axis: vec3f, bendDir: vec3f) -> mat3x3f {
    let axisLen = length(axis);
    let z = select(vec3f(0.0, 0.0, 1.0), axis / axisLen, axisLen > 1e-6);
    var y = bendDir - z * dot(bendDir, z);
    let bendLen2 = dot(bendDir, bendDir);
    if (dot(y, y) <= 1e-10 * max(bendLen2, 1e-10)) {
        let ref_ = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(z.y) < 0.9);
        y = ref_ - z * dot(ref_, z);
    }
    y = normalize(y);
    return mat3x3f(cross(y, z), y, z);
}

/// Periodic wind gust response: vec3f(dimensionless bend, axial roll radians, dimensionless edge flutter).
/// intensity in [0,1], period in seconds. Returns zero when period <= 0 or intensity <= 0.
/// @use swaying grass meadows, reeds, foliage canopies
/// @see https://github.com/gokayfem/glsl-studies/blob/main/common/wind.glsl
fn foliageWindGust(seconds: f32, period: f32, intensity: f32, flutterPhase: f32) -> vec3f {
    let strength = saturate(intensity);
    if (strength <= 0.0 || period <= 0.0) { return vec3f(0.0); }
    let phase = TAU * (floorMod(seconds, period) / period);
    var gust = 0.5 - 0.5 * cos(phase);
    gust *= gust;
    gust *= gust;
    let bend = (35.0 - 56.0 * foliageSpringHarmonic(phase, 1.0)
                + 28.0 * foliageSpringHarmonic(phase, 2.0)
                - 8.0 * foliageSpringHarmonic(phase, 3.0)
                + foliageSpringHarmonic(phase, 4.0)) / 128.0;
    let load = strength * gust;
    let flutter = smoothstep(0.18, 0.76, load);
    return vec3f(strength * bend,
                0.16 * load + 0.43 * flutter * sin(8.0 * phase + flutterPhase - 0.55),
                flutter * sin(8.0 * phase + flutterPhase - 1.18));
}

/// Feed contact displacement and trample weight into a rest-pose wind vector.
/// Damps ambient wind sway and twist under heavy contact and adds the contact push.
/// Returns vec4f(combinedDispXZ, dampedRoll, flatten in [0,1]).
/// @use combining wind gusts with persistent character/probe contact trails
fn foliageCombineWindContact(windBendXZ: vec2f, windRoll: f32, contactDispXZ: vec2f, contactWeight: f32) -> vec4f {
    let w = saturate(contactWeight);
    let totalXZ = windBendXZ * (1.0 - 0.75 * w) + contactDispXZ;
    let roll = windRoll * (1.0 - 0.80 * w);
    return vec4f(totalXZ, roll, w);
}

/// Deform a rest-pose point along frame[2] over [0, span] with tip bend pose.x, twist pose.y, and vertical flatten [0,1].
/// Coordinates behind the anchor (local z <= 0) stay fixed. Exact inverse is foliageRestPoint.
/// @use bending grass blades, leaves and stems from wind and contact trails
/// @see https://github.com/gokayfem/glsl-studies/blob/main/common/wind.glsl
fn foliageDeformPoint(point: vec3f, anchor: vec3f, frame_: mat3x3f, span: f32, pose: vec2f, flatten: f32) -> vec3f {
    let scaleZ = 1.0 - 0.42 * saturate(flatten);
    if (span <= 0.0 || (all(pose == vec2f(0.0)) && scaleZ == 1.0)) { return point; }
    var p = transpose(frame_) * (point - anchor);
    if (p.z <= 0.0) { return point; }
    let s = smoothstep(0.0, span, p.z);
    if (pose.y != 0.0) { p = vec3f(rot2(pose.y * s) * p.xy, p.z); }
    p = vec3f(p.xy + vec2f(0.0, pose.x * s), p.z);
    p.z *= scaleZ;
    return anchor + frame_ * p;
}

/// Apply the inverse-transpose Jacobian of foliageDeformPoint to a unit rest-pose normal.
/// Pass the undeformed point and its unit normal in the same coordinate space as anchor and frame.
/// @use smooth shading on wind- and contact-bent grass blades
fn foliageDeformNormal(point: vec3f, normal: vec3f, anchor: vec3f, frame_: mat3x3f, span: f32, pose: vec2f, flatten: f32) -> vec3f {
    let scaleZ = 1.0 - 0.42 * saturate(flatten);
    if (span <= 0.0 || (all(pose == vec2f(0.0)) && scaleZ == 1.0)) { return normal; }
    let p = transpose(frame_) * (point - anchor);
    if (p.z <= 0.0) { return normal; }
    let u = saturate(p.z / span);
    let slope = 6.0 * u * (1.0 - u) / span;
    let angle = pose.y * smoothstep(0.0, span, p.z);
    var radial: vec2f;
    if (pose.y != 0.0) { radial = rot2(angle) * p.xy; } else { radial = p.xy; }
    let shear = slope * (pose.y * vec2f(-radial.y, radial.x) + vec2f(0.0, pose.x));
    var n = transpose(frame_) * normal;
    if (pose.y != 0.0) { n = vec3f(rot2(angle) * n.xy, n.z); }
    n.z = (n.z - dot(n.xy, shear)) / scaleZ;
    return normalize(frame_ * n);
}

/// Recover the rest-pose point corresponding to a deformed point from foliageDeformPoint.
/// @use raymarching implicit foliage SDFs deformed by wind and contact fields
fn foliageRestPoint(point: vec3f, anchor: vec3f, frame_: mat3x3f, span: f32, pose: vec2f, flatten: f32) -> vec3f {
    let scaleZ = 1.0 - 0.42 * saturate(flatten);
    if (span <= 0.0 || (all(pose == vec2f(0.0)) && scaleZ == 1.0)) { return point; }
    var p = transpose(frame_) * (point - anchor);
    if (p.z <= 0.0) { return point; }
    p.z /= scaleZ;
    let s = smoothstep(0.0, span, p.z);
    p = vec3f(rot2(-pose.y * s) * (p.xy - vec2f(0.0, pose.x * s)), p.z);
    return anchor + frame_ * p;
}

/// Conservative sphere-tracing step scale for an SDF evaluated at foliageRestPoint.
/// queryRadius bounds transverse distance from the anchor axis inside the marched volume.
/// @use preventing overstepping when raymarching wind- and contact-bent foliage
fn foliageMarchScale(queryRadius: f32, span: f32, pose: vec2f, flatten: f32) -> f32 {
    if (span <= 0.0) { return 1.0; }
    let scaleZ = 1.0 - 0.42 * saturate(flatten);
    let shear = (1.5 / span) * (abs(pose.x) + abs(pose.y) * (max(0.0, queryRadius) + abs(pose.x)));
    let lip = 0.5 * (shear + sqrt(4.0 / (scaleZ * scaleZ) + shear * shear));
    return min(1.0, 1.0 / max(lip, 1.0));
}

/// Wrap an arbitrary signed world cell index into toroidal texture coordinates [0, dim - 1].
/// WGSL's integer % keeps the sign of the left side, so negative cells need this.
/// @use world-anchored scrollable grass contact grids and toroidal caches
fn foliageToroidalTexel(cell: vec2i, dim: vec2i) -> vec2i {
    let safeDim = max(dim, vec2i(1));
    let q = vec2i(floor(vec2f(cell) / vec2f(safeDim)));
    var r = cell - q * safeDim;
    if (r.x < 0) { r.x += safeDim.x; }
    if (r.x >= safeDim.x) { r.x -= safeDim.x; }
    if (r.y < 0) { r.y += safeDim.y; }
    if (r.y >= safeDim.y) { r.y -= safeDim.y; }
    return r;
}

/// Map a toroidal texel [0, dim - 1] back to its unique active world cell inside [originCell, originCell + dim - 1].
/// @use Buffer A update passes for world-anchored toroidal contact fields
fn foliageCellToWorld(texel: vec2i, originCell: vec2i, dim: vec2i) -> vec2i {
    return originCell + foliageToroidalTexel(texel - originCell, dim);
}

/// Test whether worldCell lies inside the active grid window [originCell, originCell + dim).
/// Returns false for newly exposed rows/cols after scroll or all cells after a teleport.
/// @use clearing newly exposed toroidal cells and preventing out-of-bounds wrap sampling
fn foliageCellInWindow(worldCell: vec2i, originCell: vec2i, dim: vec2i) -> bool {
    return all(worldCell >= originCell)
        && all(worldCell < originCell + dim);
}

/// Pack 2D velocity in [-maxSpeed, maxSpeed] into a float32-exact integer (0.0 encodes zero velocity).
/// Uses 2x11-bit quantization so cleared vec4f(0.0) texels decode directly to (0.0, 0.0).
/// @use storing 2D contact velocity alongside displacement and weight in one RGBA32F buffer
fn foliagePackVelocity(vel: vec2f, maxSpeed: f32) -> f32 {
    let s = max(maxSpeed, 1e-4);
    let n = clamp(vel / s, vec2f(-1.0), vec2f(1.0)) * 0.5 + 0.5;
    let q = vec2i(clamp(floor(n * 2046.0 + 0.5), vec2f(0.0), vec2f(2046.0)));
    return f32((q.x - 1023) * 2048 + (q.y - 1023));
}

/// Unpack a 2D velocity encoded by foliagePackVelocity.
/// @use reading previous velocity in a toroidal contact field simulation pass
fn foliageUnpackVelocity(packed: f32, maxSpeed: f32) -> vec2f {
    let s = max(maxSpeed, 1e-4);
    let shifted = clamp(floor(packed + 0.5) + 2096127.0, 0.0, 4192254.0);
    let qx = floor(shifted / 2048.0);
    let qy = shifted - qx * 2048.0;
    let n = vec2f(qx, qy) / 2046.0;
    return (n * 2.0 - 1.0) * s;
}

/// Advance one fixed timestep of the grass contact field using exact analytical critically damped recovery.
/// prevState stores (disp.x, disp.z, contactWeight, packedVel). Returns updated vec4 state.
/// @use fixed-timestep Buffer A simulation of trampled grass trails with smooth overshoot-free recovery
/// @see SamG-Coder/BakedVoxelLighting (toroidal contact grid, weight and critically damped recovery)
fn foliageContactStep(prevState: vec4f, pushDisp: vec2f, pushWeight: f32, contactMask: f32,
                      dt: f32, omega: f32, weightDecay: f32, maxDisp: f32, maxSpeed: f32) -> vec4f {
    let m = saturate(contactMask);
    let safeDt = max(dt, 0.0);
    let w = max(omega, 0.0);
    var disp = prevState.rg;
    var vel = foliageUnpackVelocity(prevState.a, maxSpeed);
    var weight = saturate(prevState.b);

    let e = exp(-w * safeDt);
    let j = vel + w * disp;
    disp = e * (disp + j * safeDt);
    vel = e * (vel - j * w * safeDt);
    weight *= exp(-max(weightDecay, 0.0) * safeDt);

    if (m > 0.0) {
        var targetDisp = pushDisp;
        let tLen = length(targetDisp);
        if (tLen > maxDisp && tLen > 1e-6) { targetDisp *= maxDisp / tLen; }
        let delta = targetDisp - disp;
        disp = mix(disp, targetDisp, saturate(m * 0.85));
        let impulseVel = delta / max(safeDt, 1e-3) * 0.22;
        vel = mix(vel, impulseVel, saturate(m * 0.45));
        weight = max(weight, saturate(pushWeight));
    }

    let dLen = length(disp);
    if (dLen > maxDisp && dLen > 1e-6) { disp *= maxDisp / dLen; }
    let vLen = length(vel);
    if (vLen > maxSpeed && vLen > 1e-6) { vel *= maxSpeed / vLen; }
    return vec4f(disp, saturate(weight), foliagePackVelocity(vel, maxSpeed));
}

/// Bilinearly sample the world-anchored toroidal contact field at worldXZ via textureLoad.
/// Returns vec3f(disp.x, disp.z, contactWeight), faded at window borders and zero outside the active grid.
/// @use shared lookup by both near individual grass blades and far ground cover across LOD boundaries
fn foliageSampleContact(field: texture_2d<f32>, worldXZ: vec2f, originCell: vec2i, cellSize: f32, dim: vec2i) -> vec3f {
    let gridCoord = worldXZ / max(cellSize, 1e-5) - 0.5;
    let local = gridCoord - vec2f(originCell);
    let fdim = vec2f(dim);
    let edge = smoothstep(vec2f(0.0), vec2f(1.5), local)
              * (1.0 - smoothstep(fdim - 2.5, fdim - 1.0, local));
    let windowMask = edge.x * edge.y;
    if (windowMask <= 0.0) { return vec3f(0.0); }
    let baseF = floor(gridCoord);
    let f = gridCoord - baseF;
    let c00 = vec2i(baseF);
    var s00: vec3f;
    if (foliageCellInWindow(c00, originCell, dim)) { s00 = textureLoad(field, foliageToroidalTexel(c00, dim), 0).rgb; } else { s00 = vec3f(0.0); }
    var s10: vec3f;
    if (foliageCellInWindow(c00 + vec2i(1, 0), originCell, dim)) { s10 = textureLoad(field, foliageToroidalTexel(c00 + vec2i(1, 0), dim), 0).rgb; } else { s10 = vec3f(0.0); }
    var s01: vec3f;
    if (foliageCellInWindow(c00 + vec2i(0, 1), originCell, dim)) { s01 = textureLoad(field, foliageToroidalTexel(c00 + vec2i(0, 1), dim), 0).rgb; } else { s01 = vec3f(0.0); }
    var s11: vec3f;
    if (foliageCellInWindow(c00 + vec2i(1, 1), originCell, dim)) { s11 = textureLoad(field, foliageToroidalTexel(c00 + vec2i(1, 1), dim), 0).rgb; } else { s11 = vec3f(0.0); }
    return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y) * windowMask;
}

/// Tilt a far ground-cover normal in the direction of total grass bend (contact + wind) for LOD continuity.
/// @use far ground cover shading responding to the same contact field as near 3D blades
fn foliageCoverNormal(groundNormal: vec3f, totalDispXZ: vec2f, contactWeight: f32, tiltStrength: f32) -> vec3f {
    let scale = max(tiltStrength, 0.0) * (0.45 + 0.55 * saturate(contactWeight));
    let tilted = groundNormal + vec3f(totalDispXZ.x, 0.0, totalDispXZ.y) * scale;
    let len = length(tilted);
    return select(vec3f(0.0, 1.0, 0.0), tilted / len, len > 1e-6);
}

/// Ambient-occlusion brightness factor for crushed/trampled ground cover in [minAO, 1].
/// @use darkening trampled trails in far ground cover to match near bent-blade shadowing
/// @range [0,1]
fn foliageCoverAO(contactWeight: f32, minAO: f32) -> f32 {
    let floorAO = saturate(minAO);
    return mix(1.0, floorAO, saturate(contactWeight));
}
