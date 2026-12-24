# Modeling With the WGSL Library

How to build shapes and patterns with `wgsl/`: the scene contract, which distances can be trusted for what,
blending, repetition, deformation, noise, and the WGSL pitfalls that break shaders.

## Contents

- [Workflow](#workflow)
- [Coordinates and local spaces](#coordinates-and-local-spaces)
- [Exact, bound, approx](#exact-bound-approx)
- [Booleans and smooth blends](#booleans-and-smooth-blends)
- [Repetition](#repetition)
- [Deformation, displacement and warps](#deformation-displacement-and-warps)
- [From 2D to 3D](#from-2d-to-3d)
- [Noise and hashing](#noise-and-hashing)
- [Shaping functions](#shaping-functions)
- [WGSL pitfalls](#wgsl-pitfalls)
- [Debugging fields](#debugging-fields)

## Workflow

1. Find building blocks: `shader search petal leaf` or read `references/library-index.md`.
2. Write the shader against library names (`sdRoundCone`, `smin`, `fbm2d` / `fbm3d`, `softShadow`, ...) without pasting them.
3. Check: `shader check shader.wgsl` looks for sine hashes, reversed `smoothstep` edges and a missing `mainImage`, then
   compiles with Chrome's WebGPU.
4. Bundle: `shader bundle shader.wgsl -o out.wgsl` inlines the helpers it uses, in declaration order.

Scene contract for raymarching: define `fn map(p: vec3f) -> vec2f` returning `vec2f(distance, materialId)`. `raymarch`,
`calcNormal`, `softShadow`, `calcAO` and `sdfThickness` all call it. Combine objects with plain comparisons:

```wgsl
fn map(p: vec3f) -> vec2f {
    var res = vec2f(p.y, 1.0);                                  // ground, material 1
    let body = sdRoundCone(p - vec3f(0.0, 0.3, 0.0), 0.35, 0.18, 0.6);
    if (body < res.x) { res = vec2f(body, 2.0); }                     // material 2
    return res;
}
```

## Coordinates and local spaces

- Screen: `let uv = (2.0 * fragCoord - frame.resolution.xy) / frame.resolution.y;` (y in [-1, 1], aspect preserved).
  One pixel is `2.0 / frame.resolution.y` in these units.
- Move or rotate the point, never the shape: `sdBox(p - center, size)`, `let t = rot2(angle) * q.xz; q = vec3f(t.x, q.y, t.y);`.
  `rot2(a) * v` rotates v counter-clockwise by a. A hand-written `mat2x2f(c, -s, s, c)` rotates the other way.
- Uniform scale keeps distances exact if you scale the result back: `sdShape(p / s) * s`.
  Non-uniform scale is only a bound: multiply by the smallest scale factor.
- Mirror for symmetry, then break it: `q.x = abs(q.x)` makes two eyes from one; add asymmetry after.

## Exact, bound, approx

Every SDF in the library is tagged:

| Tag | Meaning | Safe for |
|---|---|---|
| `@exact` | true Euclidean distance | marching, soft shadows, AO, offsets (`opRound`, `opOnion`), smooth blends with predictable width |
| `@bound` | never overestimates (Lipschitz <= 1) | marching (may take more steps), shadows; offsets come out uneven |
| `@approx` | exact surface, may overestimate | march with `stepScale` 0.7-0.8; avoid for offsets and onion shells |

Lipschitz constant L: how fast the field can change per unit of movement. Sphere tracing is safe only if L <= 1;
otherwise steps overshoot and punch holes or show striping. When L > 1 (displacement, warps, twist), either divide
the distance by L or pass `stepScale = 1/L` to `raymarch`.

## Booleans and smooth blends

- `opUnion` (min) is exact outside but too deep inside. `opIntersect` and `opSubtract` (max) are exact inside but
  underestimate outside. All are safe to march.
- When interior distances matter (inner-penumbra shadows, thickness, `opOnion` of a union), prefer an exact concave
  primitive: `sdDeathStar` (sphere minus sphere), `sdCutHollowSphere`, or 2D `sdMoon` / `sdArc` extruded or revolved.
- `smin(a, b, k)`: k is the blend width in distance units; shapes start blending when `|a - b| < k`, and the
  maximum bulge is `k/4`. Use `sminCubic` for close-up glossy surfaces (C2, no seam in highlights).
- `sminBlend` also returns a weight: use it to blend material colors across the join (skin into cloth, glaze into
  glaze). See `templates/raymarch-sdf.wgsl`.
- Smooth unions are not associative. Blend in a fixed order (torso, then limbs, then details), and keep k smaller
  than the smallest feature being blended.
- `opChamferUnion`, `opStairsUnion`, `opEngrave` assume the surfaces meet at about 90 degrees. Keep r much smaller
  than the objects.

## Repetition

`domRepeat3d(p, s)` evaluates a single cell. That is exact only when every instance is identical and stays inside its
own cell. If instances vary (random height, radius, rotation, jitter), the nearest surface may belong to a neighbor
cell. Then you must check the neighbors on the side the point leans toward:

```wgsl
fn sdPillarField(p: vec3f, spacing: f32) -> f32 {
    let id = domRepeatId2d(p.xz, vec2f(spacing));
    let side = sign(p.xz - spacing * id);
    var d = 1e10;
    for (var j = 0; j < 2; j++) {
    for (var i = 0; i < 2; i++) {
        let cell = id + vec2f(f32(i), f32(j)) * side;
        let h = mix(0.5, 2.0, hash12(cell));
        let q = vec3f(p.x - spacing * cell.x, p.y - h, p.z - spacing * cell.y);
        d = min(d, sdRoundBox(q, vec3f(0.2, h, 0.2), 0.03));
    }
    }
    return d;
}
```

Polar repetition has the same rule. `domPolar` is exact for shapes symmetric about their sector's center line. For
asymmetric or varying petals, evaluate the sector and the neighbor p leans toward. `domPolarPair` returns both ids
and `domPolarSector` rotates into either one:

```wgsl
fn sdPetalRing(p: vec2f, n: f32) -> f32 {
    let ids = domPolarPair(p, n);
    var d = 1e10;
    for (var i = 0; i < 2; i++) {
        let k = select(ids.y, ids.x, i == 0);
        let q = domPolarSector(p, k, n);                  // this sector's center line on +X
        let len = 0.5 + 0.2 * hash11(k);                 // per-petal length
        d = min(d, sdUnevenCapsule(vec2f(q.y, q.x - 0.15), 0.08, 0.02, len));
    }
    return d;
}
```

Other repetition tools: `domRepeatLimited2d` / `domRepeatLimited3d` (finite grids of windows, keys, posts), `domRepeatMirror` (neighbors
flipped so border-touching shapes join seamlessly), `domFold` (kaleidoscopes, KIFS fractals).

## Deformation, displacement and warps

| Operation | Lipschitz after the change | Fix |
|---|---|---|
| `domTwist(p, k)`, max radius R | `L = a/2 + sqrt(1 + a*a/4)`, a = kR | divide by L |
| `domBend(p, k)` | about `1 + kR` | divide by L |
| displacement `d + A * n(p)` | `1 + A * Lip(n)`; for `sin(f x)` terms Lip = f | stepScale = 1/L |
| domain warp `d(p + A * w(p))` | `1 + A * Lip(w)` | stepScale = 1/L; large warps fold space |

Get as close as possible with exact operations first, then add the smallest displacement that reads.

## From 2D to 3D

- `opExtrude(p, d2(p.xy), h)` turns any exact 2D shape into an exact slab: logos, coins, cookie cutters, petals with
  thickness.
- `opRevolve(p, o)` returns a 2D point for a profile: vases, bottles, chess pieces, mushrooms, wheels.
- `opElongate(p, h)` stretches a shape and keeps interior distances exact: `sdSphere(e.xyz, r) + e.w` is a capsule.

## Noise and hashing

- Hashes take integer-valued inputs (cell ids, pixel coordinates, frame numbers) and drop fractions, which avoids
  undefined negative float-to-uint conversion and the -0.0 vs 0.0 mismatch. Scale continuous values first.
- Never use `fract(sin(dot(p, k)) * 43758.5453)`: `sin` precision is undefined across GPUs, so the pattern changes
  between machines and degrades at large coordinates.
- Use noise in tiers: low frequency for silhouette and mass, mid for material breakup, high for grain. Do not use
  the same noise for shape, color and roughness. Offset or rotate the inputs so the controls stay independent.
- Picking a noise: `gradientNoise2d` / `gradientNoise3d` / `fbm2d` / `fbm3d` for general use, `simplexNoiseD` for isotropic noise with a gradient (animate
  its rotation for flow noise that churns in place), `valueNoiseD` / `gradientNoiseD2d` / `gradientNoiseD3d` (2D and 3D) when you need
  analytic normals, `erodedFbm` for mountains, `ridgedFbm` for crests and veins, `turbulence2d` / `turbulence3d` for creased fire and
  marble veins, `billowFbm2d` / `billowFbm3d` for puffy lobes, `warpedFbm` for marble and smoke, `voronoi` for cells and stones,
  `voronoiBorder` for constant-width cracks and leading, `smoothVoronoi` for soft organic cells, `curlNoise2d` / `curlNoise3d` (2D or
  3D) for divergence-free swirling flow.
- Keep coordinates bounded: float precision is about 0.001 at 1e4 and 0.008 at 1e5. Wrap long animations with `modf1`.

## Shaping functions

`common.wgsl` has the classic art-control curves: `linearstep`, `cubicPulse` (bands and rings), `expImpulse`
(impacts, heartbeats), `gain` (contrast around 0.5), `parabola` (petal and leaf width along length),
`almostIdentity` (soft floors). Name masks by their visual role (`snowMask`, `rimMask`) and show each as grayscale
before it drives color.

## WGSL pitfalls

- Numbers do not mix: `f32(i) * 0.5`, never `i * 0.5` with an integer variable. A bare literal such as `2` adapts to its
  neighbour, a variable does not.
- `%` keeps the sign of the left side. The library's `floorMod` to `floorMod4d` are always >= 0 for a positive divisor, as GLSL's `mod` is.
- `select(no, yes, condition)` works out both sides. Use `if` when one side is slow or divides by zero.
- Function arguments are read-only: copy them into a `var` to change them. Only one component of a vector can be assigned at a time.
- `textureSample`, `dpdx`, `dpdy` and `fwidth` need uniform control flow. Behind a branch that depends on the pixel, use
  `textureSampleLevel(t, s, uv, 0.0)` and an explicit pixel size (`fillAAPx(d, px)`).
- `smoothstep(e0, e1, x)` needs `e0 < e1`. Use `1.0 - smoothstep(lo, hi, x)` for a falling ramp; the checker refuses the reverse.
- `atan2(0, 0)`, `pow` of a negative, `sqrt` of a negative, `acos(|x| > 1)`, `log2(0)` and `normalize(vec3f(0))` are
  undefined. Clamp or guard; one NaN poisons an AA average. A constant expression that overflows is a compile error.
- `u32(x)` of a negative float clamps to zero. Go through `i32` first: `vec2u(vec2i(floor(p)))`.
- `round` goes to the even neighbour at .5. Use `floor(x + 0.5)`.
- `array[i]` with a variable `i` needs the array in a `var`, or in a `const`.

## Debugging fields

Use the pack's `DEBUG_MODE` convention (see `wgsl/debug.wgsl` and `composition-and-debugging.md`):
`0` final, `1` distance field, `2` normals, `3` material ids, `4` step count, `5` masks, `6` lighting terms.

- `debugDistance(d)` on a 2D slice through the scene reveals wrong signs, bad scale and kinked blends.
- `debugHeat(steps / maxSteps)` finds expensive regions and overshooting fields (bright speckle near edges).
- If a field is noisy in grayscale, it will be noisy after coloring. Fix the field, not the palette.
