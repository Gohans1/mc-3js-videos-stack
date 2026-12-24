# Formula-Code Couples: Heightfields, Density Fields, and Atmosphere

Use this file when the task needs equation-to-code translation for heightfield synthesis, stratified material fields, instanced density fields, accumulation masks, atmosphere, coverage fields, and heightfield rendering.

Each couple has:

- Equation: the compact mathematical idea.
- WGSL: an original implementation.
- Visual result: what should appear when the formula is correct.
- Debug view: the simplest way to inspect it.

## Contents

- [1. Smooth Cell Interpolation](#1-smooth-cell-interpolation)
- [2. Quintic Interpolation for Better Normals](#2-quintic-interpolation-for-better-normals)
- [3. Polynomial Patch Terrain](#3-polynomial-patch-terrain)
- [4. Rotated Octave Matrix](#4-rotated-octave-matrix)
- [5. Base Shape Plus Detail](#5-base-shape-plus-detail)
- [6. Heightfield Normal](#6-heightfield-normal)
- [7. Heightfield Ray March](#7-heightfield-ray-march)
- [8. Diffuse Terrain Lighting](#8-diffuse-terrain-lighting)
- [9. Heightfield Self Shadow](#9-heightfield-self-shadow)
- [10. Slope Mask](#10-slope-mask)
- [11. Altitude Mask](#11-altitude-mask)
- [12. Stratified Three-Channel Material Mix](#12-stratified-three-channel-material-mix)
- [13. Atmospheric Fog](#13-atmospheric-fog)
- [14. Height Fog](#14-height-fog)
- [15. Sky Gradient](#15-sky-gradient)
- [16. Atmospheric Coverage Field](#16-atmospheric-coverage-field)
- [17. Coverage Horizon Fade](#17-coverage-horizon-fade)
- [18. Directional Coverage Lighting](#18-directional-coverage-lighting)
- [19. Instance Placement Grid](#19-instance-placement-grid)
- [20. Instance Suitability Field](#20-instance-suitability-field)
- [21. Volumetric Clump Density](#21-volumetric-clump-density)
- [22. Upward-Facing Accumulation Mask](#22-upward-facing-accumulation-mask)
- [23. Layered Sinusoidal Ridge](#23-layered-sinusoidal-ridge)
- [24. Curvilinear Basin/Path Mask](#24-curvilinear-basinpath-mask)
- [25. Distance-Based Detail Reduction](#25-distance-based-detail-reduction)
- [26. Complete Terrain Shade Skeleton](#26-complete-terrain-shade-skeleton)

Names here describe geometry, not subjects, so the formulas stay reusable. `subject-routing.md` maps them to subjects (for example, "bilobed carrier" is a head or torso). Helpers such as `sdEllipsoid`, `smin`, `hash12` and `fbm2d` / `fbm3d` come from `wgsl/` and are verified there.

## 1. Smooth Cell Interpolation

Equation:

```text
i = floor(p)
f = fract(p)
s(f) = f^2(3 - 2f) or f^3(6f^2 - 15f + 10)
h = bilerp(h00, h10, h01, h11, s)
```

WGSL:

`hash12` is the integer PCG hash from `wgsl/hash.wgsl` (bit-exact on every GPU; no sine).

```wgsl
fn smoothCell(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let s = f*f*(3.0 - 2.0*f);
    let h00 = hash12(i + vec2f(0.0, 0.0));
    let h10 = hash12(i + vec2f(1.0, 0.0));
    let h01 = hash12(i + vec2f(0.0, 1.0));
    let h11 = hash12(i + vec2f(1.0, 1.0));
    return mix(mix(h00, h10, s.x), mix(h01, h11, s.x), s.y);
}
```

Visual result:

A smooth quilt of hills. No hard cell borders, but the cell structure may still be visible at low frequency.

Debug view:

```wgsl
fn debugSmoothCell(p: vec2f) -> vec3f {
    return vec3f(smoothCell(p));
}
```

## 2. Quintic Interpolation for Better Normals

Equation:

```text
s(f) = f^3( f(6f - 15) + 10 )
```

WGSL:

```wgsl
fn quintic(f: vec2f) -> vec2f {
    return f*f*f*(f*(f*6.0 - 15.0) + 10.0);
}

fn smoothCellQuintic(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let s = quintic(f);
    let h00 = hash12(i + vec2f(0.0, 0.0));
    let h10 = hash12(i + vec2f(1.0, 0.0));
    let h01 = hash12(i + vec2f(0.0, 1.0));
    let h11 = hash12(i + vec2f(1.0, 1.0));
    return mix(mix(h00, h10, s.x), mix(h01, h11, s.x), s.y);
}
```

Visual result:

Smoother heightfield lighting near cell borders. Normals should not show obvious seams.

Debug view:

Show normals from finite differences; seams mean interpolation or sampling is wrong.

## 3. Polynomial Patch Terrain

Equation:

```text
f_ij(x,z) = a + bx + cz + d xz + e x^2 + f z^2 + ...
```

WGSL:

```wgsl
fn patchPoly(f: vec2f, coeffA: vec4f, coeffB: vec4f) -> f32 {
    let x = f.x;
    let z = f.y;
    return coeffA.x
         + coeffA.y*x
         + coeffA.z*z
         + coeffA.w*x*z
         + coeffB.x*x*x
         + coeffB.y*z*z
         + coeffB.z*x*x*z
         + coeffB.w*x*z*z;
}
```

Visual result:

A cell-local scalar surface that can make ridges, basins, and slopes with more control than simple value noise.

Debug view:

Show one patch in isolation as a height color before layering many cells.

## 4. Rotated Octave Matrix

Equation:

```text
F(p) = sum_n a_n N(M^n p)
a_n = 2^-n
```

WGSL:

```wgsl
fn fbmTerrain(p_in: vec2f) -> f32 {
    var p = p_in;
    let m = mat2x2f(0.8, -0.6, 0.6, 0.8) * 2.03;
    var h = 0.0;
    var a = 0.55;
    for (var i = 0; i < 7; i++) {
        h += a * smoothCellQuintic(p);
        p = m * p + 17.3;
        a *= 0.5;
    }
    return h;
}
```

Visual result:

Fractal mountain detail with fewer grid-aligned artifacts. Large forms remain if a separate base shape is added.

Debug view:

```wgsl
fn debugOctaves(p: vec2f) -> vec3f {
    return vec3f(fbmTerrain(p));
}
```

## 5. Base Shape Plus Detail

Equation:

```text
h(p) = H_base(p) + A_detail F(p)
```

WGSL:

```wgsl
fn terrainHeight(p: vec2f) -> f32 {
    let ridge = 0.9*exp(-0.18*abs(p.x + 0.35*p.y));
    let basin = -0.55*exp(-0.08*dot(p - vec2f(1.5, -2.0), p - vec2f(1.5, -2.0)));
    let detail = fbmTerrain(p*0.45);
    return ridge + basin + 0.38*detail;
}
```

Visual result:

Readable low-frequency height composition with fractal detail. The field should not become an even noisy blanket.

Debug view:

Show `ridge + basin` alone, then `detail` alone, then the combined height.

## 6. Heightfield Normal

Equation:

```text
n = normalize( (-dh/dx, eps, -dh/dz) )
```

WGSL:

```wgsl
fn terrainNormal(p: vec2f) -> vec3f {
    let e = 0.02;
    let h = terrainHeight(p);
    let hx = terrainHeight(p + vec2f(e, 0.0)) - h;
    let hz = terrainHeight(p + vec2f(0.0, e)) - h;
    return normalize(vec3f(-hx, e, -hz));
}
```

Visual result:

The heightfield responds to light as a continuous surface. Steep ridges and basins should be visible under diffuse light.

Debug view:

```wgsl
fn debugTerrainNormal(p: vec2f) -> vec3f {
    return 0.5 + 0.5*terrainNormal(p);
}
```

## 7. Heightfield Ray March

Equation:

```text
find t where ro_y + t rd_y = h(ro_xz + t rd_xz)
```

WGSL:

```wgsl
fn marchTerrain(ro: vec3f, rd: vec3f) -> f32 {
    var t = 0.0;
    var lastDiff = 0.0;
    for (var i = 0; i < 180; i++) {
        let p = ro + rd*t;
        let diff = p.y - terrainHeight(p.xz);
        if (diff < 0.0) {
            var lo = t - max(0.02, 0.5*lastDiff);
            var hi = t;
            for (var j = 0; j < 5; j++) {
                let mid = 0.5*(lo + hi);
                let mp = ro + rd*mid;
                if (mp.y > terrainHeight(mp.xz)) { lo = mid; } else { hi = mid; }
            }
            return hi;
        }
        lastDiff = diff;
        t += max(0.03, 0.35*diff);
        if (t > 220.0) { break; }
    }
    return -1.0;
}
```

Visual result:

A heightfield surface rendered from a camera without polygon geometry.

Debug view:

Show hit distance as fog-like grayscale; missing/black holes mean step size is too large or the heightfield slope is too steep.

## 8. Diffuse Terrain Lighting

Equation:

```text
L_diff = max(dot(n, l), 0)
```

WGSL:

```wgsl
fn terrainDiffuse(p: vec3f, n: vec3f, lightDir: vec3f) -> vec3f {
    let ndl = max(dot(n, lightDir), 0.0);
    let base = mix(vec3f(0.22, 0.18, 0.14), vec3f(0.52, 0.48, 0.38), smoothstep(0.0, 1.2, p.y));
    return base * (0.18 + 1.35*ndl);
}
```

Visual result:

Surfaces facing the dominant light are bright; back-facing slopes fall into cool shadow.

Debug view:

Show `vec3f(ndl)` before mixing material colors.

## 9. Heightfield Self Shadow

Equation:

```text
shadow = min_t smoothstep(0, k t, rayHeight(t) - terrainHeight(xz + t l_xz))
```

WGSL:

```wgsl
fn terrainShadow(xz: vec2f, h: f32, lightDir: vec3f) -> f32 {
    var sh = 1.0;
    var t = 0.08;
    for (var i = 0; i < 48; i++) {
        let q = xz + lightDir.xz*t;
        let rayH = h + lightDir.y*t;
        let clearance = rayH - terrainHeight(q);
        sh = min(sh, smoothstep(0.0, 0.18*t, clearance));
        t += 0.15 + 0.08*t;
    }
    return saturate(sh);
}
```

Visual result:

Elevated heightfield regions cast broad readable shadows over lower regions. The effect should create scale and depth.

Debug view:

Show `vec3f(shadow)` only. Harsh flicker means too few steps or thresholds too tight.

## 10. Slope Mask

Equation:

```text
slope = 1 - n_y
mask = smoothstep(a, b, slope)
```

WGSL:

```wgsl
fn slopeMask(n: vec3f) -> f32 {
    let slope = 1.0 - n.y;
    return smoothstep(0.18, 0.65, slope);
}
```

Visual result:

Steep slopes can select channel B; flatter surfaces can select channel A or channel C.

Debug view:

Show `slopeMask(n)` as grayscale before material mixing.

## 11. Altitude Mask

Equation:

```text
mask = smoothstep(low, high, h)
```

WGSL:

```wgsl
fn altitudeMask(h: f32) -> f32 {
    return smoothstep(0.65, 1.6, h);
}
```

Visual result:

A height-gated material, haze, or accumulation channel appears only above a chosen scalar threshold.

Debug view:

Show the mask alone and move the thresholds until it reads compositionally.

## 12. Stratified Three-Channel Material Mix

Equation:

```text
channelB = slope
channelC = altitude * upward
channelA = (1-channelB)(1-channelC)
color = channelA Ca + channelB Cb + channelC Cc
```

WGSL:

```wgsl
fn terrainMaterial(p: vec3f, n: vec3f) -> vec3f {
    let slope = slopeMask(n);
    let high = altitudeMask(p.y);
    let channelC = high * smoothstep(0.45, 0.9, n.y);
    let channelA = (1.0 - slope) * (1.0 - channelC);
    let channelACol = vec3f(0.18, 0.34, 0.12);
    let channelBCol = vec3f(0.38, 0.34, 0.30);
    let channelCCol = vec3f(0.86, 0.90, 0.94);
    let col = channelACol*channelA + channelBCol*slope*(1.0 - channelC) + channelCCol*channelC;
    return col / max(0.001, channelA + slope*(1.0 - channelC) + channelC);
}
```

Visual result:

Natural material zoning: one channel on gentle slopes, one on steep slopes, and one on high/upward-facing regions.

Debug view:

Show the three material masks as RGB channels.

## 13. Atmospheric Fog

Equation:

```text
f = 1 - exp(-density * distance)
color = mix(surface, fogColor, f)
```

WGSL:

```wgsl
fn applyFog(col: vec3f, fogCol: vec3f, dist: f32) -> vec3f {
    let f = 1.0 - exp(-0.022*dist);
    return mix(col, fogCol, saturate(f));
}
```

Visual result:

Distant surfaces fade into atmospheric color, giving depth and scale.

Debug view:

Show `vec3f(f)` to verify the fog curve before coloring.

## 14. Height Fog

Equation:

```text
fog *= exp(-falloff * y)
```

WGSL (a cheap per-point version; the exact integral along the ray is `heightFog(ro, rd, t, a, b)` in `wgsl/volume.wgsl`):

```wgsl
fn altitudeHaze(dist: f32, y: f32) -> f32 {
    let base = 1.0 - exp(-0.018*dist);
    let low = exp(-0.65*max(y, 0.0));
    return saturate(base * low);
}
```

Visual result:

Low-altitude regions hold more haze than exposed high regions.

Debug view:

Render haze as white over black; low-altitude basins should glow softly.

## 15. Sky Gradient

Equation:

```text
t = smoothstep(y0, y1, rd_y)
sky = mix(horizon, zenith, t)
```

WGSL:

```wgsl
fn skyColor(rd: vec3f, sunDir: vec3f) -> vec3f {
    let t = smoothstep(-0.15, 0.65, rd.y);
    let horizon = vec3f(0.78, 0.86, 0.94);
    let zenith = vec3f(0.20, 0.45, 0.78);
    let sun = pow(max(dot(rd, sunDir), 0.0), 450.0);
    return mix(horizon, zenith, t) + sun*vec3f(1.0, 0.75, 0.42);
}
```

Visual result:

A readable background radiance field with a warm directional accent and cooler zenith.

Debug view:

Render sky alone before terrain.

## 16. Atmospheric Coverage Field

Equation:

```text
coverage = smoothstep(c, c+w, fbm(p + warp(p)))
```

WGSL:

```wgsl
fn coverageMask(p: vec2f, coverage: f32) -> f32 {
    let warp = vec2f(fbmTerrain(p*0.18 + 4.1), fbmTerrain(p*0.18 - 2.8));
    let d = fbmTerrain(p + 0.55*warp);
    return smoothstep(coverage, coverage + 0.18, d);
}
```

Visual result:

Soft coverage-field masses with natural breakup. Big masses should exist before high-frequency details.

Debug view:

Show the coverage mask as grayscale over the background field.

## 17. Coverage Horizon Fade

Equation:

```text
coverage *= smoothstep(horizonLow, horizonHigh, y)
```

WGSL:

```wgsl
fn coverageHorizonFade(uv: vec2f) -> f32 {
    return smoothstep(-0.08, 0.22, uv.y);
}
```

Visual result:

Coverage-field contrast fades near the horizon so the background supports depth.

Debug view:

Show the fade gradient alone.

## 18. Directional Coverage Lighting

Equation:

```text
lit = coverage * (ambient + sunTint * phase)
```

WGSL:

```wgsl
fn shadeCloud(mask: f32, p: vec2f, sunDir: vec2f) -> vec3f {
    let edge = coverageMask(p + 0.05*sunDir, 0.52) - mask;
    let rim = smoothstep(0.0, 0.18, edge);
    return mask * mix(vec3f(0.78, 0.82, 0.88), vec3f(1.0, 0.86, 0.62), rim);
}
```

Visual result:

Coverage fields have warm highlights on the light-facing side and cooler shaded interiors.

Debug view:

Show `rim` as grayscale to ensure it is directional.

## 19. Instance Placement Grid

Equation:

```text
cell = floor(xz / spacing)
local = fract(xz / spacing) - 1/2
rand = hash(cell)
```

WGSL:

```wgsl
fn instanceCell(xz: vec2f, spacing: f32, id: ptr<function, vec2f>) -> vec2f {
    let g = xz / spacing;
    *id = floor(g);
    return fract(g) - 0.5;
}
```

Visual result:

Stable instance positions in world space. Instances do not swim as the camera moves.

Debug view:

Render cell IDs as color.

## 20. Instance Suitability Field

Equation:

```text
density = altitude * flatness * moisture * distanceFade
```

WGSL:

```wgsl
fn instanceSuitability(height: f32, slope: f32, moisture: f32, dist: f32) -> f32 {
    let altitude = smoothstep(0.05, 0.35, height) * (1.0 - smoothstep(0.65, 1.0, height));
    let flatness = 1.0 - smoothstep(0.35, 0.85, slope);
    let distanceFade = 1.0 - smoothstep(20.0, 160.0, dist);
    return altitude * flatness * moisture * distanceFade;
}
```

Visual result:

Instances appear in controlled zones rather than covering every surface.

Debug view:

Show suitability as a heightfield overlay.

## 21. Volumetric Clump Density

Equation:

```text
density = crown(xz) * vertical(y) * breakup(xz)
```

WGSL:

```wgsl
fn clumpDensity(p: vec3f, cellId: vec2f) -> f32 {
    let crown = 1.0 - smoothstep(0.35, 0.95, length(p.xz));
    let vertical = smoothstep(-0.3, 0.15, p.y) * (1.0 - smoothstep(0.45, 1.1, p.y));
    let breakup = 0.65 + 0.35*fbmTerrain(p.xz*3.5 + cellId);
    return crown * vertical * breakup;
}
```

Visual result:

Instanced details read as soft volumes or clumps rather than isolated dots.

Debug view:

Show density as white alpha over the heightfield.

## 22. Upward-Facing Accumulation Mask

Equation:

```text
accumulation = upwardNormal * altitude + noise
```

WGSL:

```wgsl
fn upwardAccumulation(n: vec3f, height: f32, noiseValue: f32) -> f32 {
    let upward = smoothstep(0.35, 0.9, n.y);
    let altitude = smoothstep(-0.2, 0.6, height);
    return saturate(upward * altitude + 0.18*noiseValue);
}
```

Visual result:

The accumulation material collects on upward-facing and elevated surfaces, not uniformly on every face.

Debug view:

Show the accumulation mask as grayscale before mixing the bright material.

## 23. Layered Sinusoidal Ridge

Equation:

```text
d = |x - sum_i A_i sin(w_i y + phi_i)| - radius(y)
```

WGSL:

```wgsl
fn layeredRidge(p: vec2f) -> f32 {
    let wave = 0.10*sin(11.0*p.y) + 0.05*sin(23.0*p.y + 1.7);
    let radius = max(0.015, 0.08 - 0.03*p.y);
    return abs(p.x - wave) - radius;
}
```

Visual result:

Stylized ridge field with organic waviness.

Debug view:

Render `(1.0 - smoothstep(-0.01, 0.02, layeredRidge(p)))`.

## 24. Curvilinear Basin/Path Mask

Equation:

```text
lineMask = exp(-k * distanceToCurve^2)
```

WGSL:

```wgsl
fn curvilinearPathMask(p: vec2f) -> f32 {
    let center = 0.35*sin(0.35*p.y) + 0.18*sin(0.9*p.y + 1.2);
    let d = abs(p.x - center);
    return exp(-8.0*d*d);
}
```

Visual result:

A winding basin/path/shadow corridor that gives the heightfield compositional direction.

Debug view:

Show the curve mask as white over height.

## 25. Distance-Based Detail Reduction

Equation:

```text
detailAmount = smoothstep(far, near, distance)
```

WGSL:

```wgsl
fn detailFade(dist: f32) -> f32 {
    return 1.0 - smoothstep(35.0, 180.0, dist);
}
```

Visual result:

Near regions have crisp detail, distant regions become broad value shapes. This avoids noisy far fields.

Debug view:

Show `detailFade` as grayscale over hit distance.

## 26. Complete Terrain Shade Skeleton

Equation:

```text
color = fog( material(p,n) * light(n,l) * shadow(p,l), distance )
```

WGSL:

```wgsl
fn shadeTerrain(ro: vec3f, rd: vec3f, sunDir: vec3f) -> vec3f {
    let t = marchTerrain(ro, rd);
    let sky = skyColor(rd, sunDir);
    if (t < 0.0) { return sky; }

    let p = ro + rd*t;
    let n = terrainNormal(p.xz);
    let ndl = max(dot(n, sunDir), 0.0);
    let sh = terrainShadow(p.xz, p.y, sunDir);
    let mat = terrainMaterial(p, n);
    let col = mat * (0.18 + 1.35*ndl*sh);
    let fog = altitudeHaze(t, p.y);
    return mix(col, sky, fog);
}
```

Visual result:

A coherent heightfield rendering pipeline: scalar shape, material zones, light, shadow, and atmosphere.

Debug view:

Replace the final return with individual terms: `mat`, `vec3f(ndl)`, `vec3f(sh)`, `vec3f(fog)`.
