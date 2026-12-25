# Survey: water, sky and weather

Seven repositories, the two worlds inside `gokayfem/shader-skills`, and four parts handed over by the survey refs-tools. Read on 2026-12-25. Full notes are in `reference-repos/`; two programs are in `install-later/`. Every folder of every source has a verdict in [refs-water-sky-coverage.md](refs-water-sky-coverage.md). No product code was changed.

## In short

- **Beach: swash.** It looks real, it is WGSL on our three.js version, and it is far ahead of what we have.
- **Open sea: two sources together.** WateryJS lays out the waves, swash sets how high and steep they are. Neither is enough alone.
- **Sky and clouds: cloud-atlas.** One physical model for air, clouds and the light on the scene.
- **Storms: AllWeatherJS.** Lightning a director can place, drawn at any moment.
- **Boats and streams: WateryJS.** Good movement and tests; its pictures are too stylised.
- **Our sea has a fault.** Its waves are four times too high for the wind, or more; see "Faults found in our own code".
- Two notes in swash help the port **today**; see "Use now".

| Repository | Commit, date, version | Verdict | In one line |
| --- | --- | --- | --- |
| Zicore/swash | `339d120f`, 2026-12-18, no release, package 0.1.0 | take parts | Shore, short waves, underwater view |
| Michalogene/cloud-atlas | `e0efbc89`, 2026-12-23, no release, package 2.0.0 | take parts; tool optional | Sky, clouds and the light they give |
| maxliebscher/AllWeatherJS | `e93a83d0`, 2026-12-23, no release, package 0.3.0 | take parts | Lightning, storm fronts, far rain, sunbeams |
| maxliebscher/WateryJS | `cd086ac6`, 2026-12-24, 96 commits after v0.8.4 | take parts | Boats, long waves, streams; not its look |
| apekshik/anywater | `071bc067`, 2026-12-21, 2 commits after v0.2.0 | take parts | How to bake a beach; three CC0 recordings |
| lovisdotio/cloud-lab | `ca81df11`, 2026-12-14, no release, package 1.0.0 | take parts | One idea: store a cloud's light once |
| karanganesan/ocean-live | `8b25939f`, 2026-12-18, no release | skip | Apple only; two ideas noted |
| shader-skills `worlds/` | `6b5b79a6`, 2026-12-14 | take parts | Shared wind, cloud shadows, rain rings |

Full hashes are in each repository's file. Those of the two worlds and the handed-over parts are at the end of this one.

## Best source for each subject

"Ours" names the function I opened and read. The last column says what happens to it: **replace**, **extend**, or **keep apart** because it does another job.

| Subject | Best source | Ours today | Do |
| --- | --- | --- | --- |
| Shore break and wet sand | swash | `shoreY` in `water-fft.ts`: a line moved by a sine | replace |
| Open sea, shape and height | WateryJS layout, swash calibration | `createFftOcean`: right idea, but waves far too high and some counted twice | replace, under the rule below |
| Foam that stays and drifts | swash | Foam appears only where the surface folds at that moment | replace |
| Height of the water at a point | WateryJS `probes.js` | `sampleHeight`: 24 waves, no sideways correction | replace |
| Floating things | WateryJS; swash for small bodies | `bakeBuoyancy`: one point | replace |
| Wake at sea | WateryJS | None at sea. `createRiverWater` draws four straight wakes | keep ours for calm rivers, extend with a curved path |
| River: how it looks | **ours** | `createRiverWater`: moving ripples, mirror image, view to the bed, light patterns | keep |
| River: how it flows round stones | WateryJS `reach.js` and friends | The caller must supply the current; no rise at a stone, no eddies | extend |
| Puddle | **ours** | `createWetGround`: real mirror image, ripples. It does not darken the ground around it | keep |
| Pool, far simple water | **ours**, as the cheap choice only | `createAnalyticWater`: sums of waves, but its sky reflection is three fixed colours | keep apart |
| Splash of an object | **ours** | `createWaterSplashes`: a function of time; its column is solid, not a thin sheet | keep |
| Water colour | **ours** | `jerlov-water.json`, measured data | keep |
| Underwater light and shafts | swash, plus the shadow test from `dive` | `createUnderwaterRig`: flat planes. `createUnderwaterGodRays`: ignores objects and depth | replace |
| Waterline on the lens, film after a dive | swash | None | new |
| Rain drops on a lens or window | **ours** | `RainGlassEffect`, `createRainGlassMaterial`: drops, trails, refraction, functions of time | keep apart |
| Cloud shape and light | cloud-atlas | `createVolumetricCloudDome`, `createCloudLayer`: dark blobs, only from the ground, colours not from the sky | replace |
| Sun, sky and distance haze | cloud-atlas | `createPhysicalSkyDome`: one bounce, sunset burns out. The colour of distant fog is set by hand, not worked out from the air | replace the dome |
| Close single cloud or smoke | **ours** | `createVdbVolume`: real volume data, fire colours; does not see the scene's shadows | extend with stored light |
| Cloud shadows on the ground | Solstice | `cloudShadows` in `gobo.ts`: a moving pattern that ignores the clouds | replace |
| Sunbeams outdoors | AllWeatherJS | None that read the clouds | new |
| Sunbeams in a room | **ours** | `VolumetricFogPass`: objects, blinds and spotlights cut the light | keep apart |
| Real photographed sky | **ours** | `createDualHdriSky`. Still first choice for a normal outdoor shot with a still sun | keep |
| Sun position, dusk, stars | **ours** | `day-night.ts` follows real astronomy | keep |
| Sky saved as light | cloud-atlas | We light from pictures and from small scenes; nothing saves a drawn sky as an HDR picture | new |
| Rain and snow near the camera | **ours** | `createRainSheet`, `createDepthSnowField`: functions of time, with roofs and headlights. Two faults, see below | extend |
| Rain rings on water | Solstice | In puddles; on `createRiverWater` only where the caller puts them; none on the sea | extend |
| Fog near the ground | **ours** | `applyHeightFog`, `VolumetricFogPass` | keep |
| Storm front, far rain | AllWeatherJS | None | new |
| Lightning | AllWeatherJS for shape and glow | `createStormLightning`: 2 to 4 seeded flashes, no leader, no afterglow, clouds stay dark | replace the drawing, keep its random rhythm |
| Thunder timing | **ours** | delay from distance, with recorded sound | keep |
| Wind | Solstice | Grass, trees, snow, rain, leaves and water each have their own | replace |

