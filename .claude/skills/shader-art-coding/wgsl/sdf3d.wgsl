//! sdf3d: 3D signed distance primitives. Each one is centered at the origin unless noted. Move or rotate the
//! point before calling (sdBox(p - center, size)), never the result.
//! Exactness tags:
//!   @exact  true Euclidean distance inside and outside (safe for smooth blending, AO, soft shadows, offsets)
//!   @bound  never overestimates (Lipschitz <= 1), so raymarching is safe, but offsets and blends are less accurate
//!   @approx exact zero set but may overestimate in places (see the function's note for the safe stepScale)
//! Formulas follow Inigo Quilez's distance-function catalog (https://iquilezles.org/articles/distfunctions/).
//! Implementations here are original and checked by tests/ (sign, Lipschitz bound, eikonal).

/// Sphere of radius r.
/// @exact
/// @use heads, eyes, fruit, planets, bubbles, joints
fn sdSphere(p: vec3f, r: f32) -> f32 { return length(p) - r; }

/// Axis-aligned box with half-extents b.
/// @exact
/// @use buildings, crates, bricks, pedestals, furniture
fn sdBox(p: vec3f, b: vec3f) -> f32 {
    let q = abs(p) - b;
    return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

/// Box with rounded edges. The outer size stays b; r is the edge radius (r <= min(b)).
/// @exact
/// @use toys, product shots, soft architecture, dice, phone-like slabs
fn sdRoundBox(p: vec3f, b: vec3f, r: f32) -> f32 {
    let q = abs(p) - b + r;
    return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

/// Wireframe box: edges of a box with half-extents b and edge thickness e.
/// @exact
/// @use scaffolding, cages, display frames, sci-fi structures
fn sdBoxFrame(p_in: vec3f, b: vec3f, e: f32) -> f32 {
    var p = p_in;
    p = abs(p) - b;
    let q = abs(p + e) - e;
    return min(min(
        length(max(vec3f(p.x, q.y, q.z), vec3f(0.0))) + min(max(p.x, max(q.y, q.z)), 0.0),
        length(max(vec3f(q.x, p.y, q.z), vec3f(0.0))) + min(max(q.x, max(p.y, q.z)), 0.0)),
        length(max(vec3f(q.x, q.y, p.z), vec3f(0.0))) + min(max(q.x, max(q.y, p.z)), 0.0));
}

/// Torus in the XZ plane. t.x = major radius, t.y = tube radius.
/// @exact
/// @use rings, donuts, tires, halos, lifebuoys
fn sdTorus(p: vec3f, t: vec2f) -> f32 {
    let q = vec2f(length(p.xz) - t.x, p.y);
    return length(q) - t.y;
}

/// Partial torus (arc) in the XY plane, symmetric about +Y. sc = vec2f(sin, cos) of the half-aperture angle,
/// ra = major radius, rb = tube radius.
/// @exact
/// @use horns, handles, eyebrows, arches, croissant shapes, magnets
fn sdCappedTorus(p_in: vec3f, sc: vec2f, ra: f32, rb: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let k = select(length(p.xy), dot(p.xy, sc), sc.y * p.x > sc.x * p.y);
    return sqrt(max(dot(p, p) + ra * ra - 2.0 * ra * k, 0.0)) - rb;
}

/// Chain link: a torus stretched along Y by le. r1 = major radius, r2 = tube radius.
/// @exact
/// @use chains, rings, jewelry, fences
fn sdLink(p: vec3f, le: f32, r1: f32, r2: f32) -> f32 {
    let q = vec3f(p.x, max(abs(p.y) - le, 0.0), p.z);
    return length(vec2f(length(q.xy) - r1, q.z)) - r2;
}

/// Infinite plane through the origin offset by h along unit normal n: dot(p, n) + h.
/// @exact
/// @use ground, walls, water surface, clipping half-spaces
fn sdPlane(p: vec3f, n: vec3f, h: f32) -> f32 { return dot(p, n) + h; }

/// Capsule: segment a-b swept by radius r.
/// @exact
/// @use limbs, fingers, branches, hair strands, pills, bones
fn sdCapsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
    let pa = p - a;
    let ba = b - a;
    let h = saturate(dot(pa, ba) / dot(ba, ba));
    return length(pa - ba * h) - r;
}

/// Vertical capsule from y = 0 to y = h, radius r.
/// @exact
/// @use upright limbs, posts, bottles, candles
fn sdVerticalCapsule(p_in: vec3f, h: f32, r: f32) -> f32 {
    var p = p_in;
    p.y -= clamp(p.y, 0.0, h);
    return length(p) - r;
}

/// Vertical capped cylinder from y = -h to y = +h, radius r.
/// @exact
/// @use columns, cans, coins, logs, wheels (rotate first)
fn sdCylinder(p: vec3f, h: f32, r: f32) -> f32 {
    let d = abs(vec2f(length(p.xz), p.y)) - vec2f(r, h);
    return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0)));
}

