# Survey: water, sky and weather

Seven repositories and the two worlds inside `gokayfem/shader-skills`, read on 2026-12-25. Full notes are in `reference-repos/`; two programs are in `install-later/`. No product code was changed.

## In short

- **Water: swash.** Its beach looks real, it is WGSL on our three.js version, and it is far ahead of what we have.
- **Sky and clouds: cloud-atlas.** One physical model for air, clouds and the light on the scene.
- **Storms: AllWeatherJS.** Lightning a director can place, drawn at any moment.
- **Boats: WateryJS.** Good movement and tests; its pictures are too stylised.
- Two notes in swash help the port **today**; see "Use now".

| Repository | Commit, date, version | Verdict | In one line |
| --- | --- | --- | --- |
| Zicore/swash | `339d120f`, 2026-12-18, 0.1.0 | take parts | Shore, sea, underwater view; the best water |
| Michalogene/cloud-atlas | `e0efbc89`, 2026-12-23, 2.0.0 | take parts; tool optional | Sky, clouds and the light they give |
| maxliebscher/AllWeatherJS | `e93a83d0`, 2026-12-23, 0.3.0 | take parts | Lightning, storm fronts, far rain |
| maxliebscher/WateryJS | `cd086ac6`, 2026-12-24, v0.8.4 | take parts | Boats and wave height; not its look |
| apekshik/anywater | `071bc067`, 2026-12-21, v0.2.0 | take parts | How to bake a beach; three CC0 recordings |
| lovisdotio/cloud-lab | `ca81df11`, 2026-12-14, 1.0.0 | take parts | One idea: store a cloud's light once |
| karanganesan/ocean-live | `8b25939f`, 2026-12-18 | skip | Apple only; two ideas noted |
| shader-skills `worlds/` | `6b5b79a6`, 2026-12-14 | take parts | Shared wind, cloud shadows, rain rings, shafts cut by objects |

Full hashes are in each repository's file, and for the two worlds at the end of this one.

## Best source for each subject

| Subject | Best source | Ours today |
| --- | --- | --- |
| Shore break and wet sand | swash | Weak: a line moved by a sine |
| Foam that stays and drifts | swash | None: foam has no past |
| Open sea | swash | Weak at noon, fair at sunset; slopes not matched to real seas |
| Floating things, camera on a boat | WateryJS; anywater for the camera idea | Weak: one point |
| Underwater light | swash; shafts cut by objects from `dive` | Fair: good shafts, but objects do not block them |
| Waterline and wet lens | swash | None |
| River, puddle, pool | **ours** | `createRiverWater`, `createWetGround`, `createAnalyticWater` |
| Water colour | **ours** | `jerlov-water.json`, measured data |
| Cloud shape and light | cloud-atlas | Poor: dark blobs, only from the ground, colours not from the sky |
| Close single cloud or smoke | **ours** (`createVdbVolume`), plus cloud-lab's stored light | Good |
| Cloud shadows on the ground | Solstice | Fake: a moving pattern that ignores the clouds |
| Sun, sky and haze | cloud-atlas | Weak: sunset burns out, one bounce, no haze on far hills |
| Real photographed sky | **ours** | `createDualHdriSky`. Still first choice for a normal outdoor shot with a still sun |
| Sun position, dusk, stars | **ours** | `day-night.ts` follows real astronomy |
| Sky saved as light | cloud-atlas | None |
| Rain and snow in the air | **ours** | `createRainSheet`, `createDepthSnowField`: functions of time, right shutter, roofs, headlights |
| Rain rings on water | Solstice | Only in puddles |
| Fog | **ours** near the ground; cloud-atlas for distance | Good near, wrong far |
| Storm front, far rain | AllWeatherJS | None |
| Lightning | AllWeatherJS | Fair: light flashes, bolt has no leader, clouds stay dark |
| Thunder timing | **ours** | `thunderDelaySec`, with recorded sound |
| Wind | Solstice | Every plant kind has its own |

## Use now