Our water surfaces also overlap each other: `createWaterSurface`, `createAnalyticWater`, `createRiverWater` and `createFftOcean`. The port should end with three: sea, river, and one cheap surface. `createWaterSurface` is the one to drop.

## Faults found in our own code

Found while comparing. Nothing was changed. Whoever ports these files must not copy them.

1. **The sea is far too high.** At 8 m/s of wind the waves of `createFftOcean` come out at 4.6 m, where the measured value for that wind is about 1.0 m. At 15 m/s they are 8.5 m instead of 2.1 m. Four causes multiply: neighbouring wave bands overlap, the spread over directions adds up to 1.98 instead of 1, each wave is added in both directions, and the starting curve is on the high side. Checked by adding up every wave of one band by hand.
2. **Boats float on another sea.** `sampleHeight` gives 1.9 m at 8 m/s while the drawn sea has 4.6 m, because it uses 24 waves of each band.
3. **Rain streaks ignore the shutter.** They are always 0.62 m long. At 1/48 s a drop falls about 0.32 m.
4. **Rain and snow jump when the wind changes.** Both multiply the wind by the time since the start.
5. **`createUnderwaterGodRays` is hidden by any object in front of its back wall**, even the light that lies before the object.

## Use now

`docs/notes/three-cookbook.md` in swash (`339d120f`) describes how three.js r187 with WebGPU really behaves: own textures inside materials, WGSL, compute, shadows, temporal anti-aliasing, timestamps, and a table of traps. Whoever builds `gpu-core` or ports `film-stage` should read it first. The clone is in `E:\mc-webgpu\ref\repos\Zicore__swash`. Its speeds come from an RTX 5090. Check each claim before relying on it, and do not copy the file here.

`docs/notes/look-targets.md` in the same place lists measured beach brightness. It can check any beach picture today.

## Two rules for all categories

**1. A frame may not depend on the frames drawn before it.** Several sources step forward or blend with old frames. Each category has a line "One frame alone" that says how that is avoided, with passes and cost. The test is always the same: draw a shot in order, then in shuffled order, and compare the pixels.

**2. Old code leaves only when the new one has won.** For sky and sea, building straight from the new source is allowed, without translating the old file first. But the old code is what the port must match until a side-by-side picture, in the same scene and the same weather, shows that the new one is better. For the sea that means 8 and 15 m/s. After that the old code is removed, not kept beside the new.

Costs marked "measured" come from a page's own counters on our RTX 3060 at 1280 × 720. Costs marked "estimate" are worked out from them.

## Categories to build, best first

### 1. sky: air, clouds, their shadows and the light they give

