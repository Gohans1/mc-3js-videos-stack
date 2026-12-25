# owenyuwono/apate

Listed on the maxliebscher profile as the fork `fake-3d-surface-relief-apate`; judged by the original.

1. **Verdict:** `take parts`: one idea.
2. **What it is:** a small demo comparing four ways to give a brick wall depth: normal map, parallax, parallax with a true outline, and real geometry.

## What we take

The **outline**. Our `applyParallaxOcclusion` (`packages/film-stage/src/shaders.ts`) already shifts the surface and shades it, but the edge of a wall or column stays a straight line, which gives the trick away. In `src/shell.glsl`, `shellMarch`, `shellRange` and `shapeNorm` march a thin shell around a box, cylinder or sphere, and drop the pixels where the ray leaves without a hit. Our function never drops a pixel. The same march gives the ground a shadow with bumps.

It goes into the TSL version of `applyParallaxOcclusion` as an option for boxes and cylinders. Same function, no second one.

## What we leave out

- The demo and its simple lighting.
- The brick texture `bricks_wall_07`: its licence is not stated in the repository.
- Spheres: a film rarely needs a brick ball.

## Weight

600 lines in total, no asset, no dependency. Costs up to 256 texture reads per pixel at full steps; not measured. Upstream's numbers: 16,128 triangles against 65,024 for real geometry (their claim). In an offline render, real displaced geometry is also affordable. That is why this idea ranks low.

## Fit

MIT. WebGL GLSL, so it is rewritten in TSL. Depends only on camera, light and height map. So one frame can be drawn alone. No randomness. Runs on Windows. One author, quiet since August 2026.

## Evidence

Read all six source files and viewed its four comparison pictures. The demo was not run.

## Following upstream

- Repository https://github.com/owenyuwono/apate, branch `main`, commit `ae62cac4ad8a27209c84dedad86b55afad27170a`, 2026-08-17T11:22:33+07:00, no release.
- `src/shell.glsl` → `applyParallaxOcclusion`: **idea**, rewritten in TSL.
- Read updates: `git diff ae62cac4ad8a27209c84dedad86b55afad27170a..HEAD -- src/shell.glsl src/sphere.frag.glsl`
- Check: a brick column against the sky must show notches in its outline and in its shadow; with the option off, the picture must equal today's.
