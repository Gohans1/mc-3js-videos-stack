# Choosing examples and checking the result

Start with [GLSL Studies](https://github.com/gokayfem/glsl-studies), the primary library for ready-to-use examples. Search the README by subject or effect and follow the preview to its source. For example, [Rain rings on a pond](https://github.com/gokayfem/glsl-studies/blob/main/liquids/lib/14_rain_rings_on_a_pond.glsl) is a GLSL fragment shader. Bring it in with `shader port` ([shadertoy-to-wgsl](shadertoy-to-wgsl.md)): move its `main` body into `mainImage` first and rename `uResolution` and `uTime` to `iResolution` and `iTime`. For a function module, check the collection’s assembly instructions and pass its common files with `--with`. Link the study you adapt and retain its applicable credit and notices.

Use the bundled examples below when the catalog is unavailable, when it lacks the effect, or when you need a local template or diagnostic. For a mixed scene, use one example for the main representation and borrow individual techniques from the others.


## Contents

- [Graphic silhouettes and pattern](#graphic-silhouettes-and-pattern)
- [Fields and surfaces](#fields-and-surfaces)
- [Geometry and built structures](#geometry-and-built-structures)
- [Landscape and plants](#landscape-and-plants)
- [Ocean and air](#ocean-and-air)
- [Underwater subjects and optics](#underwater-subjects-and-optics)
- [Illumination](#illumination)
- [Effects with persistent state](#effects-with-persistent-state)
- [Finding the implementation behind a study](#finding-the-implementation-behind-a-study)
- [Choosing library modules inside an example](#choosing-library-modules-inside-an-example)
- [Joining examples in one deliverable](#joining-examples-in-one-deliverable)

For an exact helper, run `shader examples fresnelDielectric`. It prints the library signature, the first direct call in each matching source, and any debug legend or modes declared in that file. A multipass fragment can inherit additional views from the assembled display pass. For a helper used indirectly, search its name in `wgsl/`, then look up the calling helper.

### Graphic silhouettes and pattern

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [sdf-2d-poster](../templates/sdf-2d-poster.wgsl) | `ridge`, `plant` | Use the foliage distance slice to inspect the edge at the final pixel size. Compare the layer masks if a correct silhouette disappears in the composite. |
| [pattern-swatches](../templates/pattern-swatches.wgsl) | `marble`, `crackedEarth`, `truchet` | Choose the construction that matches the motif. Follow a line across tile boundaries and reduce resolution to expose broken joins or flicker. |
| [streamline-press](../templates/streamline-press.wgsl) | `flow`, `direction`, `streaks` | Compare the velocity view with the ink direction beside the cylinder. Check both sides of the obstacle and the low-speed region before changing paper grain. |

### Fields and surfaces

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [noise-progression](../templates/noise-progression.wgsl) | `noiseStudy` | Compare candidate fields at the same frequency. The unclipped scalar view reveals saturation that a grayscale swatch can hide. |
| [noise-terrain-map](../templates/noise-terrain-map.wgsl) | `terrainMapFields` | Inspect height and river mask independently. Trace the river through the final biome map to see which features the mask actually controls. |
| [banded-agate](../templates/banded-agate.wgsl) | `field`, `phase`, `filteredStripes` | Follow a band around the crystal pocket. Mode 3 isolates core, band region and rind. Resize to see whether the fine bands average smoothly. |
| [patinated-brass](../templates/patinated-brass.wgsl) | `rolledGrain`, `sheetGrain` | Change the grain scale and watch the engraved edges. Surface breakup can change frequency while the object-local stamp geometry stays registered and deposits remain inside the stamped recesses. |

### Geometry and built structures

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [raymarch-sdf](../templates/raymarch-sdf.wgsl) | `map`, `material`, `render` | Use the distance slice for shape, IDs for ownership and steps for tracing. A hole visible in the distance slice needs a different fix from a hole that appears only on grazing rays. |
| [procedural-city](../templates/procedural-city.wgsl) | `cityProfile`, `map`, `renderCity` | Track a parcel across cell boundaries in mode 3. Compare its silhouette in mode 4 with its windows in mode 5 before changing either the march bound or facade filtering. |
| [ribbed-wreck](../templates/ribbed-wreck.wgsl) | `sandHeight`, `wreckMap` | Orbit until hull ribs overlap and inspect openings, sand contact and mode 4 at the same angle. A side silhouette can reveal a fused opening hidden in the front view. |
| [mesh-sdf-baker](../templates/mesh-sdf-baker.wgsl) | `sampledSubjectsField`, `sdOctahedronMesh`, `raymarchRefined` | Compare mode 1 (slice contours), mode 3 (sign disagreement), and mode 5 (world error / missed walls) while varying grid resolution, wall thickness, and refined vs naive stepping. |

### Landscape and plants

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [terrain](../templates/terrain.wgsl) | `terrainHeight`, `map` | Compare the height field, grazing ridge normals and step count along the horizon. Inspect the shadow view before grading a dark slope. |
| [alpine-valley](../templates/alpine-valley.wgsl) | `alpineValleyMask`, `alpineCeiling`, `traceAlpine` | Trace a skyline ray after altering ridge height. Check that the early-out ceiling still encloses the new terrain and that the material masks follow the edited slope. |
| [terrain-lod](../blood/shader_shapes/terrain.blood) | `Tree.balance`, `triangles`, `mesh` | Mesh scene in the preview page; its shaders are in `multipass/terrain-lod/`. Set Levels to `freeze`, switch Ground between `flat` and `ball`, and inspect mode 1 (grayscale), mode 2 (normals), and mode 3 (seam/LOD wireframe) across cube edges and corners. |
| [woodland-edge](../templates/woodland-edge.wgsl) | `bankDistance`, `dampGround`, `stand` | Follow a cross-section from stream to clearing. Check which species the moisture field favors and whether understory changes beneath the same crowns. |
| [cloudline-forest](../templates/cloudline-forest.wgsl) | `fir`, `projectedErrorPx` | Resize at a fixed time. Mode 4 shows which boughs switch to a crown proxy. Watch adjacent silhouettes through the transition with wind enabled. |
| [meadow-wind](../templates/meadow-wind.wgsl) | `meadowContactField`, `traceMeadowBlades` | Inspect mode 3 for the near-blade to far-cover LOD transition and mode 5 for the contact wake. Orbit or sweep `LOD_BOUNDARY` to verify continuous trail brightness and bend orientation. |

### Ocean and air

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [ocean](../templates/ocean.wgsl) | `traceOcean`, `oceanDetail`, `waveKeep` | Compare the nearest crest and the horizon in the normal and foam views. Move the camera to expose distant glint shimmer and missed grazing intersections. |
| [coastal-water](../templates/coastal-water.wgsl) | `coastBed`, `coastWaves`, `traceCoast`, `renderCoast` | Follow a ray from water entry to bed. Compare mode 1 optical path, mode 5 Fresnel and mode 6 transmission at shallow and deep points before tuning water color. |
| [salt-marsh](../templates/salt-marsh.wgsl) | `smTerrainHeight`, `smSampleField`, `smDebugOverlay`, `renderSaltMarsh` | Inspect socket edges and elevation levels in mode 1, outlet-graph reachability in mode 3, top-down WavesMask shoreline bands in mode 4, dry-levee clearance vs test tide in mode 5, and failed-seed contradictions in mode 6. |
| [volumetric-clouds](../templates/volumetric-clouds.wgsl) | `cloudDensity`, `render` | Use mode 5 for opacity and midpoint density, then mode 6 for illumination. Compare a sunlit edge and a thick core with the same exposure. |
| [sparse-fog-transport](../templates/sparse-fog-transport.wgsl) | `traceBrickRatio`, `traceNaiveRatio`, `traceQuadrature` | Switch `TRANSPORT_MODE` between brick-DDA ratio tracking, naive majorant tracking, and quadrature. Compare mode 4 evaluation cost across the empty gap and mode 5 optical depth. |
| [tide-observatory](../templates/tide-observatory.wgsl) | `landHeight`, `mainImage` | At fixed framing, vary tidal height and lunar phase separately. Mode 3 separates cloud coverage, moon illumination and land silhouette. |

### Underwater subjects and optics

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [kelp-passage](../templates/kelp-passage.wgsl) | `kelpCurtain`, `mantaShape` | Pause on a frond, then advance time. Compare tip and base motion and inspect the wildlife mask where fronds overlap the manta. |
| [sponge-shelf](../templates/sponge-shelf.wgsl) | `seabed`, `shelfField` | Inspect the bore at an oblique angle in mode 2. Inner and outer normals should show a wall with thickness around an open mouth. |
| [comb-jelly](../templates/comb-jelly.wgsl) | `waterField`, `combSurface` | Use mode 3 to track front rows, rear rows and thickness. Inspect the silhouette where the two interfaces approach one another. |
| [morpho](../templates/morpho.wgsl) | `wingOutline`, `wingColor` | Sweep the light at fixed framing and exposure. The scale return should vary while veins, pigment margin and wing outline remain registered. |
| [lensed-disk](../templates/lensed-disk.wgsl) | `diskTransfer`, `diskLight` | Use mode 3 to distinguish direct and higher-order disk images and the capture region. Check where the far side appears as the viewpoint changes. |
| [seed-head-splats](../templates/seed-head-splats.wgsl) | `splatProject2D`, `renderSplats`, `renderCurveReference` | Tilt end-on and cross the near plane while comparing mode 1 (2D ellipses), mode 4 (hit cost and near-plane fade), and mode 6 (split against supersampled curves). |

### Illumination

| Working source | Follow in the code | Review the adaptation |
|---|---|---|
| [pigment-chamber](../templates/pigment-chamber.wgsl) | `clearSegment`, `panelLight`, `wallBounce` | Move the emitter at fixed exposure. Mode 6 separates direct, left-wall and right-wall contributions. Inspect a receiver beside the sphere where visibility changes. |
| [curled-leaf](../templates/curled-leaf.wgsl) | `leafSheetY`, `leafOpticsPrimary`, `leafReferenceTransport` | Sweep the lamp across the fold at fixed exposure. Modes 1–3 separate direct self-shadowing, chlorophyll green crease bounce + thin-leaf transmission, and directly integrated reference. |

## Effects with persistent state

| Need | Follow the producer and consumer | State to preserve | Decisive check |
|---|---|---|---|
| Reaction diffusion | [Solver](../multipass/reaction-diffusion/react.wgsl) → [display](../multipass/reaction-diffusion/image.wgsl) | The solver reads the prior floating-point RG concentrations. Nearest texel reads and clamped neighbor coordinates define the boundary. The display samples the current buffer. | Restart from frame zero and compare at the same iteration. Inject a seed near an edge and inspect both concentrations to distinguish a solver fault from a palette change. |
| Cached mountain heights | [Atlas writer](../multipass/alpine-cache/bake.wgsl) → [height lookup](../multipass/alpine-cache/lookup.wgsl) | R stores height. The lookup maps bounds to texel centers, samples linearly and evaluates the exact function outside the rectangle. | Compare against the uncached valley on either side of the atlas edge. If you make the terrain editable, add invalidation for the changed parameters. |
| Sparse brick-grid volume | [Grid baker](../multipass/sparse-volume-grid/bake.wgsl) → [brick lookup](../multipass/sparse-volume-grid/lookup.wgsl) | The texture packs the 65 × 33 × 33 density lattice (`y < 165`) and `+1`-padded 16 × 8 × 8 brick majorants (`165 <= y < 173`) in `rgba32float`. | Compare brick-DDA ratio tracking against fine quadrature on the same trilinear grid (`TRANSPORT_MODE` 0 vs 2), and confirm zero bound violations in mode 4/6. |
| Room radiosity | [Iteration](../multipass/room-radiosity/solve.wgsl) and [patch transport](../multipass/room-radiosity/transport.wgsl) | A 20 × 4 texture stores diffuse patch radiance. Each iteration gathers from the previous one. The moving lamp changes the lighting solution. | Inspect direct-only, first bounce and converged views at fixed exposure. Move the lamp while paused and check when the old solution is replaced. |
| Relightable leaf transfer | [SH atlas baker](../multipass/curled-leaf-transfer/bake.wgsl) and [atlas lookup](../multipass/curled-leaf-transfer/lookup.wgsl) | A 512 × 64 `rgba16float` texture stores 16 real SH bands (L=0..3) separately for front and back arriving irradiance over 32 × 32 leaf UV texels, baked once on load. | Compare Transfer reconstruction (SH-L2), Coarse proxy (8×8), Order-3 SH and 24-ray Reference under bright grazing light across the crease. Inspect mode 6 for error and negative-lobe ringing. |
| Grass contact field | [Toroidal solver](../multipass/grass-contact/contact.wgsl) → [meadow LOD display](../multipass/grass-contact/image.wgsl) | A 128 × 129 `rgba32float` texture stores world-anchored `(disp.x, disp.z, weight, packedVel)` plus `currOriginCell` in row `y=128`. Fixed `1/60` s steps clear newly exposed rows/cols. | Teleport `PROBE_X`/`PROBE_Z` beyond 32 m to verify zero stale tracks, replay at 30 vs 120 FPS via `VIEWER_API.step`, and inspect the trail across `LOD_BOUNDARY` in modes 0, 3, and 5. |
| Baked 3D mesh SDF | [Slice atlas baker](../multipass/mesh-sdf-volume/bake.wgsl) → [refined tracer](../multipass/mesh-sdf-volume/image.wgsl) | A 1024 × 512 `rgba16float` texture packs 128 × 64 × 64 isotropic Z-slices (8 × 8 tiles) with linear filtering. Re-bakes when wall thickness or cutaway changes. | Compare mode 5 missed-wall markers under refined vs naive stepping and lower wall thickness below one voxel to observe expected thin-wall collapse. |
| 2D JFA slice | [Jump flood pass](../multipass/jfa-2d-slice/flood.wgsl) → [error display](../multipass/jfa-2d-slice/image.wgsl) | Ping-pong 256 × 256 `rgba32float` textures carry seed coordinates in RG, valid flag in B, and sign in A across 10 JFA+1 passes. | Inspect mode 0 split comparison and mode 4 pixel-error heatmap while sliding `SLICE_Z` to characterize seed quantization and jump artifacts. |

**Diagnosing an atlas seam.** The [scene file](../multipass/alpine-cache/scene.json) joins the writer and the lookup with [shared bounds](../multipass/alpine-cache/domain.wgsl) and the exact height function of the alpine template. Plot signed cached-minus-exact height along all four edges, sampling boundary texel centers and points halfway between them. Expect agreement at the centers within storage precision. Between centers, linear interpolation can leave a residual even with the correct coordinates. Compare normals at fixed lighting if heights agree but the seam remains visible. The atlas is a fixed 1536 × 1536: to exercise invalidation, change its size in the scene file.

## Finding the implementation behind a study

Use [subject routing](subject-routing.md) for subjects without a dedicated template and the [library index](library-index.md) for exact helper signatures. For a combination, write down what crosses between examples (world units, hit depth, material ID, velocity, transmittance, or previous-frame state). Test that interface before adjusting surface detail.

For whole engines (mesh generation, wildlife, weather, streaming, editors), read `worlds/README.md` in the upstream [shader-skills](https://github.com/gokayfem/shader-skills) repository. Here, [world rendering](world-rendering.md) describes the portable studies and [frame budgets](frame-budgets.md) covers timing and quality settings. Identify which engine inputs or passes the target host supplies before adapting a technique.

## Choosing library modules inside an example

Read the [function index](library-index.md) for signatures. Use the groups below when a template has the right representation but one stage needs replacing. The module source documents units, assumptions and dependencies.

| Operation | Module sources | What to verify at the call site |
|---|---|---|
| Place or trace a feature | [common](../wgsl/common.wgsl), [camera](../wgsl/camera.wgsl), [splat](../wgsl/splat.wgsl), [intersect](../wgsl/intersect.wgsl), [raymarch](../wgsl/raymarch.wgsl) | Check world versus view space, whether ray direction has unit length, and whether returned distances use the same ray origin. Inspect hit depth or step count. |
| Construct a silhouette | [sdf2d](../wgsl/sdf2d.wgsl), [sdf3d](../wgsl/sdf3d.wgsl), [domain](../wgsl/domain.wgsl), [operators](../wgsl/operators.wgsl) | Evaluate the primitive in local space. Check sign, bounds after deformation and neighboring copies. Inspect a slice through the join. |
| Distribute and filter detail | [hash](../wgsl/hash.wgsl), [noise](../wgsl/noise.wgsl), [pattern](../wgsl/pattern.wgsl), [architecture](../wgsl/architecture.wgsl) | Choose stable IDs for variation. Set the frequency in the intended coordinate space and filter against the pixel footprint. Track one parcel or motif during a camera move. |
| Transport light | [shading](../wgsl/shading.wgsl), [transfer](../wgsl/transfer.wgsl), [atmosphere](../wgsl/atmosphere.wgsl), [volume](../wgsl/volume.wgsl), [water](../wgsl/water.wgsl), [relativity](../wgsl/relativity.wgsl) | Follow the path that carries light to the camera. Check which functions expect a direction toward the light, a path length, an extinction coefficient or a dimensionless orbital radius. Isolate each contribution before grading. |
| Finish and inspect the image | [color](../wgsl/color.wgsl), [tonemap](../wgsl/tonemap.wgsl), [post](../wgsl/post.wgsl), [debug](../wgsl/debug.wgsl) | Trace linear and encoded values through exposure, tone mapping, antialiasing and display. Compare an intermediate field with the final image at the same pixel. |

## Joining examples in one deliverable

**A rocky inlet with a flooded street.** Start with `renderCoast` for the water interface and `cityProfile` for parcel massing. Compare the nearest positive water, building and exposed-land hits along the same primary ray. For transmitted light, evaluate submerged geometry along the refracted ray from the water entry point. Use the traveled underwater distance for attenuation. Trace the building on the reflected path too, so the wall above the water can appear in its reflection. Borrow the building mass without importing the city’s repeated parcels and ground plane. Test with one striped box partly underwater. Freeze time and translate the camera to check the dry silhouette, bent submerged stripes and reflected wall. Then hold the camera still and advance the waves before adding facades and foam.

**An engraved brass emblem for a moving camera.** Use the 2D field from the chosen motif to define the groove and the stamped-sheet study to turn groove depth into a normal. Keep the design in the object's coordinates. Compute its pixel footprint at the projected size. First hold the camera still and move the light to inspect relief. Then hold the light still and move the camera away. If thin strokes sparkle, inspect the filtered coverage before increasing roughness.

**A fly-through with cached terrain and trees.** Use the alpine lookup for heights and the woodland study for founder positions and wetness. Query terrain at each founder's world coordinates. The layered fir study demonstrates projected-size detail selection in a composed view. A free-moving camera needs world-space trees projected by its own camera. Fly the same path with exact and cached heights, across the atlas edge and back. Compare root positions, silhouette changes and cold versus warm frame times separately.

**A glowing translucent swimmer.** The comb jelly gives front and back optical events. The kelp study gives occluding silhouettes and suspended particles. To let the camera swim around the subject, derive positions along each camera ray, order the water segments and surfaces by depth, and apply attenuation per segment. Start with a bright stripe behind the swimmer and one frond crossing in front. Test which stripe segments transmit, which frond segments hide the animal, and how thickness changes at the outline before grading the water.
