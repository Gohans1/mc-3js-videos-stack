//! sdf2d: 2D signed distance primitives for posters, icons, UI, motion graphics, and as profiles for
//! opExtrude / opRevolve. Centered at the origin unless noted. Negative inside.
//! Formulas follow Inigo Quilez's 2D distance catalog (https://iquilezles.org/articles/distfunctions2d/).
//! Implementations are original and tested (sign, Lipschitz, brute-force distance for curves).
//! Tags: @exact true distance, @bound never overestimates, @approx exact zero set but may overestimate in places.

/// Circle of radius r.
/// @exact
/// @use dots, eyes, suns, bubbles, rings (with opOnion)
fn sdCircle(p: vec2f, r: f32) -> f32 { return length(p) - r; }

/// Axis-aligned rectangle with half-extents b.
/// @exact
/// @use panels, bars, windows, buttons, building silhouettes
fn sdBox2d(p: vec2f, b: vec2f) -> f32 {
    let d = abs(p) - b;
    return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}

/// Rectangle with half-extents b and per-corner radii r = (top-right, bottom-right, top-left, bottom-left).
/// @exact
/// @use UI cards, buttons, speech bubbles, tags, rounded windows
fn sdRoundedBox(p: vec2f, b: vec2f, r_in: vec4f) -> f32 {
    var r = r_in;
    r = vec4f(select(r.zw, r.xy, p.x > 0.0), r.zw);
    r.x = select(r.y, r.x, p.y > 0.0);
    let q = abs(p) - b + r.x;
    return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r.x;
}

/// Unsigned distance to segment a-b. Subtract a width to get a stroke.
/// @exact
/// @use lines, strokes, stems, rays, hands of a clock, rain streaks
fn sdSegment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let pa = p - a;
    let ba = b - a;
    let h = saturate(dot(pa, ba) / dot(ba, ba));
    return length(pa - ba * h);
}

/// Tapered capsule: circle r1 at origin hulled with circle r2 at (0, h).
/// @exact
/// @use petals, tails, teardrops, brush dabs, fingers, flames
fn sdUnevenCapsule(p_in: vec2f, r1: f32, r2: f32, h: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let b = (r1 - r2) / h;
    let a = sqrt(1.0 - b * b);
    let k = dot(p, vec2f(-b, a));
    if (k < 0.0) { return length(p) - r1; }
    if (k > a * h) { return length(p - vec2f(0.0, h)) - r2; }
    return dot(p, vec2f(a, b)) - r1;
}

/// Circular arc symmetric about +Y. sc = vec2f(sin, cos) of the half-aperture, ra = radius, rb = stroke half-width.
/// @exact
/// @use smiles, eyebrows, rainbows, gauges, progress rings, horseshoes
fn sdArc(p_in: vec2f, sc: vec2f, ra: f32, rb: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    return select(abs(length(p) - ra), length(p - sc * ra), sc.y * p.x > sc.x * p.y) - rb;
}

/// Equilateral triangle with circumradius-like size r, pointing up.
/// @exact
/// @use play icons, warning signs, mountains, arrows, tri-patterns
fn sdEquilateralTriangle(p_in: vec2f, r: f32) -> f32 {
    var p = p_in;
    const k: f32 = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) { p = vec2f(p.x - k * p.y, -k * p.x - p.y) / 2.0; }
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
}

