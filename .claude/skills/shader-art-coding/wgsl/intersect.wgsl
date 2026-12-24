//! intersect: analytic ray-primitive intersections. Rays are ro + t * rd with unit rd.
//! Use them for bounding volumes (clip the raymarch range to where the scene can be), exact floors and water planes,
//! glass spheres and eyeballs, and cheap reflections.
//! Formulas follow https://iquilezles.org/articles/intersectors/.

/// Ray vs plane dot(p, n) + h = 0 (unit n). Returns t, which is negative when the plane is behind the ray or parallel to it.
/// @use floors, water, mirrors, clipping marches to a ground plane
fn iPlane(ro: vec3f, rd: vec3f, n: vec3f, h: f32) -> f32 {
    let denom = dot(rd, n);
    if (abs(denom) < 1e-8) { return -1.0; }
    return -(dot(ro, n) + h) / denom;
}

/// Ray vs sphere centered at c with radius r. Returns vec2f(tNear, tFar), or vec2f(-1) on a miss.
/// Uses the precision-friendly form that measures from the closest point on the ray.
/// @use bounding spheres, glass balls, eyeballs, planets, bubbles
fn iSphere(ro: vec3f, rd: vec3f, c: vec3f, r: f32) -> vec2f {
    let oc = ro - c;
    let b = dot(oc, rd);
    let qc = oc - b * rd;
    var h = r * r - dot(qc, qc);
    if (h < 0.0) { return vec2f(-1.0); }
    h = sqrt(h);
    return vec2f(-b - h, -b + h);
}

/// Ray vs axis-aligned box centered at the origin with half-extents b (slab method).
/// Returns vec2f(tNear, tFar), or vec2f(-1) on a miss. Works when the ray starts inside (tNear < 0 < tFar).
/// @use bounding boxes for raymarching, glass cubes, rooms
fn iBox(ro: vec3f, rd: vec3f, b: vec3f) -> vec2f {
    // Parallel rays on a face are inside that slab. Avoid 0 * infinity at its boundary.
    let parallel = (rd == vec3f(0.0));
    if (any(select(vec3f(0.0), abs(ro), parallel) > b)) { return vec2f(-1.0); }
    let inv = 1.0 / select(rd, vec3f(1.0), parallel);
    let lo = (-b - ro) * inv;
    let hi = (b - ro) * inv;
    let t1 = select(min(lo, hi), vec3f(-1e30), parallel);
    let t2 = select(max(lo, hi), vec3f(1e30), parallel);
    let tN = max(max(t1.x, t1.y), t1.z);
    let tF = min(min(t2.x, t2.y), t2.z);
    if (tN > tF || tF < 0.0) { return vec2f(-1.0); }
    return vec2f(tN, tF);
}

/// Ray interval for an axis-aligned ellipsoid at the origin with positive radii. Returns (-1,-1) on a miss.
/// @use transparent sea creatures, squashable bubbles, bounded volume integration with a known optical path
/// @see Analytic sphere intersection in scaled coordinates.
fn iEllipsoid(ro: vec3f, rd: vec3f, radii: vec3f) -> vec2f {
    let v = rd / radii;
    let speed = length(v);
    let t = iSphere(ro / radii, v / speed, vec3f(0.0), 1.0);
    if (t.x == -1.0 && t.y == -1.0) { return vec2f(-1.0); }
    return t / speed;
}