`docs/notes/three-cookbook.md` in swash (`339d120f`) describes how three.js r187 with WebGPU really behaves: own textures inside materials, WGSL, compute, shadows, temporal anti-aliasing, timestamps, and a table of traps. Whoever builds `gpu-core` or ports `film-stage` should read it first. The clone is in `E:\mc-webgpu\ref\repos\Zicore__swash`. Its speeds come from an RTX 5090. Check each claim before relying on it, and do not copy the file here.

## Categories to build, best first

One rule holds for all: **a frame may not depend on the frames drawn before it.** Three of these sources step forward. Each category says how it avoids that. The test is always the same: draw a shot in order, then in shuffled order, and compare the pixels.

### 1. sky: air, clouds, their shadows and the light they give

- **Gain:** any hour and weather, with clouds that look real from the ground, inside and above. Clouds, haze, shadows on the ground and light on faces all agree. Aeroplane, mountain and storm shots become possible.
- **Source:** cloud-atlas `e0efbc89`: `src/shaders/{atmosphereGLSL,cloudFieldGLSL,skyscapeCloudShader,skyCompositeShader}.ts`, `src/weather/{AtmosphereLuts,CloudTextures}.ts`, `src/export/SkyExporter.ts`. Cloud shadows: Solstice `crates/solstice-render/shaders/clouds/shadow.wgsl`. WGSL examples of the same air model: Solstice `shaders/common/atmosphere.wgsl`, `shaders/sky/luts.wgsl`, and swash `src/render/sky/`.
- **Target:** new `packages/film-stage/src/{atmosphere,clouds,sky-light}.ts`; entries in Blood Studio's panels and `skill-data/lighting`.
- **Replaces:** `createPhysicalSkyDome`, `createVolumetricCloudDome`, `createCloudLayer` and the `cloudShadows` pattern in `gobo.ts`. Keep `createDualHdriSky`, stars, moon and `day-night.ts`.
- **New weight:** no dependency. About 58 KB of source shaders to rewrite. The page shows 4.7 ms a frame at 720p on our card, spread over several frames; a complete film frame will cost several times that. Not measured.
- **Licence:** MIT notice, "Cloud Atlas Contributors". MIT notice of SamG-Coder for the shadow pass.
- **Compare:** noon, sunset, overcast and above the clouds, beside today's domes and beside a Poly Haven photograph with the same sun height. Then a landscape with a cloud crossing the sun: ground, trees and haze must darken together. Shuffled frames must match.
- **Needs:** `gpu-core`, and lights and shadows ported. Agree the brightness scale with whoever ports exposure, because cloud-atlas has no physical units.
- **First step:** air alone, with haze and the HDR export. It is useful by itself. Then clouds, then shadows.
- **Doubt:** small cloud pieces look like cotton in places. cloud-lab draws finer edges; use its pictures as the target. If a film shot is static, a photographed sky still wins.

### 2. shore: waves that break, wet the sand and leave foam

- **Gain:** a beach that passes for real footage. This is the largest visible jump in the survey.
- **Source:** swash `339d120f`: `src/sim/{water,surf}.wgsl`, `src/sim/Water.ts`, wetting in `src/sim/Sand.ts` and `src/sim/sand/`, `src/shaders/{foam,sand}.wgsl`, `src/render/foam/`, `src/render/materials/`. Method for the bake: anywater `071bc067`, `shoreline/bake.py`, `retention.js`.
- **Target:** new folder `packages/film-stage/src/shore/`. The table of beach brightness from `docs/notes/look-targets.md` goes to `skill-data/lighting/references/`.
- **Replaces:** `shoreY` and the sine wash in `water-fft.ts`.
- **New weight:** no dependency. Whole swash scene 20.9 ms a frame at 720p on our card; water, breaking and sand are 10.4 ms of it. Saved states cost disk or memory: measure before choosing their spacing.
- **Licence:** MIT notice of swash.
- **Compare:** the same beach shot with today's ocean and with the new one, beside real footage. Measure dry, damp and soaked sand and foam against the table.
- **How it stays a function of time:** run the shot once in fixed steps with a seed. Save the state every few seconds, and replay from the nearest one. For a loop, bake as anywater does.
- **Needs:** `gpu-core`, sea waves (category 3) for what arrives from the deep, and a place to store bakes, agreed with `film-physics`.
- **Doubt:** the roller and foam edges show small blocks at 720p. Repeating exactly on the same card is likely but not proven; on a different card it may differ slightly.