/// Arbitrary triangle p0, p1, p2 (any winding).
/// @exact
/// @use shards, low-poly art, arrowheads, beaks, teeth
fn sdTriangle(p: vec2f, p0: vec2f, p1: vec2f, p2: vec2f) -> f32 {
    let e0 = p1 - p0;
    let e1 = p2 - p1;
    let e2 = p0 - p2;
    let v0 = p - p0;
    let v1 = p - p1;
    let v2 = p - p2;
    let pq0 = v0 - e0 * saturate(dot(v0, e0) / dot(e0, e0));
    let pq1 = v1 - e1 * saturate(dot(v1, e1) / dot(e1, e1));
    let pq2 = v2 - e2 * saturate(dot(v2, e2) / dot(e2, e2));
    let s = sign(e0.x * e2.y - e0.y * e2.x);
    let d = min(min(vec2f(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                     vec2f(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                     vec2f(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y);
}

/// Regular n-gon with circumradius r, one vertex pointing up.
/// @exact
/// @use badges, hexagonal tiles, pentagons, stop signs, gems (2D)
fn sdRegularPolygon(p_in: vec2f, r: f32, n: i32) -> f32 {
    var p = p_in;
    let an = PI / f32(n);
    let acs = vec2f(cos(an), sin(an));
    let len = length(p);
    if (len < 1e-12) { return -r * acs.x; }
    let bn = floorMod(atan2(p.x, p.y), 2.0 * an) - an;
    p = len * vec2f(cos(bn), abs(sin(bn)));
    p -= r * acs;
    p.y += clamp(-p.y, 0.0, r * acs.y);
    return length(p) * sign(p.x);
}

/// Star with n points and outer radius r. m in [2, n] sets the inner angle: m = 2 is the spikiest and m = n is a regular n-gon.
/// @exact
/// @use stars, sparkles, badges, flowers (with opRound), sheriff badges
fn sdStar(p_in: vec2f, r: f32, n: i32, m: f32) -> f32 {
    var p = p_in;
    let an = PI / f32(n);
    let en = PI / m;
    let acs = vec2f(cos(an), sin(an));
    let ecs = vec2f(cos(en), sin(en));
    let len = length(p);
    if (len < 1e-12) { return -r * acs.x; }
    let bn = floorMod(atan2(p.x, p.y), 2.0 * an) - an;
    p = len * vec2f(cos(bn), abs(sin(bn)));
    p -= r * acs;
    p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
    return length(p) * sign(p.x);
}

/// Vesica (lens): intersection of two circles of radius r whose centers sit at (+-d, 0). Points along Y. Needs d < r.
/// @exact
/// @use leaves, petals, eyes, fish bodies, almond shapes, gothic arches
fn sdVesica(p_in: vec2f, r: f32, d: f32) -> f32 {
    var p = p_in;
    p = abs(p);
    let b = sqrt(r * r - d * d);
    return select(length(p - vec2f(-d, 0.0)) - r, length(p - vec2f(0.0, b)), (p.y - b) * d > p.x * b);
}

/// Crescent: disk ra at origin minus disk rb at (d, 0).
/// @exact
/// @use moons, claws, bananas (bent), shadows on spheres, logos
fn sdMoon(p_in: vec2f, d: f32, ra: f32, rb: f32) -> f32 {
    var p = p_in;
    p.y = abs(p.y);
    let a = (ra * ra - rb * rb + d * d) / (2.0 * d);
    let b = sqrt(max(ra * ra - a * a, 0.0));
    if (d * (p.x * b - p.y * a) > d * d * max(b - p.y, 0.0)) { return length(p - vec2f(a, b)); }
    return max(length(p) - ra, -(length(p - vec2f(d, 0.0)) - rb));
}

/// Heart with its bottom tip at the origin, about 1 unit tall.
/// @exact
/// @use hearts, valentines, health icons, leaves (squashed)
fn sdHeart(p_in: vec2f) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    if (p.y + p.x > 1.0) { return sqrt(lengthSq2d(p - vec2f(0.25, 0.75))) - 0.35355339; }
    return sqrt(min(lengthSq2d(p - vec2f(0.0, 1.0)), lengthSq2d(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}

/// Rhombus with half-diagonals b.
/// @exact
/// @use diamonds, kites, card suits, argyle, harlequin patterns
fn sdRhombus(p_in: vec2f, b: vec2f) -> f32 {
    var p = p_in;
    p = abs(p);
    let t = b - 2.0 * p;
    let h = clamp((t.x * b.x - t.y * b.y) / dot(b, b), -1.0, 1.0);
    let d = length(p - 0.5 * b * vec2f(1.0 - h, 1.0 + h));
    return d * sign(p.x * b.y + p.y * b.x - b.x * b.y);
}

/// Ellipse with semi-axes r. A fast approximation: exact zero set, a bound outside up to about 2:1 aspect,
/// gradient above 1 inside and for flatter ellipses. Fine for fills and strokes; avoid for exact offsets.
/// @approx
/// @use eyes, pupils, ovals, shadows under objects, planet rings (with opOnion)
fn sdEllipse(p: vec2f, r: vec2f) -> f32 {
    let k0 = length(p / r);
    let k1 = length(p / (r * r));
    if (k1 < 1e-8) { return -min(r.x, r.y); }
    return k0 * (k0 - 1.0) / k1;
}

/// Unsigned distance to a quadratic Bezier curve A-B-C. Solves the closest-point cubic analytically.
/// Falls back to a segment when the curve degenerates to a line. Float error in the cubic solve is about 1e-4.
/// @exact
/// @use brush strokes, hair, calligraphy, tendrils, eyelashes, smooth paths, font-like curves
fn sdQuadraticBezier2d(pos: vec2f, A: vec2f, B: vec2f, C: vec2f) -> f32 {
    let a = B - A;
    let b = A - 2.0 * B + C;
    let c = a * 2.0;
    let d = A - pos;
    let bb = dot(b, b);
    if (bb < 1e-10) { return sdSegment(pos, A, C); }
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
        res = lengthSq2d(d + (c + b * t) * t);
    } else {
        let z = sqrt(-pp);
        let v = acos(clamp(q / (pp * z * 2.0), -1.0, 1.0)) / 3.0;
        let m = cos(v);
        let n = sin(v) * 1.7320508;
        let t = saturate(vec2f(m + m, -n - m) * z - kx);
        res = min(lengthSq2d(d + (c + b * t.x) * t.x), lengthSq2d(d + (c + b * t.y) * t.y));
    }
    return sqrt(res);
}

/// Pie slice (circular sector) of radius r, symmetric about +Y. sc = vec2f(sin, cos) of the half-aperture, which may
/// go up to pi (a full disk); past pi/2 the slice is concave.
/// @exact
/// @use pie charts, pac-man, fans, radar sweeps, pizza slices, clock wedges, 2D spotlight cones
fn sdPie(p_in: vec2f, sc: vec2f, r: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let toArc = length(p) - r;
    let toEdge = length(p - sc * clamp(dot(p, sc), 0.0, r));   // straight edge from the center along sc
    let side = sign(sc.y * p.x - sc.x * p.y);                  // +1 beyond the aperture, -1 within it
    return max(toArc, toEdge * side);
}

/// Horseshoe: an arc of radius r over the top (half-aperture given by sc = vec2f(sin, cos), as in sdArc) whose ends run on
/// as straight legs of length legLength along the arc's tangent, stroked with half-width w and round ends.
/// The legs must not cross the Y axis (keep legLength * |cos(aperture)| below r * sin(aperture)).
/// @exact
/// @use horseshoes, magnets, U-bends, arches with posts, croquet hoops, handles, headphones (2D)
fn sdHorseshoe(p_in: vec2f, sc: vec2f, r: f32, legLength: f32, w: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let end = r * sc;
    let leg = sdSegment(p, end, end + legLength * vec2f(sc.y, -sc.x));
    return min(sdArc(p, sc, r, 0.0), leg) - w;
}

/// Parabolic arch: the region under y = h (1 - x^2 / w^2) and above y = 0, so half-width w at the base and height h.
/// The closest point on the curve is the largest root of a depressed cubic, solved in closed form.
/// @exact
/// @use arches, bridges, tunnels, domes, bullets, gothic windows, tents, fountain jets, bell curves
fn sdParabolaSegment(p_in: vec2f, w: f32, h: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let k = h / (w * w);   // curve y = h - k x^2
    // d/dx |p - (x, h - k x^2)|^2 = 0  <=>  x^3 + P x + Q = 0
    let P = (1.0 - 2.0 * k * (h - p.y)) / (2.0 * k * k);
    let Q = -p.x / (2.0 * k * k);
    let disc = 0.25 * Q * Q + P * P * P / 27.0;
    var x: f32;
    if (disc >= 0.0) {
        let u = pow(-0.5 * Q + sqrt(disc), 1.0 / 3.0);   // Q <= 0, so no cancellation here
        let v = -P / (3.0 * max(u, 1e-20));
        x = -Q / max(u * u - u * v + v * v, 1e-30);         // = u + v, without cancelling u against v
    } else {
        let m = sqrt(-P / 3.0);
        x = 2.0 * m * cos(acos(clamp(-Q / (2.0 * m * m * m), -1.0, 1.0)) / 3.0);   // largest of three roots
    }
    // Q <= 0 means the squared distance falls from x = 0 up to the root, so clamping the root to the arc is exact
    x = clamp(x, 0.0, w);
    let d = min(length(p - vec2f(x, h - k * x * x)), length(p - vec2f(min(p.x, w), 0.0)));
    return select(d, -d, p.y > 0.0 && p.y < h - k * p.x * p.x);
}

/// Egg built from four tangent arcs (Moss-style): a bottom half-disk of radius ra centered at the origin, a top cap of
/// radius rb, and two side arcs of radius 2 ra joining them. rb = ra is a disk; smaller rb makes a pointier egg.
/// Spans y from -ra to sqrt((2 ra - rb)^2 - ra^2) + rb. Needs 0 < rb <= ra.
/// @exact
/// @use eggs, droplets, pebbles, seeds, cartoon heads and bodies, onion domes (flip y), Easter eggs
fn sdEgg(p_in: vec2f, ra: f32, rb: f32) -> f32 {
    var p = p_in;
    p.x = abs(p.x);
    let c = sqrt((2.0 * ra - rb) * (2.0 * ra - rb) - ra * ra);   // height of the cap center
    if (p.y < 0.0) { return length(p) - ra; }
    // past the line from the right arc's center (-ra, 0) through the cap center, the cap is nearest
    if (ra * p.y > c * (p.x + ra)) { return length(p - vec2f(0.0, c)) - rb; }
    return length(p + vec2f(ra, 0.0)) - 2.0 * ra;
}

/// One 2D Jump Flooding Algorithm (JFA) propagation step over a 3x3 neighborhood at offset jumpDist pixels.
/// seedTex encodes (seedPixelX, seedPixelY, validFlag > 0.5, sign) using nearest-neighbor float storage.
/// Preserves the pixel's own sign in .w while propagating the closest valid seed coordinate in .xy.
/// @use 2D Jump Flooding Algorithm distance fields, Voronoi diagrams, 2D slice SDF experiments
/// @see https://github.com/XorDev/GM_JFA/blob/ee31ea97258a7419eb0bb40bfc64af7f073cf22f/GM_JFA/shaders/shd_jfa/shd_jfa.fsh
fn jfaStep2D(seedTex: texture_2d<f32>, pixel: vec2i, texSize: vec2i, jumpDist: i32) -> vec4f {
    let p = vec2f(pixel) + 0.5;
    let selfSample = textureLoad(seedTex, clamp(pixel, vec2i(0), texSize - 1), 0);
    var bestSeed = selfSample.xy;
    var bestValid = selfSample.z;
    var bestDist2: f32;
    if (bestValid > 0.5) { bestDist2 = lengthSq2d(p - bestSeed); } else { bestDist2 = 1e20; }
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            if (dx == 0 && dy == 0) { continue; }
            let q = pixel + vec2i(dx, dy) * jumpDist;
            if (q.x < 0 || q.y < 0 || q.x >= texSize.x || q.y >= texSize.y) { continue; }
            let cand = textureLoad(seedTex, q, 0);
            if (cand.z > 0.5) {
                let d2 = lengthSq2d(p - cand.xy);
                if (d2 < bestDist2) {
                    bestDist2 = d2;
                    bestSeed = cand.xy;
                    bestValid = 1.0;
                }
            }
        }
    }
    return vec4f(bestSeed, bestValid, selfSample.w);
}

/// Signed world-space distance from a converged 2D JFA texel (xy = nearest seed pixel center, z > 0.5 valid,
/// w = sign where < 0 is inside). Returns 1e6 when no valid seed has reached this pixel.
/// @use evaluating 2D JFA distance slices, benchmarking JFA error against exact 2D SDFs
/// @see https://github.com/XorDev/GM_JFA/blob/ee31ea97258a7419eb0bb40bfc64af7f073cf22f/GM_JFA/shaders/shd_jfa/shd_jfa.fsh
fn jfaDistance2D(pixelCenter: vec2f, jfaSample: vec4f, pixelWorldSize: f32) -> f32 {
    if (jfaSample.z <= 0.5) { return 1e6; }
    let s = select(1.0, -1.0, jfaSample.w < 0.0);
    return s * length(pixelCenter - jfaSample.xy) * max(pixelWorldSize, 0.0);
}
