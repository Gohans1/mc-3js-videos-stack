# Research studies for procedural art

Choose a technique by the change that should remain visible in motion. The preview page has controls for the camera elevation, wingbeat, optical period, side light, cylinder radius and reaction rates of the relevant studies. Build it with `shader view -o studies.html` and open the file in Chrome.

## Contents

- [A black hole with a visible far side](#a-black-hole-with-a-visible-far-side)
- [A butterfly that flashes blue](#a-butterfly-that-flashes-blue)
- [A comb jelly under side light](#a-comb-jelly-under-side-light)
- [An engraving made from a velocity field](#an-engraving-made-from-a-velocity-field)
- [Grow a pattern with feedback](#grow-a-pattern-with-feedback)
- [Cache a landscape across camera motion](#cache-a-landscape-across-camera-motion)
- [Tidal inlet with sluice gate and mobile sediment](#tidal-inlet-with-sluice-gate-and-mobile-sediment)
- [Grass contact field across LOD](#grass-contact-field-across-lod)
- [Compare sparse volume estimators on a brick grid](#compare-sparse-volume-estimators-on-a-brick-grid)
- [Crack-free 2:1 mesh terrain from orbit to ground](#crack-free-21-mesh-terrain-from-orbit-to-ground)
- [Bake a triangle mesh to a 3D SDF with an error budget](#bake-a-triangle-mesh-to-a-3d-sdf-with-an-error-budget)
- [A seed head built from anisotropic 3D Gaussians](#a-seed-head-built-from-anisotropic-3d-gaussians)
- [How much light transport to store for a leaf](#how-much-light-transport-to-store-for-a-leaf)

## A black hole with a visible far side

Start with `templates/lensed-disk.wgsl`. A null geodesic stays in a plane through the black hole. In units of the Schwarzschild radius, set (u=1/r) and integrate (u''=1.5u^2-u) with respect to orbital angle. A radial basis and its perpendicular in that plane reconstruct the ray in 3D. Disk-plane crossings recur every π radians. Evaluate the radius at the crossing angle, accept emitting material between 3 and 13 Schwarzschild radii, and continue tracing through the empty inner gap.

Lower the camera elevation until the direct face becomes a narrow band. The back of the disk should still arch above the shadow. In diagnostic view 3, blue marks an emitting crossing after at least half a turn. The GPU tests bracket the capture threshold on both sides of the critical impact parameter. The material uses an artistic radial temperature profile and orbiting filaments. A spinning black hole requires a different spacetime. Bruneton uses precomputed beam tracing and pixel integration for stellar images. This example uses fixed-step RK4, one ray per pixel and procedural stars. [Bruneton, 2020](https://arxiv.org/abs/2010.08735)

**Animate the gas at a fixed camera.** Use the `lensed-disk-transfer` scene. A full-resolution RGBA32F texture retains either the disk intersection and frequency shift, the escape direction, or a capture tag. New animation times only evaluate emission and background shading. Editing camera elevation or resolution invalidates the texture. A 100-frame fixed-camera shot integrates each pixel’s orbital path once. Pixel shading, sampling and display still run on every frame. For continuous camera motion use direct tracing or a camera-independent transfer table.

**Try another shot.** Keep the camera nearly edge-on, reduce the disk’s outer radius and use diagnostic view 3 to isolate the secondary image before grading it. For a high-contrast starfield, supersample the background where the lens compresses it into arcs.

## A butterfly that flashes blue

Start with `templates/morpho.wgsl`. The leading and trailing wings have separate outlines. Veins and the dark border belong to the wing coordinates. The blue return responds to the tilt of each wing, local curvature, and variation among scale orientations. Its peak wavelength follows an effective periodic-stack model. The sample maps that peak to a restricted blue–cyan palette.

Pause the viewer and change the layer period. The blue membrane should change while the border stays dark. Restart the wingbeat and watch the two sides flash at different times. A full Morpho scattering model would include the distribution of lamellar heights and directions. Scale curvature also changes how widely a flash is visible. [Kinoshita et al., 2002](https://forma.katachi-jp.com/abstract/1702/17020103.html) · [Morpho wing-scale curvature study](https://doi.org/10.1098/rsbl.2024.0358)

**Try another shot.** Make a close crop of one wingtip at grazing incidence. Broaden the distribution of scale tilts while keeping the dark apical spots fixed. Compare images at the same point in the wingbeat.

## A comb jelly under side light

Start with `templates/comb-jelly.wgsl`. An analytical ellipsoid gives both interfaces and the length of the underwater light path. Evaluate eight meridians at each interface. Vary plate orientation along latitude in a traveling wave. Composite the far rows through the gel first and add the near rows last. The study uses a procedural spectral palette to represent the color change caused by the beating cilia.

Set **Side light** to zero while paused. The colored rows disappear and the surrounding water and body rim remain visible. In view 3, red and green distinguish the two interfaces. The rim models scatter and the offset background approximates weak refraction. The measured organ has a coherent ciliary structure. The shader resolves the row pattern at body scale. [Optical properties of the iridescent organ of Beroë cucumis](https://doi.org/10.1103/PhysRevE.73.041916)

**Try another shot.** Rotate toward the long axis and track one wave from pole to pole with a narrow moving light. Keep rear-side contrast lower so the direction of travel stays legible.

## An engraving made from a velocity field

Start with `templates/streamline-press.wgsl`. A uniform stream plus a doublet gives tangential flow at the boundary of a cylinder. Integrate short streamlines forward and backward from each pixel. Average paper noise along those paths with a tapered kernel. This produces marks aligned with the flow even where it turns sharply. Use physical speed separately from tracing direction: direction determines the engraving strokes and the potential controls moving accents.

Change the radius while watching the stagnation points. Strokes should bend around the obstacle and realign downstream. The symmetric field describes steady inviscid flow. To depict alternating shed vortices, supply a time-dependent velocity field or a simulated velocity texture. `QUALITY 1` halves the tap count in both tracing directions. [Cabral and Leedom, 1993](https://www.osti.gov/servlets/purl/10185520-hIb0EP/) · [MIT cylinder-flow derivation](https://web.mit.edu/fluids-modules/www/potential_flows/Lectures/lec10/lecture10.pdf)

**Try another shot.** Replace the velocity field with wind sampled from a map, then paint paths crossing a single mountain pass. Keep the source noise stable over time and use the kernel length to control the stroke length.

## Grow a pattern with feedback

Use `multipass/reaction-diffusion/`. Buffer A stores concentrations U and V in red and green. One Euler step adds diffusion from a four-neighbor Laplacian, the reaction UV², feed and removal. The image pass derives normals from concentration differences and lights the pattern like raised ink. The viewer advances five fixed steps per displayed frame. Reset replays the deterministic initial field. A pointer stroke seeds new material.

`multipass/reaction-diffusion/scene.json` gives the solver a pair of floating-point textures: `react.wgsl` loads whole texels of the last step and writes the next, and `image.wgsl` samples the result with linear filtering. A pass can never read the texture it writes. The grid is 320 × 180 whatever the display size.

Change feed or removal while running. Give the field several hundred steps to respond. The test compares the initial state with step 400, checks that the concentrations remain finite and checks reset against the original field. Parameter values depend on the time step, diffusion coefficients and stencil. [Pearson, Complex Patterns in a Simple System](https://arxiv.org/abs/patt-sol/9304003)

**Try another shot.** Keep the same initial seed and render the field once as flat pigment and once with raking light. This isolates pattern formation from the material used to show it.

## Cache a landscape across camera motion

The `alpine-cache` scene joins the alpine template with `domain.wgsl` and `lookup.wgsl`, whose `alpineHeight` replaces the template's own. `bake.wgsl` saves the world-space height field once, into one 1536 × 1536 `rgba16float` texture with linear filtering, clamped edges and no mipmaps.

This example uses one fixed rectangle. Inside it, bilinear interpolation changes fine ridges and consequently some normal and shadow samples. Outside it, the image shader evaluates the original terrain. Elevation textures are also the underlying representation in GPU geometry clipmaps, where nested levels update around the camera. For a much longer route, that moving representation would avoid falling back to procedural evaluation. [Asirvatham and Hoppe, GPU-based geometry clipmaps](https://hhoppe.com/proj/gpugcm/)

To compare a change, run `shader shoot alpine-valley alpine-cache --bench 60` at a few `--time` values. It draws both and prints their frame times. Compare on the target GPU at the intended display and atlas resolutions.

## Tidal inlet with sluice gate and mobile sediment

Use `multipass/tidal-inlet/`, whose `scene.json` declares the passes. Three pairs of `rgba32float` textures read by whole texels (`flux`, `state`, `diag`, default `256 × 144`) advance on a fixed clock (0.008 s a step, 4 steps a frame) across a `48 m × 32 m` meandering marsh inlet (`X ∈ [-24, 24]`, `Z ∈ [-16, 16]`) bisected by a stone sluice weir at `x = 0`:

1. `flux.wgsl` computes non-negative 4-pipe outgoing volumetric fluxes (`m^3/s`) using Audusse hydrostatic face reconstruction across `z_f = max(max(b_self, b_nbr), y_gate_face)` (zero spurious flow on wet-dry banks and closed gates) and Lisyarus-style per-cell outflow scaling `K = min(1.0, h * dx * dz / (dt * sum(out)))` so depth never goes negative.
2. `state.wgsl` updates water depth conservatively, tracks bank wetting/drying (`wetness`), and—when `SEDIMENT_RATE > 0`—advects suspended sediment upwind along exact `flux.curr` with erodibility-weighted scour and deposition that keeps masonry (`inletErodibility == 0`) untouched and preserves `bed + sediment`.
3. `diag.wgsl` records velocity `(vx, vz)` and cumulative boundary water/sediment ledgers (`m^3`), reset at `frame.index == 0`.
4. `image.wgsl` raymarches the heightfield, SDF masonry piers, liftable steel sluice gate, Fresnel/Beer-Lambert water optics, turbidity, and six diagnostic modes (`DEBUG_MODE 0..5`).

Switching `INIT_MODE` to `3` and resetting keeps the evolved bed for a second flood over the altered channel. ([Audusse et al., 2004](https://doi.org/10.1137/S1064827503431090) · [Mei, Decaudin and Hu, 2007](https://dl.acm.org/doi/10.5555/1338439.1338496) · [Lisyarus](https://lisyarus.github.io/blog/posts/simulating-water-on-gpu.html))

## Grass contact field across LOD

Use `multipass/grass-contact/` for persistent contact simulation or `templates/meadow-wind.wgsl` for a single-pass wind-and-wake baseline. Buffer A stores a 128 × 128 world-anchored toroidal grid (plus a metadata row `y = 128`) in `RGBA32F`: `.rg` holds horizontal displacement, `.b` holds contact weight, and `.a` holds arithmetic-packed velocity. On every fixed `1/60` s step, Buffer A centers the grid on the probe, clears newly exposed rows/columns (or the full grid on teleport), applies contact deflection, and advances critically damped recovery (`foliageContactStep`). The Image pass feeds the sampled displacement and weight into `foliageCombineWindContact` and `foliageDeformPoint` for near 3D blades, and applies `foliageCoverNormal` and `foliageCoverAO` to far ground cover so trails survive crossing the LOD boundary.

In the preview page, use `PROBE_MODE`, `PROBE_X`, `PROBE_Z`, `LOD_BOUNDARY`, and camera/sun sliders (or URL parameters, `VIEWER_API.step(dt)`, or `shader shoot --set NAME=VALUE --steps N`) to test teleportation, 30 vs 120 FPS fixed-step replay, and LOD boundary transitions.

## Compare sparse volume estimators on a brick grid

Start with `templates/sparse-fog-transport.wgsl` for the single-pass analytic sun-shaft field, and `multipass/sparse-volume-grid/` (the same template, joined with a baked grid by `scene.json`) for the baked 64 × 32 × 32 cell lattice (`65 × 33 × 33` samples) and `16 × 8 × 8` `+1`-padded brick majorant atlas. Two narrow fog strands sit at `x ≈ -1.42` and `x ≈ +1.42` with a strictly zero gap across `x ∈ [-0.82, +0.82]`.

Switch `TRANSPORT_MODE` between brick-DDA ratio tracking (`0`), naive global-majorant ratio tracking (`1`), and deterministic fine-step quadrature (`2`), and vary `WORK_CAP` to observe finite-cap bias versus unbiased ratio tracking. Use mode 4 to inspect density evaluation cost and bound-violation/cap-exit flags, mode 5 for optical depth, and mode 6 for estimator error against quadrature. The grid is `rgba32float`, which WebGPU does not filter: load whole texels and interpolate in the shader.

## Crack-free 2:1 mesh terrain from orbit to ground

Select **Terrain Lod** in the preview page. The shaders and the renderer are in `multipass/terrain-lod/`; the quadtree and the patches are Blood, in `blood/shader_shapes/terrain.blood`, built to WebAssembly. The study runs a 2:1 balanced quadtree on a flat map (`ground=flat`) and on the six faces of a cube-sphere (`ground=ball`) with explicit 2-slot edge neighbor tracking, 16-case stitched index buffers, neighbor-LOD normal repair, and canonical 3D direction sampling across all 12 cube edges and 8 cube corners. Set **Levels** to `freeze` to move the camera over fixed patches, or to `every-seam` to put different levels on every cube edge, and look at **Neutral grayscale** and **Seam / LOD wireframe** for cracks and lighting seams. The tests in `terrain.blood` measure both: the gap between neighbours is zero and their normals agree. [hello-terrain (`balance2to1.ts`, `seams.ts`)](https://github.com/kenjinp/hello-terrain/blob/b203ef2b38224af7179a1213fca34cff66a60def/packages/three/src/quadtree/balance2to1.ts) · [SimonDev (`ProceduralTerrain_Part10`)](https://github.com/SimonDevYoutube/ProceduralTerrain_Part10/blob/09448f7cf6fa98a624cb50999109cafd378295a8/src/terrain-builder-threaded-worker.js)

## Bake a triangle mesh to a 3D SDF with an error budget

Start with `templates/mesh-sdf-baker.wgsl` (single-pass isotropic trilinear voxel sampling + exact 8-triangle octahedron via `udTriangle` and `triangleSolidAngle`) or the two-pass `multipass/mesh-sdf-volume/` study (128 × 64 × 64 isotropic mesh SDF baked into a 1024 × 512 `rgba16float` Z-slice atlas and traced via `sampleSdfAtlas` and `raymarchRefined`). For a mesh of your own, `shader sdf model.obj --cells 64 -o field.f32` finds the nearest triangle through a box tree, takes the sign from angle-weighted normals, checks every sign against rays along three axes and a sample of them against the winding number, and prints the constants `sampleSdfAtlas` needs. It refuses a mesh that is open or inside out.

Compare **Refined stepping** (`STEP_MODE = 1`, conservative narrow-band stepping + 6-step zero-crossing bisection) against naive sphere tracing (`STEP_MODE = 0`), and lower **Wall thickness** below one voxel in view 5 to expose missed walls and sign collapse. Keep 2D Jump Flooding (`multipass/jfa-2d-slice/`, `jfaStep2D` + `jfaDistance2D`) as a 2D slice experiment and inspect view 4 (pixel error heatmap) to characterize seed quantization and jump artifacts. [Garrett Johnson, three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) · [XorDev, GM_JFA](https://github.com/XorDev/GM_JFA)

## A seed head built from anisotropic 3D Gaussians

Start with `templates/seed-head-splats.wgsl` and `wgsl/splat.wgsl`. Subpixel plant filaments shimmer or vanish under camera motion when point-sampled. Each coma strand is partitioned into oriented anisotropic 3D Gaussians (`splatCov3DAxis`), transformed to view space, checked against the near plane before Jacobian division, projected to 2D ellipses (`splatProject2D`), validated for finite positive eigenvalues (`splatValidCov2D`), and clamped to a minimum screen footprint with energy-preserving opacity compensation (`splatClampFootprint`).

Compare the real-time depth-sorted splat renderer (`RENDER_MODE 0`) directly against the supersampled exact curve reference (`RENDER_MODE 1`, `DEBUG_MODE 6` split) on the exact same strand positions. Tilt `CAMERA_TILT` toward 1.55 rad for end-on foreshortening and lower `CAMERA_DIST` below 1.1 to cross the near plane without giant quads or holes. [Zwicker et al., 2002](https://doi.org/10.1109/TVCG.2002.1021579) · [Kerbl et al., 2023](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) · [MichaelMoroz/VRChatGaussianSplatting](https://github.com/MichaelMoroz/VRChatGaussianSplatting/blob/b9e3db370ce017460eeb96e70ddc6a7c3eeb48c1/Shaders/GSMath.cginc#L74)

## How much light transport to store for a leaf

`multipass/curled-leaf-transfer/` stores real spherical harmonics to order 3. The table shows what other sizes would give. It comes from an offline comparison on a 32 × 32 grid with 72 training lamps, tested on 24 other lamps against a 512-sample reference (whose own noise is 0.0008):

| Stored | Size | RMS error | Worst error in the crease |
|---|---:|---:|---:|
| 8 × 8 coarse grid | 7 KB | 0.046 | 0.27 |
| Order 2 | 108 KB | 0.041 | 0.28 |
| Order 3 | 192 KB | 0.035 | 0.25 |
| Order 4 | 300 KB | 0.033 | 0.23 |
| Order 2 + 6 fitted lamp terms | 133 KB | 0.030 | 0.24 |

Six terms fitted to the lamp direction beat two more orders for less memory, but they belong to one leaf and must be fitted again when its shape changes. The crease error is mostly direct light: when only the bounced light is stored, order 2 has a worst crease error of 0.06 instead of 0.28. Trace the lamp's own shadow where the crease is close to the camera.