### 3. sea: open water that matches real seas

- **Gain:** right roughness for each wind, foam that lingers after a crest, and a sky reflected as it really is.
- **Source:** swash `src/ocean/{spectrum.ts,WindWaves.ts,windwaves.wgsl,mips.wgsl,longwaves.ts}`.
- **Target:** `packages/film-stage/src/ocean.ts`, in place of `water-fft.ts`. Keep our Jerlov colours and the view upward from under water.
- **New weight:** none. The waves cost 0.2 ms a frame on our card.
- **Licence:** MIT notice of swash.
- **Compare:** wind 3, 8 and 15 m/s, low and high camera, noon and sunset, old beside new. Check foam cover against Monahan's numbers.
- **How it stays a function of time:** waves are one already. Foam lives about four seconds: work it out from the last four seconds of waves for each frame, or save it with the shore's states.
- **Needs:** `gpu-core`, and `sky` for the reflection. A photographed sky works until then.
- **Does it repeat something?** It is the port of `water-fft.ts`. Port straight to this and do not translate the old one first.

### 4. storm: lightning, storm fronts and far rain

- **Gain:** a strike placed by the director that lights the cloud from inside, a dark front that arrives, and grey rain under far clouds.
- **Source:** AllWeatherJS `e93a83d0`: `src/weather/{channel,strikes}.js`, `src/directed-strikes.js`, `src/storm-front.js`, `src/clouds/curtain.js`, `lightDischarge` in `src/clouds/march.js`. Solstice `src/lightning.rs` is a second opinion on brightness and stroke timing, with sources.
- **Target:** new `packages/film-stage/src/storm.ts`, and `clouds.ts`.
- **Replaces:** `createStormLightning`. Keep its thunder delay.
- **New weight:** none. Not measured.
- **Licence:** MIT notice of AllWeatherJS.
- **Compare:** one strike behind a hill, one near, one inside the cloud, slowed eight times, old beside new. Flash and thunder must match the distance.
- **How it stays a function of time:** all parts taken already are.
- **Needs:** `sky`. The bolt and the timing can come before it.

### 5. wind: one wind for everything

- **Gain:** a gust crosses the grass, then the trees, then the water, then bends the rain. Now each has its own rhythm, which gives away the computer.
- **Source:** Solstice: `crates/solstice-render/src/wind.rs`, `shaders/common/wind.wgsl`, `shaders/wind/field.wgsl`. Rings of rain on water, `shaders/rain/{rings,ripples}.wgsl`, read the same time and come with it.
- **Target:** new `packages/film-stage/src/wind.ts`; read by `grass.ts`, `nature.ts`, `forest.ts`, `particles.ts`, `ocean.ts`. Cloth in `film-physics` can use the version for the processor.
- **Replaces:** separate wind settings in those files.
- **New weight:** none; a texture of 128 × 128. The author says under 0.01 ms, on an RTX 5080.
- **Licence:** MIT notice of SamG-Coder.
- **Compare:** a meadow with trees and a pond, ten seconds, old beside new. The gust must be seen travelling.
- **How it stays a function of time:** it is one, as long as the distance the wind has travelled is worked out from the shot's wind curve and not added up frame by frame.
- **Needs:** should come **before** grass, trees and rain are ported, so that each is ported once.

### 6. underwater: light, bubbles, waterline and wet lens

- **Gain:** the camera can go under in one shot: water climbs the lens, runs off in drops, and objects cut dark lines into the sunbeams.
- **Source:** swash `src/render/underwater/`, `src/render/Caustics.ts`. Shafts that use the shadow map: `worlds/dive/source/src/shaders.js` (`W_RAYS`) in shader-skills `6b5b79a6`. Bubbles worked out from seed and age: idea from ocean-live `src/plume.hex`.
- **Target:** new `packages/film-stage/src/underwater.ts`.
- **Replaces:** `createUnderwaterRig`, `createUnderwaterGodRays` and `bakeBeamletCausticMap`. Keep Jerlov colours.
- **New weight:** none. Not measured alone.
- **Sound:** recordings from anywater's list, CC0, fetched from Freesound.
- **Licence:** MIT notices of swash and of Maksymilian Dendura for the shafts.
- **Compare:** a dive in and out, and a swimmer passing in front of the sun, old beside new.
- **How it stays a function of time:** seed the drops. The film on the glass lasts about two seconds, so replay it from the moment the camera came up.
- **Needs:** `sea`, shadows, the post chain.