- **Gain:** any hour and weather, with clouds that look real from the ground, inside and above. Clouds, haze, shadows on the ground and light on faces all agree. Aeroplane, mountain and storm shots become possible.
- **Source:** cloud-atlas `e0efbc89`:
  - air: `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts`
  - clouds: `src/shaders/{cloudFieldGLSL,skyscapeCloudShader}.ts`, `src/weather/CloudTextures.ts`, and the noise in `src/shaders/cloudShader.ts`
  - how they are put together: `src/shaders/skyCompositeShader.ts`, the order of passes in `src/scene/CloudEngine.ts`, the settings in `src/weather/{VolumetricCloudSystem,WeatherSystem}.ts` and `src/sky/SkyRecipe.ts`
  - HDR export: `captureEquirectangularHDR` in `CloudEngine.ts`, `src/export/SkyExporter.ts`
  - Cloud shadows: Solstice `crates/solstice-render/shaders/clouds/shadow.wgsl`. Only its loop is used; the density it reads must come from the cloud-atlas field.
  - Sunbeams: AllWeatherJS `sunWindow` in `src/clouds/sunbeams.js`; see "Light shafts".
  - WGSL examples of the same air model: Solstice `shaders/common/atmosphere.wgsl`, `shaders/sky/luts.wgsl`, and swash `src/render/sky/`.
- **Target:** new `packages/film-stage/src/{atmosphere,clouds,sky-light}.ts`; entries in Blood Studio's panels and `skill-data/lighting`.
- **Replaces:** `createPhysicalSkyDome`, `createVolumetricCloudDome`, `createCloudLayer` and the `cloudShadows` pattern in `gobo.ts`, under rule 2. Keep `createDualHdriSky`, stars, moon and `day-night.ts`.
- **One frame alone:** not as shipped. `renderConvergedFrames` clears the picture history, but keeps its counter of random offsets, and the wind is added up step by step. Its blending also lets the first noisy pass weigh about 40 % after 16 passes. For films:
  - draw a fixed number of passes, always with the same list of offsets from 0, and give each the same weight. The HDR export already works this way.
  - work out the cloud drift from the shot's wind curve
  - switch off the automatic quality, which follows the speed of the computer
  - **Cost:** 16 passes, estimate 65 to 75 ms at 720p and about 160 ms at 1080p. One pass of 4.0 to 4.7 ms is measured, looking up from 320 m and above the clouds. Compare 8, 16 and 24 passes by eye first.
- **HDR light:** the export draws a sea in the lower half and multiplies by the exposure. For lighting, put our ground colour there and divide the exposure out.
- **New weight:** no dependency. About 120 KB of shaders and texture makers to rewrite.
- **Licence:** MIT notices of cloud-atlas, SamG-Coder and AllWeatherJS.
- **Compare:** noon, sunset, overcast and above the clouds, beside today's domes and beside a Poly Haven photograph with the same sun height. Then a landscape with a cloud crossing the sun: ground, trees and haze must darken together. Check numbers from nanolize (see its section): blue sky gives about 7 % of the sun's light at sea level.
- **Needs:** `gpu-core`, and lights and shadows ported. Agree the brightness scale with whoever ports exposure, because cloud-atlas has no physical units.
- **First step:** air alone, with haze and the HDR export. It is useful by itself. Then clouds, then shadows and sunbeams.
- **Doubt:** small cloud pieces look like cotton in places. cloud-lab draws finer edges; use its pictures as the target. If a film shot is static, a photographed sky still wins.

### 2. shore: waves that break, wet the sand and leave foam

- **Gain:** a beach that passes for real footage. This is the largest visible jump in the survey.
- **Source:** swash `339d120f`:
  - water: `src/sim/{Water.ts,water.wgsl,surf.wgsl}`, `src/shaders/foam.wgsl`, `src/ocean/{seaSample,longwaves}.ts`
  - wet sand: `src/sim/Sand.ts`, `src/sim/sand/`, `src/sim/SolidMap.ts`, `src/shaders/{sand,noise}.wgsl`
  - drawing: `src/render/materials/`, `src/render/foam/`, `src/render/sand/`, `src/render/common.wgsl`
  - Method for a loop: anywater `071bc067`, `shoreline/bake.py`, `retention.js`.
- **Target:** new folder `packages/film-stage/src/shore/`. The table of beach brightness from `docs/notes/look-targets.md` goes to `skill-data/lighting/references/`.
- **Replaces:** `shoreY` and the sine wash in `water-fft.ts`.
- **One frame alone:** it steps forward at 60 steps a second. Run the shot once from a seed, save the state every two seconds, and replay from the nearest one.
  - **Fix the number of small steps first.** `Water.step()` chooses it from the depth and speed the graphics card reported some frames ago. In our run it stayed at 3, but nothing promises that.
  - **A state must hold** water, foam, drift, dampness, load, zones, rollers, the last drawn surface, foam rafts, the clocks, and the sand. The water part is about 59 MB for a grid of 1024, and 132 MB for the 1536 of quality `high` (added up from its texture formats).
  - **Cost:** about 10.4 ms for one step with its drawing at quality `high` (measured), so two steps for a film frame at 30 fps, estimate 21 ms. A jump replays at most 120 steps, estimate 1.3 s.