/// Capped cone (frustum) from y = -h (radius r1) to y = +h (radius r2). Set r2 = 0 for a pointed cone.
/// Exact everywhere, including the base cap. Points below the base are outside.
/// @exact
/// @use trees, roofs, spikes, lampshades, volcanoes, party hats, vases
fn sdCappedCone(p: vec3f, h: f32, r1: f32, r2: f32) -> f32 {
    let q = vec2f(length(p.xz), p.y);
    let top = vec2f(r2, h);
    let side = vec2f(r2 - r1, 2.0 * h);
    let toCap = vec2f(q.x - min(q.x, select(r2, r1, q.y < 0.0)), abs(q.y) - h);
    let toSide = q - top + side * saturate(dot(top - q, side) / lengthSq2d(side));
    let s = select(1.0, -1.0, toSide.x < 0.0 && toCap.y < 0.0);
    return s * sqrt(min(lengthSq2d(toCap), lengthSq2d(toSide)));
}

/// Pointed cone with its base disk (radius r) at y = 0 and apex at y = h.
/// @exact
/// @use evergreen trees, spikes, horns, mountains, wizard hats
fn sdCone(p: vec3f, h: f32, r: f32) -> f32 {
    return sdCappedCone(p - vec3f(0.0, 0.5 * h, 0.0), 0.5 * h, r, 0.0);
}

/// Round cone: sphere r1 at y = 0 smoothly hulled with sphere r2 at y = h.
/// @exact
/// @use limbs, fingers, tree trunks, carrots, teardrops, tentacle segments
fn sdRoundCone(p: vec3f, r1: f32, r2: f32, h: f32) -> f32 {
    let b = (r1 - r2) / h;
    let a = sqrt(1.0 - b * b);
    let q = vec2f(length(p.xz), p.y);
    let k = dot(q, vec2f(-b, a));
    if (k < 0.0) { return length(q) - r1; }
    if (k > a * h) { return length(q - vec2f(0.0, h)) - r2; }
    return dot(q, vec2f(a, b)) - r1;
}

/// Ellipsoid with semi-axes r. A fast approximation: the zero set is exact and the field is a bound outside for
/// aspect ratios up to about 2:1. Inside, and for more stretched ellipsoids, the gradient exceeds 1 (measured: 2.5
/// at 4:1). March with stepScale 0.7-0.8 there, or build long shapes from sdCapsule / sdRoundCone instead.
/// @approx
/// @use heads, bodies, eggs, pebbles, leaves (flat), muscles, clouds of blobs
fn sdEllipsoid(p: vec3f, r: vec3f) -> f32 {
    let k0 = length(p / r);
    let k1 = length(p / (r * r));
    if (k1 < 1e-8) { return -min(r.x, min(r.y, r.z)); }
    return k0 * (k0 - 1.0) / k1;
}