### 7. float: boats and floating things

- **Gain:** a boat heaves, pitches and rolls with the waves you see, leaves a wake, and a camera on it moves like a real one.
- **Source:** WateryJS `cd086ac6`: `src/offshore/{probes,hull,vessel,bow-wave}.js`, `src/skiff/wake.js`. Small bodies: swash `src/physics/{waterForces,hull}.ts`. Camera: idea from anywater's virtual hull.
- **Target:** new `packages/film-physics/src/float.ts`; wake in `ocean.ts`; a boat move in `camera.ts`.
- **Replaces:** `bakeBuoyancy` and `sampleHeight`.
- **New weight:** none. Processor only, in the bake.
- **Licence:** MIT notices of WateryJS and swash.
- **Compare:** a rowing boat and a ship in the same sea. The hull must meet the drawn water along its whole length. Bring WateryJS's tests along; all 17 I ran pass.
- **How it stays a function of time:** baked for each shot, as `film-physics` does already.
- **Needs:** `sea` and `blood-core`.

### 8. cloud-light-cache: cheaper smoke and single clouds

- **Gain:** close smoke, dust and clouds that draw faster, or look better in the same time.
- **Source:** idea from cloud-lab `ca81df11`, `engine/bake.glsl`.
- **Target:** `packages/film-stage/src/vdb.ts`.
- **New weight:** one 3D texture, about 2.7 MB.
- **Licence:** none needed for an idea; credit it.
- **Compare:** the same explosion or cloud with and without, picture and time.
- **Doubt:** helps only while light and volume stand still, or change slowly. Do it only if ported volumes turn out slow.

## Doubtful, not proposed

- **Tornado** (AllWeatherJS `src/tornado.js`, `src/weather/vortex.js`): a function of time and good in the author's film, but its shape is drawn by hand. Take it when a film needs one, after `sky`.
- **Wave curling over a camera** (WateryJS `src/surf-zone.js`): good movement, looks like plastic. Would need swash's materials.
- **Waterfall** (WateryJS `src/plunge.js`): looks like a game. Our own is no better. This gap stays open; none of the sources fills it.
- **Ice and glaciers** (WateryJS `src/ice/`): cracks under feet and glacier fronts convince. No film asks for it.
- **Wet high-water line on rocks and hulls** (Solstice `src/ocean/waterline.rs`): only if swash's own wetting does not cover rocks.
- **Drops running along leaves** (AllWeatherJS `src/runoff.js`): only for extreme close-ups.
- **Terrain**: none of these sources helps. Solstice's landscapes are built by its own Rust baker and look plain. Its rut maps (`docs/ruts.md`) are a good idea for car tracks in mud, and depend on earlier frames.

## The two worlds in shader-skills

Repository `gokayfem/shader-skills`, branch `main`, `6b5b79a60355a65126fede68501b22306bfc43be`, 2026-12-14. Newest numbered release v3.0.0 is older. Both worlds are exact copies of other people's repositories, both still at the copied commit today, so follow those:

| World | Original | Commit, date | Licence |
| --- | --- | --- | --- |
| `worlds/dive` | https://github.com/Noniv/abyssal-garden | `a596354eff400d458bc2aeb9bdf5e0a9734b2bcf`, 2026-11-14 | MIT, Maksymilian Dendura |
| `worlds/landscape-engine` | https://github.com/SamG-Coder/solstice | `7f12a9e7e22088c67099092ba39b46b3bca509d1`, 2026-11-16, 0.2.0 | MIT, SamG-Coder |

### dive: a kelp forest to swim through

