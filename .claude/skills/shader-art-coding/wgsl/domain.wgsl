//! domain: transform the point BEFORE evaluating a distance (repetition, mirroring, polar sectors, folds,
//! twist, bend). Rigid transforms (repeat, mirror, rotate, fold) keep distances exact. Twist and bend
//! stretch space, so their results are only bounds after scaling (see each function).
//! Repetition uses floor(x + 0.5) instead of round(): WGSL rounds halves to the even side, so cells
//! would alternate at their borders, and round can return -0.0.

/// Cell index for repetition with period s (integer-valued; use with hash functions).
/// @use per-instance variation: hash12(domRepeatId(p.xz, s))
fn domRepeatId1d(p: f32, s: f32) -> f32 { return floor(p / s + 0.5); }
fn domRepeatId2d(p: vec2f, s: vec2f) -> vec2f { return floor(p / s + 0.5); }
fn domRepeatId3d(p: vec3f, s: vec3f) -> vec3f { return floor(p / s + 0.5); }

/// Infinite repetition with period s. Returns the local coordinate centered in its cell.
/// Exact only while each instance stays inside its own cell. For instances that vary per cell or
/// overhang, evaluate the 2 or 3 neighboring cells too (see references/sdf-library-guide.md).
/// @use forests, columns, tiles, crowds, star fields, city blocks
fn domRepeat1d(p: f32, s: f32) -> f32 { return p - s * floor(p / s + 0.5); }
fn domRepeat2d(p: vec2f, s: vec2f) -> vec2f { return p - s * floor(p / s + 0.5); }
fn domRepeat3d(p: vec3f, s: vec3f) -> vec3f { return p - s * floor(p / s + 0.5); }

/// Repetition limited to cells -lim..+lim on each axis (2*lim + 1 copies).
/// @use rows of windows, fence posts, a finite grid of buttons, colonnades
fn domRepeatLimited2d(p: vec2f, s: vec2f, lim: vec2f) -> vec2f { return p - s * clamp(floor(p / s + 0.5), -lim, lim); }
fn domRepeatLimited3d(p: vec3f, s: vec3f, lim: vec3f) -> vec3f { return p - s * clamp(floor(p / s + 0.5), -lim, lim); }

/// Mirrored repetition: every other cell is flipped, so shapes touching the cell border join seamlessly.
/// @use tiled ornaments, symmetric wallpaper, seamless pipes and rails
fn domRepeatMirror(p: vec2f, s: vec2f) -> vec2f {
    let cell = floor(p / s + 0.5);
    let local = p - s * cell;
    return local * (1.0 - 2.0 * floorMod2d(cell, vec2f(2.0)));
}

/// Polar repetition into n sectors around the origin. Returns the point rotated into the sector centered on +X.
/// Single evaluation: exact for shapes symmetric about their sector's center line. For asymmetric or per-sector-varying
/// shapes, evaluate this sector and its neighbor and take the min (see references/sdf-library-guide.md).
/// @use petals, spokes, gears, clock marks, radial ornaments, columns around a tower
fn domPolar(p: vec2f, n: f32) -> vec2f {
    if (dot(p, p) < 1e-20) { return p; }
    let sector = TAU / n;
    let id = floor(atan2(p.y, p.x) / sector + 0.5);
    return rot2(-id * sector) * p;
}

/// Sector index in [0, n) for domPolar.
/// @use varying each petal, spoke or column
fn domPolarId(p: vec2f, n: f32) -> f32 {
    if (dot(p, p) < 1e-20) { return 0.0; }
    let sector = TAU / n;
    return floorMod(floor(atan2(p.y, p.x) / sector + 0.5), n);
}

/// Neighbor-checked polar repetition: ids (in [0, n)) of the sector holding p and of the adjacent sector p leans
/// toward. Evaluate the shape in both with domPolarSector and take the min. Use it when sectors vary (per-id length,
/// tilt, color) or are asymmetric. It covers shapes of similar size that stay inside their own sector; a shape that
/// reaches across its neighbor needs a wider search.
/// @use varied petals, tilted fan blades, gear teeth of mixed sizes, uneven clock marks, radial crowds
fn domPolarPair(p: vec2f, n: f32) -> vec2f {
    if (dot(p, p) < 1e-20) { return vec2f(0.0, 1.0); }
    let sector = TAU / n;
    let a = atan2(p.y, p.x) / sector;
    let id = floor(a + 0.5);
    return floorMod2d(vec2f(id, id + select(-1.0, 1.0, a >= id)), vec2f(n));
}

/// Rotate p into the frame of polar sector id (its center line on +X). domPolarSector(p, domPolarId(p, n), n)
/// equals domPolar(p, n).
/// @use the second half of domPolarPair: evaluate a sector's shape by id
fn domPolarSector(p: vec2f, id: f32, n: f32) -> vec2f { return rot2(-id * TAU / n) * p; }

/// Fold space across the plane through the origin with unit normal n. Points behind the plane are reflected.
/// @use kaleidoscopes, symmetric creatures, KIFS fractals, mirrored architecture
fn domFold(p: vec3f, n: vec3f) -> vec3f { return p - 2.0 * min(dot(p, n), 0.0) * n; }

/// Twist around Y: rotate XZ by k * y. Divide the resulting distance by L = a/2 + sqrt(1 + a*a/4), a = k * R,
/// where R is the shape's max distance from the Y axis. Without that, the march overshoots.
/// @use twisted columns, drills, licorice, DNA-like spirals, towels
fn domTwist(p: vec3f, k: f32) -> vec3f {
    let xz = rot2(k * p.y) * p.xz;
    return vec3f(xz.x, p.y, xz.y);
}

/// Bend in XY: rotate XY by k * x. Divide the resulting distance by about 1 + k * R (R = max |p.xy| of the shape).
/// @use bent beams, arches from boxes, bananas, curved horns
fn domBend(p: vec3f, k: f32) -> vec3f {
    let xy = rot2(k * p.x) * p.xy;
    return vec3f(xy, p.z);
}