/// Hollow spherical cap (bowl) of radius r, cut by the plane y = h, with shell thickness t. The opening faces +Y.
/// @exact
/// @use bowls, cups, helmets, shells, satellite dishes, eye sockets
fn sdCutHollowSphere(p: vec3f, r: f32, h: f32, t: f32) -> f32 {
    let w = sqrt(r * r - h * h);
    let q = vec2f(length(p.xz), p.y);
    return select(abs(length(q) - r), length(q - vec2f(w, h)), h * q.x < w * q.y) - t;
}

/// Hexagonal prism along Z. h.x = inradius of the hexagon, h.y = half-length.
/// @exact
/// @use pencils, bolts, crystals, basalt columns, honeycomb cells
fn sdHexPrism(p_in: vec3f, h: vec2f) -> f32 {
    var p = p_in;
    const k = vec3f(-0.8660254, 0.5, 0.57735027);
    p = abs(p);
    p = vec3f(p.xy - 2.0 * min(dot(k.xy, p.xy), 0.0) * k.xy, p.z);
    let d = vec2f(length(p.xy - vec2f(clamp(p.x, -k.z * h.x, k.z * h.x), h.x)) * sign(p.y - h.x),
                  p.z - h.y);
    return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0)));
}

/// Regular octahedron with "radius" s (vertex distance from center). Bound version.
/// @bound
/// @use gems, crystals, diamonds, abstract motifs
fn sdOctahedron(p_in: vec3f, s: f32) -> f32 {
    var p = p_in;
    p = abs(p);
    return (p.x + p.y + p.z - s) * 0.57735027;
}

/// Gyroid sheet with cell scale `scale` and half-thickness t. The infinite triply-periodic surface
/// sin x cos y + sin y cos z + sin z cos x = 0. Intersect with a bounding shape.
/// @bound
/// @use lattices, coral, bone interiors, sponges, sci-fi infill, organic architecture
fn sdGyroid(p_in: vec3f, scale: f32, t: f32) -> f32 {
    var p = p_in;
    p *= scale;
    let g = dot(sin(p), cos(p.yzx));
    return (abs(g) / scale - t) * 0.57735027;
}

/// Sphere of radius r cut by the plane y = h, keeping the cap ABOVE the plane. h = 0 gives a dome on the ground;
/// negative h keeps more than half. Needs |h| < r.
/// @exact
/// @use domes, mushroom caps, half-buried rocks, igloos, bread loaves
fn sdCutSphere(p: vec3f, r: f32, h: f32) -> f32 {
    let w = sqrt(max(r * r - h * h, 0.0));
    let q = vec2f(length(p.xz), p.y);
    let s = max((h - r) * q.x * q.x + w * w * (h + r - 2.0 * q.y), h * q.x - w * q.y);
    return select(select(length(q - vec2f(w, h)), h - q.y, q.x < w), length(q) - r, s < 0.0);
}

/// Sphere ra at the origin with sphere rb at (d, 0, 0) carved out, exact including the crease rim.
/// A plain opSubtract of two spheres is only a bound.
/// @exact
/// @use eye sockets, craters, bitten fruit, nostrils, scooped shapes
fn sdDeathStar(p: vec3f, ra: f32, rb: f32, d: f32) -> f32 {
    let a = (ra * ra - rb * rb + d * d) / (2.0 * d);
    let b = sqrt(max(ra * ra - a * a, 0.0));
    let q = vec2f(p.x, length(p.yz));
    if (q.x * b - q.y * a > d * max(b - q.y, 0.0)) { return length(q - vec2f(a, b)); }
    return max(length(q) - ra, -(length(q - vec2f(d, 0.0)) - rb));
}