- **Proof so far:** a reviewer ran the water solver twice on this card with a 1024 grid, 1,200 steps (20 s), swell of 0.42 and 0.8 m, and three different timings of the read-back. The final depth was the same in every cell. **Not covered:** sand, foam, spray, underwater, other cards, and starting again from a saved state.
- **New weight:** no dependency. The whole swash scene is 20.9 ms (measured).
- **Licence:** MIT notice of swash.
- **Compare:** the same beach shot with today's ocean and with the new one, beside real footage. Measure dry, damp and soaked sand and foam against the table.
- **Needs:** `gpu-core`, `sea` for what arrives from the deep, and a place to store states, agreed with `film-physics`.
- **Doubt:** the roller and foam edges show small blocks at 720p. On a different card a state may differ slightly, so do not mix cards within one shot.

### 3. sea: open water that matches real seas

- **Gain:** the right height and roughness for each wind, foam that lingers after a crest, and a sky reflected as it really is.
- **Why not swash alone:** its beach needs only short waves, so it leaves out every wind wave longer than 8 m. At 8 m/s only about 7 % of the wave energy is left, at 15 m/s about 1.5 %. Its swell is made for a shelf 2.2 m deep. Out at sea it would look like a windy lake.

  | Wind | Real wave height | swash, only below 8 m | Ours today |
  | --- | --- | --- | --- |
  | 3 m/s | 0.21 m | 0.18 m | 1.9 m |
  | 8 m/s | 0.97 m | 0.25 m | 4.6 m |
  | 15 m/s | 2.1 m | 0.26 m | 8.5 m |

  "Real" is the published Elfouhaily formula for 80 km of open water, the one swash uses. A full ocean gives higher waves at 15 m/s.
