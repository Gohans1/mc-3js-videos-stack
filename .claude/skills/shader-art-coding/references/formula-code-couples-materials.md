# Formula-Code Couples: Materials, Color, Composition, and Polish

Use this file when the task needs equation-to-code translation for color ramps, masks, material layering, lighting, antialiasing, composition overlays, texture-like detail, or final polish.

Each couple has:

- Equation: the compact mathematical idea.
- WGSL: an original implementation.
- Visual result: what should appear when the formula is correct.
- Debug view: the simplest way to inspect it.

## Contents

- [1. Smoothstep Mask](#1-smoothstep-mask)
- [2. Derivative Antialiasing](#2-derivative-antialiasing)
- [3. Fill Mask From SDF](#3-fill-mask-from-sdf)
- [4. Stroke Mask From SDF](#4-stroke-mask-from-sdf)
- [5. Cosine Palette](#5-cosine-palette)
- [6. Warm Light, Cool Shadow](#6-warm-light-cool-shadow)
- [7. Fresnel Rim](#7-fresnel-rim)
- [8. Normal-View Localized Warmth Mask](#8-normal-view-localized-warmth-mask)
- [9. Sparse Stochastic Spot Field](#9-sparse-stochastic-spot-field)
- [10. Radial-Cell ID Albedo Variation](#10-radial-cell-id-albedo-variation)
- [11. Local Cell Grain](#11-local-cell-grain)
- [12. Interstitial Boundary Mask](#12-interstitial-boundary-mask)
- [13. Material Lambda Mix](#13-material-lambda-mix)
- [14. Multi-Material Weighted Sum](#14-multi-material-weighted-sum)
- [15. Edge Wear](#15-edge-wear)
- [16. Dirt or Stain Gravity Bias](#16-dirt-or-stain-gravity-bias)
- [17. Specular Lobe](#17-specular-lobe)
- [18. Radial Chromatic Ring Field](#18-radial-chromatic-ring-field)
- [19. Composition Thirds Overlay](#19-composition-thirds-overlay)
- [20. Golden Ratio Overlay](#20-golden-ratio-overlay)
- [21. Tonemap](#21-tonemap)
- [22. Linear to sRGB](#22-linear-to-srgb)
- [23. Dithering](#23-dithering)
- [24. Slow Procedural Motion](#24-slow-procedural-motion)
- [25. Looping Time Phase](#25-looping-time-phase)
- [26. Temporal Aperture Pulse Mask](#26-temporal-aperture-pulse-mask)
- [27. Background Blur Weight](#27-background-blur-weight)
- [28. Material Debug Router](#28-material-debug-router)

Names here describe geometry, not subjects, so the formulas stay reusable. `subject-routing.md` maps them to subjects (for example, "bilobed carrier" is a head or torso). Helpers such as `sdEllipsoid`, `smin`, `hash12` and `fbm2d` / `fbm3d` come from `wgsl/` and are verified there.

## 1. Smoothstep Mask

Equation:

```text
m = S(a, b, x)
```

WGSL:

```wgsl
fn softMask(a: f32, b: f32, x: f32) -> f32 {
    return smoothstep(a, b, x);
}
```

Visual result:

A soft transition from black to white. This is the base for almost every controllable material boundary.

Debug view:

```wgsl
return vec4f(vec3f(softMask(a, b, x)), 1.0);
```

## 2. Derivative Antialiasing

Equation:

```text
w = fwidth(x)
m = smoothstep(edge - w, edge + w, x)
```

WGSL:

```wgsl
fn aaStep(edge: f32, x: f32) -> f32 {
    let w = fwidth(x);
    return smoothstep(edge - w, edge + w, x);
}
```

Visual result:

Sharp analytic masks become clean instead of stair-stepped.

Debug view:

Compare `step(edge, x)` and `aaStep(edge, x)` side by side.

## 3. Fill Mask From SDF

Equation:

```text
fill = 1.0 - smoothstep(-w, w, d)
```

WGSL:

```wgsl
fn sdfFill(d: f32) -> f32 {
    let w = fwidth(d);
    return 1.0 - smoothstep(-w, w, d);
}
```

Visual result:

A filled 2D shape with antialiased edges.

Debug view:

Show `vec3f(sdfFill(d))`.

## 4. Stroke Mask From SDF

Equation:

```text
stroke = smoothstep(width+w, width-w, |d|)
```

WGSL:

```wgsl
fn sdfStroke(d: f32, width: f32) -> f32 {
    let w = fwidth(d);
    return 1.0 - smoothstep(width - w, width + w, abs(d));
}
```

Visual result:

A clean outline or ring around a shape.

Debug view:

Show stroke alone before compositing.

## 5. Cosine Palette

Equation:

```text
color(t) = a + b cos(2pi(c t + d))
```

WGSL:

```wgsl
fn palette(t: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
    return a + b*cos(6.2831853*(c*t + d));
}
```

Visual result:

Smooth repeating color harmonies useful for abstract shaders, heatmaps, irises, skies, and debug colors.

Debug view:

Render `palette(uv.x, ...)` as a horizontal strip.

## 6. Warm Light, Cool Shadow

Equation:

```text
color = albedo * (ambient + diffuse * warm) + shadowTint * (1-diffuse)
```

WGSL:

```wgsl
fn warmCoolDiffuse(albedo: vec3f, n: vec3f, l: vec3f) -> vec3f {
    let ndl = max(dot(n, l), 0.0);
    let warm = vec3f(1.08, 0.92, 0.72);
    let cool = vec3f(0.35, 0.45, 0.70);
    return albedo * (0.18*cool + ndl*warm);
}
```

Visual result:

Objects feel lit by sunlight rather than gray diffuse light.

Debug view:

Show `vec3f(ndl)` and then the warm/cool shaded output.

## 7. Fresnel Rim

Equation:

```text
F = (1 + dot(n, rd))^p
```

WGSL:

```wgsl
fn fresnelRim(n: vec3f, rd: vec3f, power: f32) -> f32 {
    return pow(saturate(1.0 + dot(n, rd)), power);
}
```

Visual result:

A soft rim highlight near silhouettes, useful for subsurface, waxy, crystalline, reflective, or stylized material regions.

Debug view:

Show rim as grayscale; it should hug the silhouette.

## 8. Normal-View Localized Warmth Mask

Equation:

```text
mask = regionMask * max(dot(n, -view), 0)^p
```

WGSL:

```wgsl
fn normalViewWarmth(n: vec3f, viewDir: vec3f, regionMask: f32) -> f32 {
    let facing = pow(saturate(dot(n, -viewDir)), 2.0);
    return regionMask * facing;
}
```

Visual result:

Soft localized warmth on selected convex material regions.

Debug view:

Show the localized warmth mask over a neutral albedo.

## 9. Sparse Stochastic Spot Field

Equation:

```text
cell = floor(uv N)
q = fract(uv N)-1/2
spot = exp(-k ||q||^2 / r)
spot *= step(threshold, hash(cell))
```

WGSL:

```wgsl
fn sparseSpotField(uv: vec2f) -> f32 {
    let cell = floor(uv*25.0);
    let q = fract(uv*25.0) - 0.5;
    let r = 0.08 + 0.12*hash12(cell);
    let spot = exp(-24.0*dot(q, q) / r);
    return spot * step(0.78, hash12(cell + 19.1));
}
```

Visual result:

Sparse stochastic spots on a mapped surface. They should appear only inside a deliberate region mask.

Debug view:

Show sparse spots as black dots on white before material mixing.

## 10. Radial-Cell ID Albedo Variation

Equation:

```text
color = mix(C1, C2, hash(id))
```

WGSL:

```wgsl
fn cellIdAlbedo(id: vec2f) -> vec3f {
    let h = hash12(id);
    return mix(vec3f(0.42, 0.10, 0.06), vec3f(0.86, 0.28, 0.14), h);
}
```

Visual result:

Individual modular cells vary in albedo while remaining one material family.

Debug view:

Render cell IDs as colors before lighting.

## 11. Local Cell Grain

Equation:

```text
grain = fbm(localUV * frequency + seed)
color *= a + b grain
```

WGSL:

```wgsl
fn applyCellGrain(color: vec3f, localUv: vec2f, id: vec2f) -> vec3f {
    let seed = 13.0*hash12(id);
    let grain = fbm2d(localUv*18.0 + seed, 4);
    return color * (0.78 + 0.32*grain);
}
```

Visual result:

Rough local-coordinate detail that stays attached to each modular cell.

Debug view:

Show grain only in local coordinates. If it swims or crosses interstitial boundaries, the coordinate space is wrong.

## 12. Interstitial Boundary Mask

Equation:

```text
mask = smoothstep(edge0, edge1, distanceFromMortar)
```

WGSL:

```wgsl
fn interstitialToCellMask(distFromInterstitial: f32) -> f32 {
    return smoothstep(0.02, 0.08, distFromInterstitial);
}
```

Visual result:

Clean transition from an interstitial material to a cell material.

Debug view:

Show the mask as grayscale; the interstitial field should be continuous.

## 13. Material Lambda Mix

Equation:

```text
C = C0(1-lambda) + C1 lambda
```

WGSL:

```wgsl
fn lambdaMix(a: vec3f, b: vec3f, lambda: f32) -> vec3f {
    return mix(a, b, saturate(lambda));
}
```

Visual result:

Any material blend becomes inspectable through one scalar control.

Debug view:

Always show `lambda` alone first.

## 14. Multi-Material Weighted Sum

Equation:

```text
C = sum_i w_i C_i / sum_i w_i
```

WGSL:

```wgsl
fn weightedMaterial(c0: vec3f, c1: vec3f, c2: vec3f, w_in: vec3f) -> vec3f {
    var w = w_in;
    w = max(w, vec3f(0.0));
    return (c0*w.x + c1*w.y + c2*w.z) / max(0.001, w.x + w.y + w.z);
}
```

Visual result:

Three-channel material blends remain normalized and controllable.

Debug view:

Show `w` as RGB.

## 15. Edge Wear

Equation:

```text
wear = smoothstep(a, b, abs(distanceToEdge))
```

WGSL:

```wgsl
fn edgeWear(bevelDistance: f32, noiseValue: f32) -> f32 {
    let edge = smoothstep(0.0, 0.08, bevelDistance);
    return saturate((1.0 - edge) + 0.25*noiseValue);
}
```

Visual result:

Lighter worn edges on any beveled or high-contact material.

Debug view:

Show wear mask before using it in albedo or roughness.

## 16. Dirt or Stain Gravity Bias

Equation:

```text
stain = noise(worldXZ) * smoothstep(top, bottom, y)
```

WGSL:

```wgsl
fn verticalStain(p: vec3f) -> f32 {
    let flow = 1.0 - smoothstep(-0.4, 0.7, p.y);
    let breakup = fbm2d(vec2f(p.x*1.7, p.z*1.7), 4);
    return flow * smoothstep(0.35, 0.8, breakup);
}
```

Visual result:

Weathering, moss, or grime collects downward rather than randomly everywhere.

Debug view:

Show stain as a mask over a neutral material.

## 17. Specular Lobe

Equation:

```text
spec = max(dot(reflect(-l,n), -rd), 0)^shininess
```

WGSL:

```wgsl
fn specularLobe(n: vec3f, l: vec3f, rd: vec3f, shininess: f32) -> f32 {
    let r = reflect(-l, n);
    return pow(max(dot(r, -rd), 0.0), shininess);
}
```

Visual result:

Controlled highlights on glossy, wet, polished, crystalline, or reflective material regions.

Debug view:

Show specular alone. If it covers the whole object, shininess is too low or normals are wrong.

## 18. Radial Chromatic Ring Field

Equation:

```text
r = ||uv||
a = atan(y,x)
iris = palette(r + noise(a,r))
```

WGSL:

```wgsl
fn radialRingColor(uv: vec2f) -> vec3f {
    let r = length(uv);
    let a = atan2(uv.y, uv.x);
    let fibers = 0.5 + 0.5*sin(34.0*a + 8.0*fbm2d(vec2f(r*5.0, a), 4));
    let inner = vec3f(0.16, 0.08, 0.03);
    let outer = vec3f(0.55, 0.32, 0.12);
    var col = mix(inner, outer, smoothstep(0.08, 0.45, r));
    col += 0.18*fibers*(1.0 - smoothstep(0.35, 0.48, r));
    return col;
}
```

Visual result:

Radial chromatic detail with an inner disk and outer ring.

Debug view:

Render the radial ring field in 2D before mapping it onto a surface.

## 19. Composition Thirds Overlay

Equation:

```text
line = smoothstep(width, 0, |uv.x - k|)
```

WGSL:

```wgsl
fn lineAt(x: f32, k: f32, w: f32) -> f32 {
    return 1.0 - smoothstep(0.0, w, abs(x - k));
}

fn thirdsOverlay(uv: vec2f, col: vec3f) -> vec3f {
    var l = 0.0;
    l = max(l, lineAt(uv.x, -1.0/3.0, 0.006));
    l = max(l, lineAt(uv.x,  1.0/3.0, 0.006));
    l = max(l, lineAt(uv.y, -1.0/3.0, 0.006));
    l = max(l, lineAt(uv.y,  1.0/3.0, 0.006));
    return mix(col, vec3f(1.0, 0.85, 0.1), 0.5*l);
}
```

Visual result:

Temporary composition guides to place focal objects and horizon.

Debug view:

Use only during composition, then remove or gate behind a debug constant.

## 20. Golden Ratio Overlay

Equation:

```text
phi^-1 = 0.618...
```

WGSL:

```wgsl
fn goldenOverlay(uv: vec2f, col: vec3f) -> vec3f {
    let g = 0.6180339;
    var l = 0.0;
    l = max(l, lineAt(uv.x, -g, 0.005));
    l = max(l, lineAt(uv.x,  g, 0.005));
    l = max(l, lineAt(uv.y, -g, 0.005));
    l = max(l, lineAt(uv.y,  g, 0.005));
    return mix(col, vec3f(0.2, 0.9, 1.0), 0.45*l);
}
```

Visual result:

Subtle framing guides for dominant silhouettes, horizons, and focal masses.

Debug view:

Toggle with `const DEBUG_COMPOSITION = true;`.

## 21. Tonemap

Equation:

```text
display = T(exposure * hdr)       T = AgX (default), Khronos Neutral (palette-faithful), ACES (filmic contrast)
```

WGSL: use `wgsl/tonemap.wgsl`. Every tonemapper there takes linear HDR and returns linear [0,1]. `x / (1 + x)`
looks grey (1.0 maps to 0.5) and shifts hue in highlights; avoid it for finished work.

```wgsl
fn finishColor(hdr: vec3f, exposure: f32) -> vec3f {
    return tonemapAgX(hdr * exposure);
}
```

Visual result:

Suns, glows and specular highlights roll off smoothly toward white instead of clipping to flat saturated blobs.

Debug view:

Render a horizontal HDR ramp `vec3f(exp2(uv.x * 12.0 - 8.0))` through each tonemapper and compare the shoulders.

## 22. Linear to sRGB

Equation:

```text
srgb = 12.92 c                      for c <= 0.0031308
srgb = 1.055 c^(1/2.4) - 0.055      otherwise
```

WGSL: `linearToSrgb` (and the inverse `srgbToLinear`) from `wgsl/color.wgsl`. `pow(c, 1/2.2)` is visibly wrong near
black: linear 0.001 encodes to 0.013 with the exact curve but 0.043 with gamma 2.2, which lifts and fogs shadows.

```wgsl
fn encodeOutput(linearColor: vec3f) -> vec3f { return linearToSrgb(linearColor); }
```

Visual result:

Correct mid-tones and clean shadows. Apply exactly once, after tonemapping and after averaging AA samples.

Debug view:

A linear ramp `vec3f(uv.x)` encoded once should look perceptually even; encoded twice it looks washed out.

## 23. Dithering

Equation:

```text
encoded += (u1 + u2 - 1) / 255        triangular PDF, +-1 LSB, added after encoding
```

WGSL: `ditherTPDF(fragCoord, frame.index)` from `wgsl/post.wgsl`.

```wgsl
fn finalPixel(hdr: vec3f, exposure: f32, fragCoord: vec2f) -> vec3f {
    return linearToSrgb(tonemapAgX(hdr * exposure)) + ditherTPDF(fragCoord, frame.index);
}
```

Visual result:

Smooth skies, fog and vignettes with no banding and no visible noise.

Debug view:

Multiply the dither by 32 to see its pattern; it should be fine, even grain with no structure.

## 24. Slow Procedural Motion

Equation:

```text
offset(t) = A (noise(wt + seed) - 1/2)
```

WGSL:

```wgsl
fn slowNoise(t: f32, seed: f32) -> f32 {
    return fbm2d(vec2f(0.13*t, seed), 4);
}

fn subtleCameraOffset(t: f32) -> vec3f {
    return 0.01*vec3f(
        slowNoise(t, 1.0) - 0.5,
        slowNoise(t, 2.0) - 0.5,
        slowNoise(t, 3.0) - 0.5
    );
}
```

Visual result:

Camera or subject breathes subtly. Motion should feel alive, not unstable.

Debug view:

Print/plot the offset mentally: it should be low amplitude and low frequency.

## 25. Looping Time Phase

Equation:

```text
phase = 2pi fract(t / duration)
```

WGSL:

```wgsl
fn loopPhase(t: f32, duration: f32) -> f32 {
    return 6.2831853 * fract(t / duration);
}
```

Visual result:

Reusable loop control for periodic field motion, aperture changes, flow, or camera orbit.

Debug view:

Animate `sin(phase)` and confirm it loops without a jump.

## 26. Temporal Aperture Pulse Mask

Equation:

```text
blink = smooth pulse over phase
```

WGSL:

```wgsl
fn aperturePulseAmount(t: f32) -> f32 {
    let ph = fract(t / 4.0);
    let close = smoothstep(0.02, 0.05, ph);
    let open = smoothstep(0.11, 0.16, ph);
    return close * (1.0 - open);
}
```

Visual result:

A parameter closes briefly and reopens, useful for any aperture-like animated feature.

Debug view:

Show aperture openness as a number or mask before driving geometry.

## 27. Background Blur Weight

Equation:

```text
color' = sum_i w_i color(uv + offset_i) / sum_i w_i
```

WGSL:

```wgsl
fn tinyBlur(tex: texture_2d<f32>, texSampler: sampler, uv: vec2f, px: vec2f) -> vec3f {
    var c = vec3f(0.0);
    var wsum = 0.0;
    for (var i = -2; i <= 2; i++) {
        let w = 1.0 - abs(f32(i))/3.0;
        c += w * textureSampleLevel(tex, texSampler, uv + px*f32(i), 0.0).rgb;
        wsum += w;
    }
    return c / wsum;
}
```

Visual result:

Soft background or post-effect blur when texture input is available. For pure procedural scenes, use distance/fog instead.

Debug view:

Compare blurred and original background side by side.

## 28. Material Debug Router

Equation:

```text
debugMode selects scalar/vector field
```

WGSL:

```wgsl
fn debugMaterialRouter(mode: i32, col: vec3f, n: vec3f, mat: f32, depth: f32, mask: f32) -> vec3f {
    if (mode == 1) { return 0.5 + 0.5*n; }
    if (mode == 2) { return vec3f(fract(mat*0.37), fract(mat*0.61), fract(mat*0.83)); }
    if (mode == 3) { return vec3f(depth * 0.03); }
    if (mode == 4) { return vec3f(mask); }
    return col;
}
```

Visual result:

A shader that can be inspected without rewriting code.

Debug view:

This is itself the debug view; keep it cheap and removable.