/// Unsigned distance to a 3D quadratic Bezier curve A-B-C; subtract a radius for a tube.
/// Solves the closest-point cubic analytically. Falls back to a segment when the curve is straight.
/// @exact
/// @use hair strands, tentacles, stems, whiskers, horns, cables, curved tubes
fn sdQuadraticBezier(pos: vec3f, A: vec3f, B: vec3f, C: vec3f) -> f32 {
    let a = B - A;
    let b = A - 2.0 * B + C;
    let c = a * 2.0;
    let d = A - pos;
    let bb = dot(b, b);
    if (bb < 1e-10) {
        let pa = pos - A;
        let ca = C - A;
        return length(pa - ca * saturate(dot(pa, ca) / dot(ca, ca)));
    }
    let kk = 1.0 / bb;
    let kx = kk * dot(a, b);
    let ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
    let kz = kk * dot(d, a);
    let pp = ky - kx * kx;
    let q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
    var h = q * q + 4.0 * pp * pp * pp;
    var res: f32;
    if (h >= 0.0) {
        h = sqrt(h);
        let x = (vec2f(h, -h) - q) / 2.0;
        let uv = sign(x) * pow(abs(x), vec2f(1.0 / 3.0));
        let t = saturate(uv.x + uv.y - kx);
        res = lengthSq3d(d + (c + b * t) * t);
    } else {
        let z = sqrt(-pp);
        let v = acos(clamp(q / (pp * z * 2.0), -1.0, 1.0)) / 3.0;
        let m = cos(v);
        let n = sin(v) * 1.7320508;
        let t = saturate(vec2f(m + m, -n - m) * z - kx);
        res = min(lengthSq3d(d + (c + b * t.x) * t.x), lengthSq3d(d + (c + b * t.y) * t.y));
    }
    return sqrt(res);
}

/// Closest point on 3D triangle (a, b, c) to query point p using Voronoi-region barycentric projection.
/// Handles degenerate triangles safely without division by zero.
/// @use mesh-to-SDF baking, closest-triangle BVH queries, contact points, pseudonormal sign tests
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/GenerateSDFMaterial.js
fn closestPointOnTriangle(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec3f {
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = dot(ab, ap);
    let d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { return a; }

    let bp = p - b;
    let d3 = dot(ab, bp);
    let d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { return b; }

    let vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) {
        let v = d1 / max(d1 - d3, 1e-12);
        return a + v * ab;
    }

    let cp = p - c;
    let d5 = dot(ab, cp);
    let d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { return c; }

    let vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) {
        let w = d2 / max(d2 - d6, 1e-12);
        return a + w * ac;
    }

    let va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0) {
        let w = (d4 - d3) / max((d4 - d3) + (d5 - d6), 1e-12);
        return b + w * (c - b);
    }

    let denom = 1.0 / max(va + vb + vc, 1e-12);
    let v = vb * denom;
    let w = vc * denom;
    return a + ab * v + ac * w;
}

/// Unsigned Euclidean distance from p to 3D triangle (a, b, c). Subtract a radius for a thickened plate or shell.
/// @exact
/// @use mesh-to-SDF baking, closest-triangle queries, faceted geometry, collision bounds
/// @see https://iquilezles.org/articles/triangledistance/
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/GenerateSDFMaterial.js
fn udTriangle(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
    return length(p - closestPointOnTriangle(p, a, b, c));
}

/// Signed solid angle subtended by oriented triangle (a, b, c) as seen from p (van Oosterom and Strackee formula).
/// Summing over all outward-CCW triangles of a closed mesh and dividing by 4*PI gives 1 inside and 0 outside.
/// @use generalized winding number inside/outside tests, watertight mesh sign verification
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/GenerateSDFMaterial.js
fn triangleSolidAngle(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
    let pa = a - p;
    let pb = b - p;
    let pc = c - p;
    let la = length(pa);
    let lb = length(pb);
    let lc = length(pc);
    if (la < 1e-8 || lb < 1e-8 || lc < 1e-8) { return 0.0; }
    let num = dot(pa, cross(pb, pc));
    let den = la * lb * lc + dot(pa, pb) * lc + dot(pb, pc) * la + dot(pc, pa) * lb;
    if (abs(num) < 1e-12 && abs(den) < 1e-12) { return 0.0; }
    return 2.0 * atan2(num, den);
}