- **Judgement:** pretty and full of mood, but a fantasy picture: turquoise fog, purple cave, glittering dots. Below our bar as a whole.
- **Water:** the surface is ten sine waves on a flat sheet, and light patterns come from a well-known noise trick. Swash is better at both.
- **Take:** `W_RAYS` in `source/src/shaders.js`. At each step along the view it asks the sun's shadow map, so kelp, ship and rocks cut the beams. Ours never asks. Half size, 34 steps, then a blur that respects depth.
- **Sky and terrain:** none. The sea floor is made for this one place.
- **Function of time:** yes for the picture; bubbles and drifting specks come from time and seed.
- **Weight:** one page of 97 KB, no libraries. Ran on our card at 1280 × 720, high detail: 8.5 to 9.9 ms a frame by its own counter. My pictures caught only the menu, so the look is judged from the author's.

### landscape-engine (Solstice): a whole renderer in Rust and WGSL

- **What it is:** its own engine: huge geometry, bounced light, streaming, ocean, clouds, weather, an editor and games. 12,400 lines of WGSL.
- **Judgement:** excellent, well-explained shaders with sources and tests. Sunset at sea, rain on stone and moonlight look good in the author's pictures. The clouds are softer than cloud-atlas's and cannot be seen from above. Its sea has no breaking waves, and storm foam looks like white scratches.
- **Take**, all under `crates/solstice-render/`:
  - `shaders/common/wind.wgsl`, `shaders/wind/field.wgsl`, `src/wind.rs`: one wind for everything
  - `shaders/clouds/shadow.wgsl`: cloud shadows, 47 lines
  - `shaders/rain/rings.wgsl`, `ripples.wgsl`: rain rings, a function of time and place
- **Read as examples:** `shaders/common/atmosphere.wgsl` and `shaders/sky/luts.wgsl`; `docs/wetness.md` on how sand and stone darken in two stages, with sources; `src/ocean/grid.rs` for a sea grid without cracks or popping.
- **Leave:** the engine itself (we have three.js), clouds, ocean, near rain, lightning drawing, terrain, editor, vehicles. Its bounced light and geometry belong to the rendering survey.
- **Function of time:** wind, rings, cloud shadows yes. Wetness, exposure and temporal passes remember earlier frames.
- **Weight:** needs Rust to build. We take WGSL text only, about 20 KB.
- **Assets:** its photographed rocks are not in the repository; we take none. Ran on our card: 56 to 60 pictures a second at 720p, 77 MB downloaded, no errors. `sol-clouds.png` and `sol-storm.png` show convincing wet sand that mirrors the sky, and good soft cumulus.

**Follow upstream:** `git diff 7f12a9e7..HEAD -- crates/solstice-render/shaders crates/solstice-render/src/wind.rs` in Solstice, and `git diff a596354e..HEAD -- source/src/shaders.js` in abyssal-garden. Proposed paths here: `packages/film-stage/src/wind.ts`, `clouds.ts`, `ocean.ts`, `underwater.ts`; all to be adapted.

## Order in the port

1. `wind`, before grass, trees and rain are ported.
2. `sea` and the air part of `sky`, in place of porting the old files.
3. `shore`, the rest of `sky`, and `underwater`.
4. `storm` and `float`.

## How sure this is

- Run on our RTX 3060: swash, cloud-atlas, AllWeatherJS, WateryJS, cloud-lab, anywater's two pages, `dive` and Solstice. Speeds marked "on our card" come from the pages' own counters. All other speeds are the authors' claims.
- Tests run with our three r187: 30 of AllWeatherJS and 17 of WateryJS, all pass.
- Not run: anywater's beach, ocean-live, cloud-atlas's export.
- Not proven: that swash repeats exactly from a seed. Category 2 depends on it, so prove it first.
- Pictures are in `E:\mc-webgpu\scratch\refs\refs-water-sky`, folders `shots` and `sheets`.
- Our own sky, clouds and sea were drawn on the same card with their standard settings and plain AgX: `sheets\ours-run.jpg`. The clouds are black blobs with white rims, the sunset burns out to yellow, and the noon sea looks like wet rock. The sunset sea is better. A tuned film can look better than this.
- Our lightning was not drawn: my test page called it wrongly. It is judged from its code only.