- **Layout, winner: WateryJS** `src/offshore/spectrum.js`, not our own. Its three tiles (264, 31 and 5.75 m) each hold a separate range of wavelengths, so no wave is counted twice. The same table feeds the picture and the boats. It has seeds and tests. Ours has the long waves too, but its bands overlap.
- **Height and steepness: swash** `WindSpectrum` in `src/ocean/spectrum.ts`, fitted to measured seas. It replaces WateryJS's input, which asks for a wave height and period instead of a wind.
- **On top, from swash:** the short bands, foam and smaller versions for the distance: `src/ocean/{WindWaves.ts,windwaves.wgsl,mips.wgsl}`, `src/shaders/ocean.wgsl`. Set the foam threshold again: swash lets only its largest tile break, and that tile holds no wave longer than 8 m.
- **Target:** `packages/film-stage/src/ocean.ts`. Keep our Jerlov colours and the view upward from under water. Rain rings come here too: Solstice `shaders/rain/rings.wgsl`, a function of time and place.
- **Replaces:** `water-fft.ts`, under rule 2, at 8 and 15 m/s.
- **One frame alone:** the waves are a function of time: one evaluation, 0.2 ms (measured for swash's bands; the long tile adds to it). Two things are not:
  - **Foam** fades with a life of 3.85 s. After 4 s 35 % is left, so a short window would pop. Only after about 18 s is it down to 1 %. Working it out from scratch would need some 1,000 evaluations a frame, estimate 200 ms. **So save states:** run in 20 s before the shot, estimate 0.25 s once, and keep the foam every second, under 1 MB each. A jump replays at most 60 steps, estimate 12 ms.
  - **Gusts** move with a distance that swash adds up every step. Work it out from the wind curve.
- **New weight:** no dependency.
- **Licence:** MIT notices of swash, WateryJS and SamG-Coder.
- **Compare:** the old and new sea at 3, 8 and 15 m/s, low and high camera, noon and sunset. Wave height and steepness against the published numbers, foam cover against Monahan's. Boats must sit in the drawn water.
- **Needs:** `gpu-core`, and `sky` for the reflection. A photographed sky works until then.
- **Doubt:** nobody has drawn this mix yet. The first picture decides. Joining the long waves to the beach is unsolved upstream as well: swash's plan for it is `docs/notes/ocean-scales.md`, and the code (`SeaField.ts`, `SeaFloor.ts`) is not used by its own page. Until then a shot is either sea or shore.

### 4. storm: lightning, storm fronts and far rain

- **Gain:** a strike placed by the director that lights the cloud from inside, a dark front that arrives, and grey rain under far clouds.
- **Source:** AllWeatherJS `e93a83d0`:
  - brightness over time: `strokeAt` in `src/weather/lightning.js`. It has the faint leader (0.116 s), a first and two repeated strokes, and separate curves for bolt, ground, and afterglow.
  - path: `src/weather/channel.js`; place and time: `src/weather/strikes.js`, `src/directed-strikes.js`
  - cloud glow: `lightDischarge` in `src/clouds/march.js`
  - front: `src/storm-front.js`; rain veil: `src/clouds/curtain.js` with `src/weather/column.js`
  - Solstice `src/lightning.rs` is a second opinion on brightness and stroke timing, with sources.
- **Which envelope:** `strokeAt`, not the `envelope()` in `strikes.js`. That one is a single flash "with no secondary pulses". Real lightning flickers because the stroke repeats. `strokeAt` knows only two fixed rhythms, so draw the number and times of the repeats from the seed, as our `evaluateStrikeEnvelope` does (2 to 4 within 0.28 to 0.62 s).
- **Target:** new `packages/film-stage/src/storm.ts`, and `clouds.ts`.
- **Replaces:** `createStormLightning`. Keep its thunder delay and its random rhythm.
- **One frame alone:** strike and front are functions of time, one pass each. The rain veil is not, as shipped: it is stored together with the cloud shadow map, and `shadows.js` keeps the old map until something has moved enough. Draw that map again for every frame, one pass. Cost not measured.
- **New weight:** none.
- **Licence:** MIT notice of AllWeatherJS.
- **Compare:** one strike behind a hill, one near, one inside the cloud, slowed eight times, old beside new. Flash and thunder must match the distance.
- **Needs:** `sky`. The bolt and the timing can come before it.

### 5. wind: one wind for everything

- **Gain:** a gust crosses the grass, then the trees, then the water, then bends the rain. Now each has its own rhythm, which gives away the computer.
- **Source:** Solstice: `crates/solstice-render/src/wind.rs`, `shaders/common/{wind,noise}.wgsl`, `shaders/wind/field.wgsl`, and `gradient_noise` in `src/particles/reference.rs` for the version on the processor.
- **Target:** new `packages/film-stage/src/wind.ts`; read by `grass.ts`, `nature.ts`, `forest.ts`, `particles.ts`, `ocean.ts`. Cloth in `film-physics` can use the version for the processor.
- **Replaces:** separate wind settings in those files. It also cures the jump of rain and snow when the wind changes.
- **One frame alone:** Solstice adds up the distance the wind has travelled in every step. We work it out from the shot's wind curve instead: `wind.ts` offers one function, "distance travelled at time t", and rain, snow, clouds, sea gusts and grass all call it. One small pass for the 128 × 128 texture. The author says under 0.01 ms on an RTX 5080.
- **New weight:** none.
- **Licence:** MIT notice of SamG-Coder.
- **Compare:** a meadow with trees and a pond, ten seconds with a wind that rises, old beside new. The gust must be seen travelling and nothing may jump.
- **Needs:** should come **before** grass, trees and rain are ported, so that each is ported once.

### 6. underwater: light, bubbles, waterline and wet lens

- **Gain:** the camera can go under in one shot: water climbs the lens, runs off in drops, and objects cut dark lines into the sunbeams.
- **Source:** swash `src/render/underwater/`, `src/render/Caustics.ts`. The shadow test is an idea from `W_RAYS` in abyssal-garden `source/src/shaders.js`. Bubbles worked out from seed and age: idea from ocean-live `src/plume.hex`.
- **Target:** new `packages/film-stage/src/underwater.ts`.
- **Replaces:** `createUnderwaterRig`, `createUnderwaterGodRays` and `bakeBeamletCausticMap`. Keep Jerlov colours. `RainGlassEffect` stays for rain on glass: that is a different picture from water running off after a dive.
- **One frame alone:** four things to change.
  - **When does the camera cross?** `Underwater.ts` learns the water level from the graphics card some frames late. Work it out on the processor, or wait for the answer.
  - **Film and drops** step forward, and the drops use `Math.random`. Seed them. The film lives 3 s, drops up to about 6 s with their waiting time. Replay from the moment the camera came up, at least 6 s: up to 360 cheap steps on the processor, not timed.
  - **Bubbles** step forward as well. Use the formula from seed and age.
  - **Shaft noise** counts frames. Take the number of the film frame.
  - Light patterns and shafts are one pass each. The patterns cost 0.6 ms (measured); the shafts were not measured alone.
- **New weight:** none.
- **Sound:** recordings from anywater's list, CC0, fetched from Freesound.
- **Licence:** MIT notice of swash. For the shadow test only credit, since we write it ourselves.
- **Compare:** a dive in and out, and a swimmer passing in front of the sun, old beside new.
- **Needs:** `sea`, shadows, the post chain.

### 7. float: boats and floating things

- **Gain:** a boat heaves, pitches and rolls with the waves you see, leaves a wake, and a camera on it moves like a real one.
- **Source:** WateryJS `cd086ac6`: `src/offshore/{probes,hull,vessel,bow-wave}.js`, `src/skiff/{wake,waves}.js`. Small bodies: swash `src/physics/{waterForces,hull,math}.ts`. Camera: idea from anywater's virtual hull.
- **Target:** new `packages/film-physics/src/float.ts`; wake in `ocean.ts`; a boat move in `camera.ts`.
- **Replaces:** `bakeBuoyancy` and `sampleHeight`. The wakes of `createRiverWater` stay for calm rivers and get one change: they follow the boat's real path. Its place some seconds ago comes from the baked track, so this is still a function of time.
- **One frame alone:** boats are baked for each shot, as `film-physics` does already. The wake has two parts. Its rings follow from the track. Its foam steps forward on a grid of 320 × 320: bake it with the boat, 410 KB for each saved picture. Every sixth step is enough to try first: 4 MB for a second of film. No replay while drawing.
- **New weight:** none. The boat runs on the processor, only in the bake; not timed.
- **Licence:** MIT notices of WateryJS and swash.
- **Compare:** a rowing boat and a ship in the same sea. The hull must meet the drawn water along its whole length. Bring WateryJS's tests along; all 17 I ran pass.
- **Needs:** `sea` and `blood-core`.

### 8. river: water that knows its stones

- **Gain:** water rises in front of a stone, drops beside it and stays low behind it. Foam gathers there, and small whirls break loose and drift away. Today our river has the right surface but passes stones as if they were painted on.
- **Source:** WateryJS `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js`. None of them draws anything; they work out numbers.
- **Target:** new `packages/film-stage/src/river-flow.ts`, which fills the bed texture that `createRiverWater` in `nature.ts` already reads. That material needs three new inputs: water level, foam at stones, and whirls.
- **Together, not instead:** our material is better than WateryJS's pictures, and theirs is better than the current our callers write by hand. MengTo's creek (see below) is weaker than both.
- **Replaces:** nothing.
- **One frame alone:** yes. The current is worked out once for a scene. Whirls follow a timetable that is worked out ahead and repeats after 20, 40 or 60 s. Up to 24 whirls exist at once, so the material adds up to 24 terms for each pixel; not measured. No extra pass.
- **New weight:** none.
- **Licence:** MIT notice of WateryJS.
- **Compare:** a creek with five stones, low camera, old beside new and beside real footage. Bring the tests along: `reach`, `current`, `stone-head`, `shedding`, `rapids-grip`, `drainage`, 24 of 24 pass with our three r187.
- **Needs:** `createRiverWater` ported first.
- **Doubt:** white water and rapids stay unsolved. `rapids.js` looks like a game.

### 9. cloud-light-cache: cheaper smoke and single clouds

- **Gain:** close smoke, dust and clouds that draw faster, or look better in the same time.
- **Source:** idea from cloud-lab `ca81df11`, `engine/bake.glsl`.
- **Target:** `packages/film-stage/src/vdb.ts`.
- **One frame alone:** build the stored light from the volume and sun of that frame, one compute pass over 96 × 72 × 96 cells. If both stand still, once for the shot. Not measured by itself.
- **New weight:** one 3D texture, about 2.7 MB.
- **Licence:** none needed for an idea; credit it.
- **Compare:** the same explosion or cloud with and without, picture and time.
- **Doubt:** helps only while light and volume stand still, or change slowly. Do it only if ported volumes turn out slow.

## Light shafts: one winner for each use

Five ways exist, in four sources and in our own code. The port keeps three, because they do three different jobs.

| Use | Winner | Why |
| --- | --- | --- |
| Outdoors, through clouds | AllWeatherJS `sunWindow`, `src/clouds/sunbeams.js` | Asks the cloud shadow map 20 times along the view, so beams exist wherever the camera looks |
| Under water | swash, `march` in `src/render/underwater/medium.wgsl` | Uses the same light patterns as the sea bed. 14 steps, half size, already WGSL |
| In a room or near fog | **ours**, `VolumetricFogPass` in `post-optics.ts` | Objects, blinds and spotlights cut the light |

- **Outdoors:** it must read the same cloud shadow map as the ground, the one from Solstice's pass. AllWeatherJS's own map is not taken. Limits: the map is flat, so the beams are right only below the clouds, and mountains or buildings do not cut them unless the scene's shadow map is asked too.
- **Not cloud-atlas's screen rays** (`GODRAYS_FRAGMENT_SHADER`): they work only while the sun is near the picture, and fade when it leaves. That is wrong for a camera that turns.
- **Under water:** swash's shafts ignore objects. Add one question to the sun's shadow map at each step. That is the good idea in `W_RAYS`. The rest of `W_RAYS` is not needed: it takes 34 steps and reads a pattern made for its own scene. Swash looks 14 m far; try more for clear water.
- **Never copy `caus()` or `W_WATER` from dive.** That light pattern is well known from the web and its licence is not clear.

## Doubtful, not proposed

- **Tornado** (AllWeatherJS `src/tornado.js`, `src/weather/vortex.js`): a function of time and good in the author's film. Take it when a film needs one, after `sky`.
- **Wave curling over a camera** (WateryJS `src/surf-zone.js`): good movement, looks like plastic. Would need swash's materials.
- **Waterfall** (WateryJS `src/plunge.js`, `droplets.js`): looks like a game. Its drops are a function of time, a good base if we ever build one. This gap stays open; none of the sources fills it.
- **Ice and glaciers** (WateryJS `src/ice/`): cracks under feet and glacier fronts convince. No film asks for it.
- **Current through reeds and roots** (WateryJS `src/thicket.js`): belongs to `river` if a mangrove or reed shot asks for it.
- **Where puddles form on uneven ground** (WateryJS `src/drainage.js`): a small, tested way to find the hollows of a road. Useful for `createWetGround` when a film needs a wet street that is not flat.
- **Wet film and beads on leaves and moving things** (AllWeatherJS `src/rain-skin.js`, `src/runoff.js`): only for extreme close-ups.
- **Wet high-water line on rocks and hulls** (Solstice `src/ocean/waterline.rs`): only if swash's own wetting does not cover rocks.
- **Terrain:** none of these sources helps. Solstice's landscapes are built by its own Rust baker and look plain. Its rut maps (`docs/ruts.md`) are a good idea for car tracks in mud, and depend on earlier frames.

## The two worlds in shader-skills

Repository `gokayfem/shader-skills`, branch `main`, `6b5b79a60355a65126fede68501b22306bfc43be`, 2026-12-14. Newest numbered release v3.0.0 is older. Both worlds are exact copies of other people's repositories, both still at the copied commit today, so follow those:

| World | Original | Commit, date | Licence |
| --- | --- | --- | --- |
| `worlds/dive` | https://github.com/Noniv/abyssal-garden | `a596354eff400d458bc2aeb9bdf5e0a9734b2bcf`, 2026-11-14 | MIT, Maksymilian Dendura |
| `worlds/landscape-engine` | https://github.com/SamG-Coder/solstice | `7f12a9e7e22088c67099092ba39b46b3bca509d1`, 2026-11-16, package 0.2.0 | MIT, SamG-Coder |

### dive: a kelp forest to swim through

- **Judgement:** pretty and full of mood, but a fantasy picture: turquoise fog, purple cave, glittering dots. Below our bar as a whole.
- **Water:** the surface is ten sine waves on a flat sheet, and light patterns come from a well-known noise trick. Swash is better at both.
- **Take, idea only:** in `W_RAYS` (`source/src/shaders.js`) each step along the view asks the sun's shadow map, so kelp, ship and rocks cut the beams.
- **Sky and terrain:** none. The sea floor is made for this one place.
- **Function of time:** yes for the picture; bubbles and drifting specks come from time and seed.
- **Weight:** one page of 97 KB, no libraries. 8.5 to 9.9 ms a frame at high detail (measured). My pictures caught only the menu, so the look is judged from the author's.

### landscape-engine (Solstice): a whole renderer in Rust and WGSL

- **What it is:** its own engine: huge geometry, bounced light, streaming, ocean, clouds, weather, an editor and games. 12,400 lines of WGSL.
- **Judgement:** excellent, well-explained shaders with sources and tests. Sunset at sea, rain on stone and moonlight look good in the author's pictures. The clouds are softer than cloud-atlas's and cannot be seen from above. Its sea has no breaking waves, and storm foam looks like white scratches.
- **Take**, all under `crates/solstice-render/`:
  - `shaders/common/{wind,noise}.wgsl`, `shaders/wind/field.wgsl`, `src/wind.rs`, `src/particles/reference.rs`: one wind for everything
  - `shaders/clouds/shadow.wgsl`: cloud shadows. It includes `clouds/common.wgsl` and that includes noise, math, frame and parameter files; all of those are replaced by ours.
  - `shaders/rain/rings.wgsl` with the random numbers in `shaders/common/math.wgsl`: rain rings
- **Read as examples:** `shaders/common/atmosphere.wgsl` and `shaders/sky/luts.wgsl`; `docs/wetness.md` on how sand and stone darken in two stages, with sources; `src/ocean/grid.rs` for a sea grid without cracks or popping.
- **Leave:** the engine itself (we have three.js), clouds, ocean, near rain, `rain/ripples.wgsl` (a repeating tile; ours in `createWetGround` does this job), lightning drawing, terrain, editor, vehicles. Its bounced light and geometry belong to the rendering survey.
- **Function of time:** rings and cloud shadows yes. Wind adds up its distance; we change that. Wetness, exposure and temporal passes remember earlier frames.
- **Weight:** needs Rust to build. We take WGSL text only, about 20 KB.
- **Assets:** its photographed rocks are not in the repository; we take none. Ran on our card: 56 to 60 pictures a second at 720p, 77 MB downloaded, no errors. `sol-clouds.png` and `sol-storm.png` show convincing wet sand that mirrors the sky, and good soft cumulus.

**Follow upstream:** `git diff 7f12a9e7..HEAD -- crates/solstice-render/shaders crates/solstice-render/src/wind.rs crates/solstice-render/src/particles/reference.rs` in Solstice, and `git diff a596354e..HEAD -- source/src/shaders.js` in abyssal-garden. Proposed paths here: `packages/film-stage/src/wind.ts`, `clouds.ts`, `ocean.ts`, `underwater.ts`.

## Handed over by refs-tools

Four parts that survey left to this one. MengTo/Skills is read at `e822e1e038c94172ed35ecf986c81249795bb7a8`, 2026-12-21, MIT, no release. NVlabs/nanolize is read at `1eabee609a29f047d9212e2050ff4a72708984c3`, 2026-12-24, Apache-2.0. Their own files in `reference-repos/` belong to refs-tools. Read as source and pictures; none of the demos was run.

| Part | Verdict | Why |
| --- | --- | --- |
| MengTo `agent-skills/3d/3d-ultra-realistic-water/` | no code; two ideas | `creek-optics.mjs` works out the current round one round stone. WateryJS does whole creeks with real stone shapes. The light formulas are in our material already. `ocean.mjs` has eight waves, adds up time step by step and looks stylised |
| MengTo `agent-skills/3d/3d-harbour-water/` | two ideas | Three sine waves and a mirror image; ours is better at both, and the picture looks blocky |
| MengTo `agent-skills/game-combat/water-crystal-skill-vfx/` | skip | A magic effect at night, stepped frame by frame. The author gives it 5.5 of 10 against a goal of 8 |
| nanolize `nano-code2video/harness/kit/cards/sky.md` | check numbers | Written for Blender. No code for us |

**The ideas worth keeping:**

- **Creek checklist** (`references/creek.md`): never show something above the water in the view to the bed, and foam must stay on the water and not on the camera. For the `river` comparison.
- **Asking for the height of a wave** must undo its sideways movement. The author measured an error of 0.15 m on average and up to 1.17 m without it. Our `sampleHeight` skips it. WateryJS's `probes.js` does it, so `float` covers this.
- **A wake that bends** along the boat's path, 28 points long, 6 s of life. Goes into `createRiverWater`, worked out from the track; see `float`.
- **Lamps on water** make streaks as wide as the lamp seems from there. Ours has the sun and mirrored lamps only. For harbour shots at night, same place.
- **A torn, clear crown of water** for `createWaterSplashes`, whose column is solid today. The picture is the idea; no code to take.

**Check numbers for a sky, from `sky.md`:** blue sky gives about 7 % of the sun's light at sea level and under 1 % at 17 km up. From 17 km the horizon lies 4.2° down and about 470 km away. I worked that last pair out again and it is right. A storm sky is about three times brighter overhead than at the horizon. No stars when the picture is exposed for something in sunlight. These come from the author's own Blender pictures, not from photographs, so they warn but do not prove.

## Order in the port

1. `wind`, before grass, trees and rain are ported.
2. `sea` and the air part of `sky`. Build them straight from the new source. The old sea and sky stay the target to match until rule 2 is met, and only then go.
3. `shore`, the rest of `sky`, and `underwater`.
4. `storm`, `float` and `river`.
5. `cloud-light-cache`, only if volumes are slow.

## How sure this is

- Run on our RTX 3060: swash, cloud-atlas, AllWeatherJS, WateryJS, cloud-lab, anywater's two pages, `dive` and Solstice. "Measured" speeds come from the pages' own counters. "Estimate" is worked out from those. All other speeds are the authors' claims.
- Tests run with our three r187: 30 of AllWeatherJS, 41 of WateryJS (17 for boats, 24 for streams). All pass.
- Not run: anywater's beach, ocean-live, cloud-atlas's export, the four handed-over parts.
- Read in full and followed through their imports: every part named under "Source". The coverage file says which folders were judged from their names only.
- Partly proven: that swash repeats exactly. See category 2 for what the test covers and what it does not.
- Wave heights of our sea, swash and WateryJS were worked out from their formulas on the processor. For ours, one band was also added up wave by wave.
- Pictures are in `E:\mc-webgpu\scratch\refs\refs-water-sky`, folders `shots` and `sheets`.
- Our own sky and clouds were drawn on the same card with their standard settings and plain AgX: `sheets\ours-run.jpg`. The clouds are black blobs with white rims, and the sunset burns out to yellow. A tuned film can look better than this.
- **Weak: how our sea looks beside swash's.** My first side-by-side picture (`run-sea.jpg`) is spoiled and must not be used. The one of our sea alone (`ours-run.jpg`) was drawn at 11 m/s, with waves that fault 1 makes far too high. A new pair with the same wind, sun, lens and camera height is prepared (`cap4.mjs` with `h.json`, and `ours/sea.ts`), but the graphics card did not come free in time. The verdict on the sea rests on the wave heights and on reading the code. Rule 2 asks for the real picture anyway.
- Our lightning was not drawn: my test page called it wrongly. It is judged from its code only.