/// Maps world position p inside [bMin, bMax] to voxel-center coordinates [0, gridDims - 1].
/// Clamps to the bounding box so slice-atlas lookups stay inside valid texel centers.
/// @use baked 3D SDF volume lookup, slice-atlas indexing, world-to-voxel coordinate transforms
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/RayMarchSDFMaterial.js
fn sdfAtlasWorldToVoxel(p: vec3f, bMin: vec3f, bMax: vec3f, gridDims: vec3f) -> vec3f {
    let span = max(bMax - bMin, vec3f(1e-6));
    let uvw = saturate((p - bMin) / span);
    return uvw * max(gridDims - 1.0, vec3f(0.0));
}

/// Computes normalized 2D atlas UV for voxel-center XY inside Z-slice sliceIdx of a tiled 3D volume atlas.
/// Keeps coordinates within [0.5, sliceDims - 0.5] per tile so hardware bilinear filtering cannot bleed across tiles.
/// @use sampling 3D SDFs packed into a 2D slice atlas texture
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/RayMarchSDFMaterial.js
fn sdfAtlasSliceUV(voxelXY: vec2f, sliceIdx: f32, sliceDims: vec2f, tilesPerRow: f32, atlasSize: vec2f) -> vec2f {
    let tx = floorMod(sliceIdx, tilesPerRow);
    let ty = floor(sliceIdx / tilesPerRow);
    let localXY = clamp(voxelXY, vec2f(0.0), max(sliceDims - 1.0, vec2f(0.0))) + 0.5;
    let tileOrigin = vec2f(tx * sliceDims.x, ty * sliceDims.y);
    return (tileOrigin + localXY) / max(atlasSize, vec2f(1.0));
}

/// Trilinearly samples a baked 3D signed distance field stored as a 2D Z-slice tile atlas in channel R.
/// Outside [bMin, bMax], combines the clamped boundary distance with the exterior AABB distance via
/// length(vec2f(outDist, max(dBox, 0.0))), which stays a conservative lower bound when the surface lies inside the box.
/// @use raymarching baked mesh SDFs from a 2D atlas, where a pass has no 3D texture
/// @see https://github.com/gkjohnson/three-mesh-bvh/blob/4b838772d70b34482cf9042c1fd60414c706a615/example/utils/RayMarchSDFMaterial.js
fn sampleSdfAtlas(atlas: texture_2d<f32>, atlasSampler: sampler, p: vec3f, bMin: vec3f, bMax: vec3f, gridDims: vec3f, tilesPerRow: f32) -> f32 {
    let clamped = clamp(p, bMin, bMax);
    let outDist = length(p - clamped);
    let vc = sdfAtlasWorldToVoxel(clamped, bMin, bMax, gridDims);
    let z0 = floor(vc.z);
    let z1 = min(z0 + 1.0, max(gridDims.z - 1.0, 0.0));
    let fz = vc.z - z0;
    let atlasSize = vec2f(textureDimensions(atlas, 0));
    let uv0 = sdfAtlasSliceUV(vc.xy, z0, gridDims.xy, tilesPerRow, atlasSize);
    let uv1 = sdfAtlasSliceUV(vc.xy, z1, gridDims.xy, tilesPerRow, atlasSize);
    let d0 = textureSampleLevel(atlas, atlasSampler, uv0, 0.0).r;
    let d1 = textureSampleLevel(atlas, atlasSampler, uv1, 0.0).r;
    let dBox = mix(d0, d1, fz);
    return select(dBox, length(vec2f(outDist, max(dBox, 0.0))), outDist > 0.0);
}
