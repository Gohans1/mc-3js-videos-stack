# Survey: water, sky and weather

Seven repositories, the two worlds inside `gokayfem/shader-skills`, and four parts handed over by the survey refs-tools. Read on 2026-12-25. Full notes are in `reference-repos/`; two programs are in `install-later/`. Every folder of every source has a verdict in [refs-water-sky-coverage.md](refs-water-sky-coverage.md). No product code was changed.

## In short

- **Beach: swash.** It looks real, it is WGSL on our three.js version, and it is far ahead of what we have.
- **Open sea: swash as well**, with longer tiles, so that it also holds the big waves and a swell of our own. One set of waves, not two on top of each other.
- **Sky and clouds: cloud-atlas.** One physical model for air, clouds and the light on the scene.
- **Storms: AllWeatherJS.** Lightning a director can place, drawn at any moment.
- **Boats and streams: WateryJS.** Good movement and tests; its pictures are too stylised. Its boats must read our sea, not their own.
- **Our sea has a fault.** Its waves are four times too high for the wind, or more; see "Faults found in our own code".
- Two notes in swash help the port **today**; see "Use now".

| Repository | Commit, date, version | Verdict | In one line |
| --- | --- | --- | --- |
| Zicore/swash | `339d120f`, 2026-12-18, no release, package 0.1.0 | take parts | Shore, open sea, underwater view |
| Michalogene/cloud-atlas | `e0efbc89`, 2026-12-23, no release, package 2.0.0 | take parts; tool optional | Sky, clouds and the light they give |
| maxliebscher/AllWeatherJS | `e93a83d0`, 2026-12-23, no release, package 0.3.0 | take parts | Lightning, storm fronts, far rain, sunbeams, rainbow |
| maxliebscher/WateryJS | `cd086ac6`, 2026-12-24, 96 commits after v0.8.4 | take parts | Boats, reading the height of the sea, streams; not its look |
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
| Wet stones | swash `rock.wgsl` | None that knows how high the water came | new |
| Open sea, shape and height | swash, with a 400 or 2,400 m tile in front | `createFftOcean`: right idea, but waves far too high and some counted twice | replace, under the rule below |
| Swell from far away | **new, ours**, inside swash's waves | None of its own | new |
| Mesh of the sea | swash `Patches.ts`: fine near the camera, coarse far away | One flat grid of at most 512 × 512 | replace |
| Foam that stays after the crest | swash | Foam appears only where the surface folds at that moment | replace |
| Height of the water at a point | Our own reader of the drawn sea: swash's tile blending, in the way of WateryJS `probes.js` | `sampleHeight`: 24 waves, no sideways correction | replace |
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
| Rainbow | AllWeatherJS, 15 lines in `march.js` | None | new |
| Lightning | AllWeatherJS for shape and glow | `createStormLightning`: 2 to 4 seeded flashes, no leader, no afterglow, clouds stay dark | replace the drawing, keep its random rhythm |
| Thunder timing | **ours** | delay from distance, with recorded sound | keep |
| Wind | Solstice | Grass, trees, snow, rain, leaves and water each have their own | replace |

Our water surfaces also overlap each other: `createWaterSurface`, `createAnalyticWater`, `createRiverWater` and `createFftOcean`. The port should end with three: sea, river, and one cheap surface. `createWaterSurface` is the one to drop.

## Faults found in our own code

Found while comparing. Nothing was changed. Whoever ports these files must not copy them.

1. **The sea is far too high.** At 8 m/s of wind the waves of `createFftOcean` come out at 4.6 m, where the measured value for that wind is about 1.0 m. At 15 m/s they are 8.5 m instead of 2.1 m. Three causes multiply: the spread over directions adds up to 1.98 instead of 1, each wave is added in both directions, and the starting curve is on the high side. Neighbouring wave bands also overlap, but that adds less than 1 % of the energy. Checked by adding up every wave of one band by hand.
2. **Boats float on another sea.** `sampleHeight` gives 1.9 m at 8 m/s while the drawn sea has 4.6 m, because it uses 24 waves of each band.
3. **Rain streaks ignore the shutter.** They are 0.48 to 0.76 m long, by the speed of each drop, and nothing tells them the shutter time. At 1/48 s a drop falls about 0.32 m.
4. **Rain and snow jump when the wind changes.** Both multiply the wind by the time since the start. The snow field has a `setWind` that causes it. The rain sheet has none, so there it happens only when a film changes the wind value itself.
5. **`createUnderwaterGodRays` is hidden by any object in front of its back wall**, even the light that lies before the object.

## Use now

`docs/notes/three-cookbook.md` in swash (`339d120f`) describes how three.js r187 with WebGPU really behaves: own textures inside materials, WGSL, compute, shadows, temporal anti-aliasing, timestamps, and a table of traps. Whoever builds `gpu-core` or ports `film-stage` should read it first. The clone is in `E:\mc-webgpu\ref\repos\Zicore__swash`. Its speeds come from an RTX 5090. Check each claim before relying on it, and do not copy the file here.

`docs/notes/look-targets.md` in the same place lists measured beach brightness. It can check any beach picture today.

## Two rules for all categories

**1. A frame may not depend on the frames drawn before it.** Several sources step forward or blend with old frames. Each category has a line "One frame alone" that says how that is avoided, with passes and cost. The test is always the same: draw a shot in order, then in shuffled order, and compare the pixels.

**2. Old code leaves only when the new one has won.** For sky and sea, building straight from the new source is allowed, without translating the old file first. But the old code is what the port must match until a side-by-side picture, in the same scene and the same weather, shows that the new one is better. For the sea that means 8 and 15 m/s, and a calm sea under long swell. After that the old code is removed, not kept beside the new.

Costs marked "measured" come from a page's own counters on our RTX 3060 at 1280 × 720. Costs marked "estimate" are worked out from them.

## Categories to build, best first

### 1. sky: air, clouds, their shadows and the light they give

- **Gain:** any hour and weather, with clouds that look real from the ground, inside and above. Clouds, haze, shadows on the ground and light on faces all agree. Aeroplane, mountain and storm shots become possible.
- **Source:** cloud-atlas `e0efbc89`:
  - air: `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts`
  - clouds: `src/shaders/{cloudFieldGLSL,skyscapeCloudShader}.ts`, and all the noise in `src/weather/CloudTextures.ts`
  - from `src/shaders/cloudShader.ts` only two small texts: `FULLSCREEN_VERTEX_SHADER`, which every pass uses, and `CUBE_TO_EQUIRECT_FRAGMENT_SHADER` for the HDR file. An earlier version of this survey said the noise is there. That was wrong: the rest of the file draws single clouds
  - how they are put together: `src/shaders/skyCompositeShader.ts`, the order of passes in `src/scene/CloudEngine.ts`, the settings in `src/weather/{VolumetricCloudSystem,WeatherSystem}.ts` and `src/sky/SkyRecipe.ts`
  - HDR export: `captureEquirectangularHDR` in `CloudEngine.ts`, `src/export/SkyExporter.ts`
  - Cloud shadows: Solstice `crates/solstice-render/shaders/clouds/shadow.wgsl`. Only its loop is used; the density it reads must come from the cloud-atlas field.
  - Sunbeams: AllWeatherJS `sunWindow` in `src/clouds/sunbeams.js`; see "Light shafts". It asks for the cloud shadow map with its centre, two axes and strength (step 12 gives them), and for the air (`cloudAir`, `cloudPath`), which must be set from step 1.
  - WGSL examples of the same air model: Solstice `shaders/common/atmosphere.wgsl`, `shaders/sky/luts.wgsl`, and swash `src/render/sky/`.
- **Everything here is in kilometres.** Camera place, height above the sea, layer base, distances and wind drift. Our scenes are in metres. So divide by 1,000 in one place, where the uniforms are filled, and add the height of the film's origin above the sea. The cloud base is 1.88 km up, the highest top 9 km, the end of the march 285 km.
- **From an empty file to the first picture:**

  | Step | Part | Source |
  | --- | --- | --- |
  | 1 | Four tables of the air: loss of light, light bounced many times, the sky seen from here, light on the ground | `AtmosphereLuts.ts` and `atmosphereGLSL.ts` |
  | 2 | Sun direction | our `day-night.ts` |
  | 3 | Picture 1, air alone: sky, sun disc, haze on the scene | `skyCompositeShader.ts` for the sky. Haze on objects is ours: call `integrateAir` with the distance along the ray in km, from the film's depth |
  | 4 | Noise for the clouds: shape 128³, detail 96³, weather and cirrus 1,024², blue noise 64² | `createProceduralCloudTextures` in `CloudTextures.ts`. Its picture of sea waves belongs to its sea: leave it out. The wind of the cirrus has a flat stand-in built in for when the extra textures are missing |
  | 5 | Weather and cloud settings | `WEATHER_REGIMES` and `evaluateWeatherAtmosphere` in `WeatherSystem.ts`, with our sun (`manualSun`); `VolumetricCloudSystem.ts` for the default values and the uniforms; `deriveSeedParams` in `SkyRecipe.ts` for the seed. Leave out `exposure` and `underDeckGain`: they imitate an eye, and our exposure does that |
  | 6 | Weather map back on the processor | `readWeatherGrid`. Read it once when the shot is loaded and wait for it |
  | 7 | Movement of the clouds | ours: a distance in km from the wind curve, in place of the adding up in `stepFrame` |
  | 8 | The cloud pass: colour, light let through, mean distance | `skyscapeCloudShader.ts`, ended by the scene. See "Clouds and objects" |
  | 9 | 16 passes with equal weight, each with a scene picture and its depth | ours, see "Clouds and objects" and "One frame alone" |
  | 10 | Clouds and scene together | ours, in each pass: `cloud colour + light let through × scene`, before exposure. No comparison of distances. The mean distance (`outDepth`, divided by the density) is only for haze and for motion |
  | 11 | Lower half of the sky picture | ours: the ground colour of the film in place of its sea |
  | 12 | Shadow map of the clouds | the loop of Solstice's `shadow.wgsl` over the density of step 8. It works in metres and the clouds in km. Keep only `exp(-depth)`: its extra 30 % and its floor of 4 % stand for light scattered on, and step 15 has that light already |
  | 13 | Lightning inside the clouds | its inputs stay 0 until `storm` fills them |
  | 14 | Exposure and tone curve | our post chain. Take the linear colour (`uLinearHdrExport`), not its own AgX |
  | 15 | Light of the sky and clouds for the scene | the HDR capture as six cube faces, then three.js's own filter for sky light. Taken from the place of the subject, **without the sun disc** (leave out `sunDisc`) |
  | 16 | Direct sunlight on the scene | ours: one directional light. Strength and colour = `SUN_IRRADIANCE` × `sunTransmittance` at the height of the subject × the cloud shadow of step 12, looked up for each pixel. Same scale as the sky, so one exposure fits both. Our shadow maps cut it as usual |

- **Why the sun is a light of its own.** The drawn disc is held at 90 times the sun's strength, so that a picture file can hold it. That carries only about 0.5 % of the real sunlight. Lit by the capture alone, a sunny scene would have no sun and no shadows. With the disc in the capture and a light beside it, it would be counted twice. The disc stays in the picture the camera sees.
- **Cloud shadow above the ground.** The map is made for height 0. For a point higher up, look it up where the line from that point away from the sun meets height 0. That is right only below the clouds. For an aeroplane or a peak inside or above them, ask `sunOpticalDepth` of the cloud shader from the point itself, at each pixel of that object.

**Clouds and objects.** Upstream there is no scene, so its march never stops for one. Ours does. No averaged distance can do this: a wing inside a cloud has cloud before it and behind it.

- **The rule:** in every pass, `tOut = min(tOut, scene distance)`. The scene distance is measured along the ray, in km: the depth in metres divided by the cosine between ray and camera axis, divided by 1,000. Empty sky counts as endless.
- **Four changes in the shader** so that this looks right:
  1. **The last piece is lost upstream.** The march stops as soon as a step passes `tOut`, and the cloud between the last sample and the object is not counted. One step can hide up to 45 % of what lies behind it, and more beyond 1.5 km. Shorten the last step so that it lands on `tOut`, and add that piece.
  2. **Clouds near the lens are thinned.** One line lowers the density to 12 % at 20 m and brings it back at 300 m, to keep a flying visitor's view clear. An aeroplane 50 m away inside a cloud would look almost clear. Make it a setting, off for films.
  3. **The rain under storm cells** is drawn after the march with its own distance and ignores objects. Leave this block out. Far rain is the job of `storm`, by one method only.
  4. **The noise at the start of each ray** counts frames. Take the number of the pass.
- **Far mountains** must sink with the curve of the earth, as in `sea`: 60 m at 30 km. The clouds are bent already, our scene is flat.

**(a) What this means for the 16 passes, and for smaller clouds**

- **Average finished pictures, nothing else.** Pass number i: move the picture by a part of a pixel; draw scene and depth; march the clouds along **the same moved ray** to that depth; put both together. Then average the 16 results. At the edge of a wing some passes hit the wing and some the sky behind it, and each has the right cloud. The edge comes out smooth.
- **Never average or blur depths, and never average the clouds alone.** A mean of 100 m and 20 km is a place where nothing is.
- **The scene is then drawn more than once.** The film's own renderer does this already for motion blur (`shutterTimes`). Its pictures and the cloud passes are the same passes. If a film draws 16 pictures for a frame, each gets one cloud pass. If it draws 8, each gets two, with the same ray and depth and other noise. With one picture all 16 use its one depth: the clouds are smooth, but the edges are as hard as the scene's own, and any smoothing must come after the clouds are in.
- **Clouds at lower resolution: not in films.** One large cloud pixel covers wing and sky together but has one depth, so it leaves a bright or dark rim round every object. Upstream always works this way, at 48 to 88 % of the width, and its filter `SKYSCAPE_RESOLVE_FRAGMENT_SHADER` mixes neighbours without knowing about objects. Do not take that filter. A preview may use smaller clouds if it marches again at full size wherever the scene distances inside a large pixel differ.

**(b) Things without one single depth**

| Thing | What to do |
| --- | --- |
| Hair, leaves, fences, wires | In each pass they are either there or not (`alphaTest`, or a threshold from noise that changes with the pass), and they write depth. The average gives half-covered pixels with the right cloud. Do not draw them half transparent |
| Motion blur | Each scene time has its own depth, camera and cloud drift. Put the clouds in first, then average the times. A blur made afterwards from movement must also run after the clouds are in, and it is only an approximation at edges |
| Blur of the lens | The same for real lens samples: each has its own ray start and depth. A blur made afterwards runs on the joined picture |
| Glass, water drops, other clear surfaces | They write no depth, so the march goes through them to the solid thing behind. Clouds between camera and glass would then be drawn behind the glass. For a window at the camera that is right: nothing lies between. For glass further away inside a cloud, march in two pieces for those pixels: scene, cloud behind the glass, glass, cloud before it. One cut only, at the nearest pane |
| Smoke and explosions from `vdb.ts` inside a cloud | **Not solved.** Two soft volumes in one place need one march through both. Until a film asks for it: put the smoke in as a clear surface at its middle distance |

- **Also not in it:** an aeroplane throws no shadow into the cloud, since the cloud does not read our shadow maps.
- **Everything else that runs along the view obeys the same rule:** haze, sunbeams, and the far rain and lightning glow of `storm` end at the scene distance of their own pass.

- **The pictures we judged may show more than this.** The hosted page loads extra textures from `public/sky-fluid` by itself: simulated wisps for torn cloud edges, and wind for cirrus. We leave them out at first and use the noise of step 4, which the shader has for that case. So compare our first clouds with and without them. They are 3.3 MB. The readme calls the simulated volumes CC0 and does not name these textures. Before we ship them, ask the author, or make our own with the notebook in `colab/`.
- **Target:** new `packages/film-stage/src/{atmosphere,clouds,sky-light}.ts`; entries in Blood Studio's panels and `skill-data/lighting`.
- **Replaces:** `createPhysicalSkyDome`, `createVolumetricCloudDome`, `createCloudLayer` and the `cloudShadows` pattern in `gobo.ts`, under rule 2. Keep `createDualHdriSky`, stars, moon and `day-night.ts`.
- **One frame alone:** not as shipped. `renderConvergedFrames` clears the picture history, but keeps its counter of random offsets, and the wind is added up step by step. Its blending also lets the first noisy pass weigh about 40 % after 16 passes. For films:
  - draw a fixed number of passes, always with the same list of offsets from 0, and give each the same weight. The HDR export already works this way.
  - work out the cloud drift from the shot's wind curve
  - switch off the automatic quality, which follows the speed of the computer
  - **Cost, corrected.** Measured is one pass of 4.0 to 4.7 ms at 720p, looking up from 320 m and above the clouds. But the page draws its clouds smaller, at 62 to 88 % of the width for the qualities `medium` to `ultra`, and I did not note which one ran. At full size a pass costs 1.3 to 2.6 times as much. So 16 passes: estimate 85 to 200 ms at 720p and 190 to 440 ms at 1080p, not 65 to 160 ms as this survey said before. Objects in front make it cheaper. The scene itself is drawn as often as the film asks, which is counted there. Compare 8, 16 and 24 passes by eye first.
- **HDR light:** the export draws a sea in the lower half and multiplies by the exposure. For lighting, put our ground colour there and divide the exposure out.
- **New weight:** no dependency. About 120 KB of shaders and texture makers to rewrite.
- **Licence:** MIT notices of cloud-atlas, SamG-Coder and AllWeatherJS.
- **Compare:** noon, sunset, overcast and above the clouds, beside today's domes and beside a Poly Haven photograph with the same sun height. Then a landscape with a cloud crossing the sun: ground, trees and haze must darken together.
- **Must pass, before the old domes go.** Each at 1080p, drawn in order and shuffled:
  1. **An aeroplane inside a cloud,** 50 m, 200 m and 1 km away, flying through. The near wing is clearer than the far one. The hull fades evenly and never appears or vanishes at once. No rim round it.
  2. **A mountain standing in a cloud,** 5 km and 30 km away, with a camera that moves sideways. Cloud before it and behind it, the peak free above. No line where the cloud meets the rock, and no jump while the camera moves.
  3. **The same aeroplane with motion blur,** its propeller turning, and a tree or a head of hair in front of a bright cloud: no bright or dark rim.
  4. **A grey card and a white ball on the ground at noon and under a closed sky:** hard shadow at noon with the sky giving about 7 % of the light, no shadow under the closed sky.
- **Numbers.** Check numbers from nanolize (see its section): blue sky gives about 7 % of the sun's light at sea level.
- **Needs:** `gpu-core`, lights and shadows ported, and from the film renderer the bare scene colour and its depth **for each of its pictures**, before exposure and before anything clear is drawn. Agree the brightness scale with whoever ports exposure, because cloud-atlas has no physical units.
- **First step:** air alone, with haze and the HDR export. It is useful by itself. Then clouds, then shadows and sunbeams.
- **Doubt:** small cloud pieces look like cotton in places. cloud-lab draws finer edges; use its pictures as the target. If a film shot is static, a photographed sky still wins.

### 2. shore: waves that break, wet the sand and leave foam

- **Gain:** a beach that passes for real footage. This is the largest visible jump in the survey.
- **Source:** swash `339d120f`:
  - water: `src/sim/{Water.ts,water.wgsl,surf.wgsl}`, `src/ocean/{seaSample,longwaves}.ts`; mesh and foam detail are shared with `sea`
  - wet sand: `src/sim/Sand.ts`, `src/sim/sand/`, `src/sim/SolidMap.ts`, `src/shaders/{sand,noise}.wgsl`
  - drawing: `src/render/materials/`, `src/render/foam/`, `src/render/sand/`, `src/render/common.wgsl`
  - wet stones: `src/world/rocks/rock.wgsl`, the functions `rock_wet_band`, `rock_wet_poured`, `rock_wet_carried` and `rock_soaked`. They darken a stone up to the line the water reached, leave a film that runs off, and dry it in patches. `rockMaterial.ts` shows what they need
  - **the place must be ours.** The solver and the materials are joined with text from `src/world/scenes/`: the ground, and `scene_shelter()`, which says how much swell reaches a spot. Each beach of ours needs all ten names of step 3 below
  - Method for a loop: anywater `071bc067`, `shoreline/bake.py`, `retention.js`.
  - Idea for filtering near the waterline: anywater `shoreline/front.py`. It averages depth and foam by their **distance from the moving waterline**, not at fixed places. At fixed places the average leaves a second hump on the sand after the wave has gone. Use it wherever we shrink or blend stored water.
  - Idea for foam left on the sand: anywater `shoreline/drainage.py`. The retreating edge leaves part of its foam along the whole strip it crossed. Each cell has a film on top and water in the pores; the foam lives 2 to 3 s, opens as they drain, and the next wave rinses it. Swash has stranded foam too (`foam.wgsl`), so look at it first and take this only if the sand stays bare.
  - Idea for spray where a wave hits a rock: anywater `shoreline/impact/`. Each drop is stored once with start time, place, speed and length of flight, so any moment can be drawn. Its picture is made for one rock; take the method, not the look.
- **From an empty file to the first picture,** found by following every import:

  | Step | Part | Source |
  | --- | --- | --- |
  | 1 | Compute passes, textures, uniforms, text joined into materials | `gpu-core`, in place of `src/gpu/` and `src/render/wgsl.ts`. Grid sizes from `src/app/quality.ts`, level `high`, as fixed settings |
  | 2 | Shared numbers: `DOMAIN` 72 m, `SHELF_DEPTH` 2.2 m, `WORLD_WGSL` | `src/app/contracts.ts`; ours may change the size |
  | 3 | The place | ours, for each beach. Ten names, explained in `src/world/scenes/types.ts`: `scene_height`, `scene_shore`, `scene_far`, `scene_farSplit`, `scene_cover`, `scene_surf`, `scene_shelter`, `SCENE_COVER`, `SCENE_TOP`, `SCENE_MAP`. Example: `beach.ts`, `farMap.ts` and `src/shaders/island.wgsl`. Where water meets the rim, the ground must lie at `-SHELF_DEPTH` |
  | 4 | Swell that drives the rim | `longwaves.ts`, and `SEA_WGSL` from `seaSample.ts` |
  | 5 | Short waves on top | `WindWaves.ts` from `sea`, a second set with swash's own values: the right column of the settings table there |
  | 6 | Stones seen from above | `SolidMap.ts`. It takes shapes and places from `src/render/BodyPool.ts`; ours gives it the meshes of the film |
  | 7 | Water | `Water.ts`, `water.wgsl`, `surf.wgsl`, with `noise.wgsl` and `foam.wgsl` joined in |
  | 8 | Sand: height, wetness, ground water, fine relief | `Sand.ts` only points to `sand/SandNext.ts`. With it: `BindCache.ts`, `BodyMaps.ts`, `DetailField.ts`, and `common`, `grid`, `ground`, `shapes`, `detail`, `sample.wgsl` |
  | 9 | Digging | not wanted, but `SandNext.ts` and `DetailField.ts` do not build without `Tools.ts`, which needs `law.ts`. Bring both with an empty list of actions, or cut the list out of the shaders. From `Rills.ts` only a counter (`sandResets`) is used: drop it |
  | 10 | Order of one step | `src/sim/World.ts`: stones, water, sand |
  | 11 | Mesh | `Patches.ts` from `sea`. Sand and water use the same patches, so that they never cut through each other |
  | 12 | Pictures of sand and foam | `SandMaps.ts` with `src/render/sand/bake.wgsl`; foam pictures from `sea` |
  | 13 | Materials | `surfaces.ts`, `sand.wgsl`, `water.wgsl`, `src/render/common.wgsl`, `src/shaders/sand.wgsl`. The water also joins in `optics.wgsl` and `surface.wgsl` of `underwater` |
  | 14 | Values of the frame | the `frame_...` functions made in `src/render/Frame.ts`: sun, sky light, camera, wind, swell and more. Ours fills them. Fire and plankton (`frame_fireLight`, `frame_mood`) are 0 |
  | 15 | Sun shadow, mirror image of the sky, haze | ours, under the same names: `shadow_sun`, `sky_reflection`, `sky_hazed` |
  | 16 | Dark contacts under stones | `src/render/SkyOcclusion.ts`. It renews a quarter of its map each frame; draw all four quarters for every film frame |
  | 17 | Light patterns on the bed | `Caustics.ts` from `underwater`. Until it exists a texture of 1 × 1 with the value 1, which means even light |
  | 18 | Ground beyond the square | `src/render/FarMap.ts`, if the place asks for it; otherwise 1 × 1 stand-ins, never read |
  | 19 | Marks of falling drops | `landing-sample.wgsl` with a window of size 0, which returns nothing |
  | 20 | What lies under the water | the opaque scene and its depth, from the post chain |
  | 21 | Stones that get wet | the four functions of `rock.wgsl` in our own stone material. They read the line the water reached (`foam`, fourth channel), the water itself, and `damp`. The colour of the stone is ours; its scans and `RockLibrary.ts` stay behind. `rock_wet_carried` is only for stones that are thrown, with values from `src/physics/wetting.ts` |

  Left out: `solid.wgsl` (its own objects), `src/render/spray/`, plants, camp, `Probes.ts`, `SurfSense.ts`.
- **Target:** new folder `packages/film-stage/src/shore/`. The table of beach brightness from `docs/notes/look-targets.md` goes to `skill-data/lighting/references/`.
- **Replaces:** `shoreY` and the sine wash in `water-fft.ts`.
- **One frame alone:** it steps forward at 60 steps a second. Run the shot once from a seed, save the state every two seconds, and replay from the nearest one.
  - **Fix the number of small steps first.** `Water.step()` chooses it from the depth and speed the graphics card reported some frames ago. In our run it stayed at 3, but nothing promises that.
  - **Always start the same way.** The swell grows over the first 6 s (`ramp` in `World.ts`), and the first waves then have to reach the sand, wet it and leave foam. Run at least 20 s before the first film frame; with a dry beach longer, until the wet line stops changing. This run-in is part of the seed: same length, same steps. WateryJS `src/swash/solver.js` is the model for it: a fixed 120 steps a second, a fixed run-in of 9 s, a stored state after it, and a jump back that starts again from that state. Its waves come in as a function of time alone, as swash's do. It refuses to replay more than 16,384 steps. Its `primeAt` starts at another time and gives **another** beach, so never use two starting points in one shot. The solver itself stays: it has 90,000 cells at most, for a patch of 8 × 8 m.
  - **A state must hold** water, foam, drift, dampness, load, zones, rollers, the last drawn surface, foam rafts, the clocks, and the sand. The water part is about 59 MB for a grid of 1024, and 132 MB for the 1536 of quality `high` (added up from its texture formats).
  - **Cost:** about 10.4 ms for one step with its drawing at quality `high` (measured), so two steps for a film frame at 30 fps, estimate 21 ms. A jump replays at most 120 steps, estimate 1.3 s.
- **Proof so far:** a reviewer ran the water solver twice on this card with a 1024 grid, 1,200 steps (20 s), swell of 0.42 and 0.8 m, and three different timings of the read-back. The final depth was the same in every cell. **Not covered:** sand, foam, spray, underwater, other cards, and starting again from a saved state.
- **New weight:** no dependency. The whole swash scene is 20.9 ms (measured).
- **Licence:** MIT notice of swash.
- **Compare:** the same beach shot with today's ocean and with the new one, beside real footage. Measure dry, damp and soaked sand and foam against the table.
- **Needs:** `gpu-core`; `sea` for waves, mesh, foam and water colour; shadows and a depth of the opaque scene; and a place to store states, agreed with `film-physics`.
- **Doubt:** the roller and foam edges show small blocks at 720p. On a different card a state may differ slightly, so do not mix cards within one shot.

### 3. sea: open water that matches real seas

- **Gain:** the right height and roughness for each wind, long swell from far away, foam that lingers after a crest, a sky reflected as it really is, and boats that sit in the water you see.
- **Source: swash `339d120f`, one set of waves for everything.** `sea` is complete with these files. It does not wait for `shore`.
  - waves: `src/ocean/{WindWaves.ts,spectrum.ts,windwaves.wgsl,mips.wgsl}`
  - reading and light: `src/shaders/ocean.wgsl`
  - mesh: `src/render/Patches.ts`
  - how the sea is put together and shaded: `lab/ocean/{main.ts,sea.wgsl}`
  - foam detail: `src/shaders/foam.wgsl`, `src/render/foam/{foamTextures.ts,foamBake.wgsl}`
  - colour of the water: `src/render/underwater/optics.wgsl`, so that it is the same from above and below
  - rain rings: Solstice `shaders/rain/rings.wgsl`, a function of time and place
- **Not taken:** `src/ocean/longwaves.ts`. It is a second set of waves, for the shelf of the beach, and belongs to `shore`. Out at sea the swell comes from the same tiles; see "Swell".
- **Why not swash's waves as they are:** the beach leaves out every wind wave longer than 8 m. At 8 m/s only 7 % of the wave energy is left, at 15 m/s about 1.5 %. Out at sea it would look like a windy lake.
- **Why not WateryJS's waves under swash's:** its three tiles hold waves from 264 m down to 5 cm, swash's from 8 m to 2 cm. Together, everything shorter than 8 m is counted twice.

**All settings.** The waves depend on these values and on nothing else. Several differ from swash's own. The tables of heights, swell, mesh and reader were calculated from this one.

| Setting | Value | In swash's code |
| --- | --- | --- |
| `size` | 256 | 256 |
| `cascades` | 4 | 3 |
| `PATCHES`, short layout | 400, 61.7, 10.13, 1.637 m | 61.7, 10.13, 1.637 m |
| `cutoff`, short layout | 400 m | 8 m |
| `PATCHES`, long layout | 2400, 230, 22.3, 2.17 m | none |
| `cutoff`, long layout | 1000 m | none |
| `TURNS` | 0.37, -0.61, 1.12, -1.43 | the same |
| `FINEST` | 3 | the same |
| `LOOP_SECONDS` | 1024 | the same |
| `depth` | 200 m | 12 m |
| `film` | 0 | 0.8 |
| `spread` | 1 | 0.75 |
| `choppiness` | 1 | the same |
| `whitecaps` | 1 | the same |
| `direction` | 1.270796 (π/2 - 0.3) | the same |
| `seed` | 1 | the same |
| `fetch` at 2, 3, 8 and 15 m/s | 80 km | 0, which means "typical for this wind" |
| `fetch` at 20 m/s | 500 km | the same 0 |
| swell width in ln k | 0.16 | none, ours |
| swell spread | 12° | none, ours |

Leaving `depth`, `film`, `spread` or `fetch` at swash's value is the easy mistake here: the heights and slopes below then come out differently. A film may of course choose another wind, direction, fetch or seed.

Six more values belong to foam and gusts. Gusts: strength 0.3, drift 0.6 of the wind. Foam: life 3.85 s, `ACTIVE_SHARE` 0.12 to start with, fading in between 5 and 8 m/s of wind as in `setWind`, foam pictures of 2,048 texels with `salt` 1.

**Two tile layouts, one setting.** `layoutBands` splits the waves by itself, and each wavelength belongs to one tile only.

| Layout | Tile | Waves it holds | One texel | Texels in its shortest wave |
| --- | --- | --- | --- | --- |
| short | 400 m | 400 to 6.1 m | 1.56 m | 3.9 |
| | 61.7 m | 6.1 to 0.97 m | 0.24 m | 4.0 |
| | 10.13 m | 0.97 to 0.16 m | 0.04 m | 4.0 |
| | 1.637 m | 0.16 to 0.019 m | 0.006 m | 3.0 |
| long | 2400 m | 1000 to 28.8 m | 9.4 m | 3.1 |
| | 230 m | 28.8 to 2.8 m | 0.90 m | 3.1 |
| | 22.3 m | 2.8 to 0.27 m | 0.087 m | 3.1 |
| | 2.17 m | 0.27 to 0.025 m | 0.0085 m | 3.0 |

- **Short** is for winds up to 15 m/s without swell, seen from low down. It is sharper close to the camera.
- **Long** is for swell, for more than 15 m/s, and for high aerial shots. Both cost the same.
- A long crest changes where two random triangles blend. A triangle is about three quarters of a tile wide: 305 m or 1,830 m. The author asks for about six waves in one. On the short layout there are 10 at 8 m/s, 5 at 15 m/s and fewer than 2 at 20 m/s. So look at 15 m/s first; if one can follow a crest until it changes, use the long layout there too.

**Heights and slopes.** "Slope" is the mean square slope, the number behind glitter and roughness. "Real height" is the Elfouhaily formula, "real slope" the measured law of Cox and Munk for clean water.

| Wind | Longest strong wave | Real height | Height, short and long | Drawn by the card, short and long | swash as it is | Ours today | Real slope | Slope, both layouts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2 m/s | 4 m | 0.10 m | 0.10, 0.10 m | 0.09, 0.09 m | not worked out | not worked out | 0.013 | 0.013 |
| 3 m/s | 7 m | 0.21 m | 0.21, 0.21 m | 0.19, 0.19 m | 0.19 m | 1.9 m | 0.018 | 0.018 |
| 8 m/s | 31 m | 0.97 m | 0.97, 0.99 m | 0.93, 0.91 m | 0.25 m | 4.6 m | 0.044 | 0.044 |
| 15 m/s | 61 m | 2.12 m | 2.09, 2.13 m | 2.02, 1.95 m | 0.26 m | 8.5 m | 0.080 | 0.080 |
| 20 m/s | 194 m | 6.14 m | 6.11, 6.09 m | 6.04, 5.98 m | not worked out | not worked out | 0.105 | 0.105 |

"Height" is one sea built up on the real grid. "Drawn" is lower, because the card reads between the texels in a straight line. On the long layout that takes 6 to 8 % at 8 and 15 m/s.

**Swell.** Old swell from a far storm: long, regular, in a narrow band of directions, also when there is no wind. No source has it for the open sea, so this part is **ours**.

- **Where:** in `initial_amplitude` of `windwaves.wgsl`. The energy of the swell is added to `density`, before the amplitude is worked out. So the picture, the foam, the reader, the waterline and the light patterns all get it, and nothing is counted twice.
- **Settings:** height `Hs` in metres, period `T` in seconds, its own direction, spread. Height 0 switches it off. For a calm sea keep a wind of 2 m/s.
- **Formula:** `(Hs/4)² · exp(-ln²(k/kp) / (2·0.16²)) / (0.16·√(2π)) / k² · norm · halfˢ`. Here `kp = (2π/T)² / 9.81` and `s = 2/spread² - 1`, with the spread in radians. `half` and `norm` are those of the wind waves, worked out for this direction and this `s`.
- **Exact height:** a tile holds only some of the possible waves, so the height would come out a little wrong. Add up the swell energy over the waves the tiles really hold, once on the processor, and multiply by one factor that gives `Hs`.
- **Foam limits:** `setWind` works out the breaking limits from the wind alone. Before that, add the swell's `elevation`, `compression` and `peaking` to the numbers of its tile, summed over the same waves. Otherwise swell crests count as breaking and the sea turns white.

Which tile can carry it? Worked out with 12 seeds for each case. "Likeness" compares the water with itself one wavelength further along. Free swell of this kind gives 0.60. A lower number means that the triangles cut the swell to pieces.

| Period | Wavelength | 400 m tile | 1000 m tile | **2400 m tile** | Strong waves in the 2400 m tile | Waves in one of its triangles |
| --- | --- | --- | --- | --- | --- | --- |
| 8 s | 100 m | 0.45 | 0.57 | **0.59** | 210 | 18 |
| 10 s | 156 m | 0.27 | 0.52 | **0.58** | 86 | 12 |
| 12 s | 225 m | 0.07 | 0.49 | **0.57** | 41 | 8 |
| 14 s | 306 m | 0.05 | 0.39 | **0.52** | 24 | 6 |
| 16 s | 400 m | 0.00 | 0.28 | **0.52** | 13 | 4.6 |

So swell needs the 2400 m tile. That is why the long layout has it. The version of this survey before proposed 1000 m; that is good enough for strong wind, not for swell of 12 s and more.

| Case, long layout | Wanted height | On the grid | Drawn | Likeness one tile further, blended | Without blending |
| --- | --- | --- | --- | --- | --- |
| wind 2 m/s, swell 1.5 m of 8 s | 1.50 m | 1.50 m | 1.45 m | 0.02 | 1.00 |
| wind 2 m/s, swell 2.5 m of 14 s | 2.50 m | 2.50 m | 2.51 m | 0.01 | 1.00 |
| wind 2 m/s, swell 3 m of 16 s | 3.00 m | 3.00 m | 3.01 m | 0.00 | 1.00 |
| wind 8 m/s, swell 2 m of 12 s | 2.22 m | 2.22 m | 2.15 m | 0.01 | 1.00 |

A likeness of 0 one tile further means it does not repeat. 16 s is the limit for now: longer swell was not worked out.

**The mesh.** One mesh: `Patches.ts`, square patches whose vertices stay at fixed places in the world. The lab draws rings around the eye instead. Those vertices slide over the waves when the camera moves, which would shimmer. Settings: `resolution` 64, `baseSize` 1.6, `baseRange` 5, `levels` 18, `maxPatches` 4096.

A triangle cuts the top off a wave. How much, at 8 m/s; 15 and 20 m/s are much the same:

| Distance between vertices | Typical error | Worst | These patches have it at |
| --- | --- | --- | --- |
| 0.025 m | below 1 mm | 2 mm | up to 3.5 m |
| 0.05 m | 1 mm | 3 mm | about 5 m |
| 0.1 m | 3 mm | 10 mm | about 10 m |
| 0.25 m | 8 mm | 25 mm | 20 m has 0.2 m |
| 0.5 m | 18 mm | 62 mm | 50 m has 0.4 m |
| 1 m | 34 mm | 128 mm | 100 m has 0.8 m |
| 2 m | 64 mm | 292 mm | 200 m has 1.6 m |

- **Rule near the camera:** vertices at most 1 % of the distance apart, never finer than 0.025 m. With a lens of 40° and 1080 lines the error is then typically half a pixel and at worst about two. The settings above do that.
- **Rule for a hull:** at most 0.1 m between vertices wherever the waterline of a boat can be seen meeting the water. Then the water is at most about 1 cm off. The settings do that up to 10 m from the camera. From further away the error grows in the world, but not in the picture.
- **Long lens:** multiply `baseRange` by `tan(20°) / tan(fov / 2)`: 10.3 for 20°, 20.8 for 10°. Use the longest lens of the shot for the whole shot, or the mesh changes while zooming. See the next table for what it costs.
- **It must reach the horizon.** The horizon is 13 km away from 12 m up, 27 km from 50 m, 38 km from 100 m. Swash's 14 levels end at 13.1 km from the scene's origin. From 50 m that leaves a gap of 1.6 pixels with a 40° lens and 6 with 10°; from 100 m it is 5 and 20. **18 levels, always:** 210 km, enough up to 2,800 m of height, and nothing changes when the camera climbs. Higher than that take 20. The far end of the camera must lie behind it, with reversed depth.
- **Too many patches is an error.** `select` in `Patches.ts` leaves out every patch after the last one allowed, without a word. A long lens low over the water would lose pieces of sea. Ours stops with an error that names the lens and the number.

  | Lens | Patches, camera at 1.7 m | at 100 m | Triangles, worst |
  | --- | --- | --- | --- |
  | 40° | 360 | 250 | 3 million |
  | 20° | 1,070 | 770 | 9 million |
  | 10° | 3,340 | 2,570 | 27 million |
  | 5° | 11,300 | 9,270 | 93 million |

  Counted with 18 levels, the camera 3 km from the origin, for a shot that also zooms out to 40°, a little on the high side (`reach.ts`). This survey said 1,160 for 10° before; that was one direction only. Below 10° do not refine this much: use a coarser `baseRange` and look at the picture.
- **Two changes are ours.** The boxes that decide what is in view are made for a beach, from -2 or -14 up to 6 m. Set them from the highest crest and lowest trough of this sea, and lower the bottom with the curve of the earth. And that curve itself: take `r² / (2 · 7.4e6)` off the height, as `sea_vs` in the lab does. Anything standing on the water far away needs the same: 7 cm at 1 km, 0.6 m at 3 km.

**From an empty file to the first picture.** Every step has a named source or is ours.

| Step | Input or part | Source |
| --- | --- | --- |
| 1 | Textures, compute passes, uniforms, WGSL in materials | `gpu-core`, in place of `src/gpu/` and `src/render/wgsl.ts` |
| 2 | Waves: displacement and slope textures, `tail`, sampler | `WindWaves.ts` and its three files, settings from the table. Ours: layouts as a setting, swell, limits for more tiles, `travel` and foam step from film time |
| 3 | Foam pictures: lace, raft, dome, response | `createFoamTextures`, once for the scene |
| 4 | Mesh | `Patches.ts` with the changes above. One `createSet()` for a `Mesh` with `frustumCulled = false`; `patches.update(camera, reversedDepth)` before each frame |
| 5 | Vertex: place on the plane | `patch_position` and `patch_spacing` |
| 6 | Vertex: height | `ocean_displace(xz, spacing, keep)` with `keep = ocean_attenuation(200, 0, 1)`, then the curve of the earth. Ours, 10 lines, after `sea_vs`. **No gusts here:** the lab lowers the waves in a lull, the beach page does not, and the reader would have to know it |
| 7 | Pixel: slopes | `ocean_slope` with `ocean_attenuation(200, 0, 1) · ocean_gusts(...)`, as in `sea_fs`. Gusts change the light only |
| 8 | Pixel: mirror image of the sky | `ocean_reflection` gives two directions. The sky lookup is ours, in place of `lab_sky`: the sky picture **without** the sun disc, blurred by the roughness as `water.wgsl` does. Until `sky` exists: a photographed sky through our `loadSky` with `sun: "key"`, which takes the sun out and returns it |
| 9 | Pixel: the sun's glitter | `ocean_glitter`, sun direction and strength from the same sky |
| 10 | Pixel: colour of the water | Ours, in place of the lab's sand and shelf: `under_medium` and `under_haze(m, dir, 0, 400)` from `optics.wgsl`, along the refracted view, times `transmitted / 1.333²`. Absorption and scattering from `jerlov-water.json`, open-sea type I to III. Leave `under_water` out of that file here: it is the one function that reads the beach, and belongs to `underwater` |
| 11 | Pixel: light through thin crests | the line under "Thin crests between eye and sun glow" in `sea_fs`. Its numbers are set by eye for small waves; judge it at 15 m/s |
| 12 | Pixel: foam | `foam_surface` and `foam_shade`, inputs in the next table, in place of the lab's `foam_cover` |
| 13 | Pixel: shadows of ships | our shadow map from the port of lights. Not needed for the first picture |
| 14 | Pixel: mirror image of ships | ours, in the post chain; `screen_reflection` in swash's `common.wgsl` is the example. Not needed for the first picture |
| 15 | Haze to the horizon | our `sky`; until then `sky_hazed` in the same file as example |
| 16 | Motion for the temporal filter | ours: place now minus place in the frame before, with `ocean_displace` at both times. Not needed for the first picture |
| 17 | Exposure, glow, tone curve | our post chain, in place of `post.wgsl` and `composite.wgsl` |
| 18 | View from below | the branch `face < 0` in `water.wgsl`; see `underwater`. Not needed for the first picture |

**What the foam functions ask for.** On the beach `foam_input` reads simulated textures. At sea ours fills `FoamInput` directly:

| Input | At sea |
| --- | --- |
| `xz`, `posA`, `posB` | the place on the plane, all three |
| `jacA`, `jacB`, `weightB` | no stretching: the unit matrix twice, and 0 |
| `density` | `whitecap` from `ocean_slope` |
| `densitySlope`, `roller` | 0 |
| `depth` | 200 m |
| `dx`, `dy` | `dpdx(xz)`, `dpdy(xz)` |
| `sun`, `view`, `time` | from sky, camera and film |
| `FoamLight` | sun direction, sunlight with shadow, light of the open sky |

Then `colour = colour · (1 - white.w) + white.rgb`. The foam lies flat at sea: its relief (`foam_height`) is only centimetres, and the vertex part that uses it reads the beach.

- **Which tiles break?** Swash lets only its largest tile break. Here the largest is too coarse: 1.56 or 9.4 m for one texel. So let tiles break until one with texels of 0.25 m or less is included: two in the short layout, three in the long. Each has its own limit, and `ACTIVE_SHARE` is set again until the cover matches Monahan's law. Swash's own test for that is `lab/ocean/steps/statistics.mjs`.
- **Check at 15 m/s:** the foam of each tile gets its own random triangles, like its waves. So foam of the second tile does not sit on the crests of the first by itself. Look whether white patches lie in the troughs of the big waves. If they do, multiply the foam of the finer tiles by where the first tile is high.
- **Against WateryJS's foam:**

  | | swash | WateryJS `src/offshore/{spectrum,transform}.js` |
  | --- | --- | --- |
  | Where a crest breaks | high and squeezed together, set from the wind by a measured law | the same two signs, with limits set by hand |
  | Life | 3.85 s, measured in salt water | 2.5, 1.4 and 0.64 s for its three tiles |
  | Drift | none beyond the movement of the waves | about 0.09 m/s, a fixed number |
  | Age of the foam | no | yes |
  | Jump to a time | runs in; no function for it | `foamRunup`: 3.2 s in 0.1 s steps. Its test allows 30 % difference |

  **Swash wins** on life and cover. Real foam also drifts with the wind, at up to 3 % of its speed: at 15 m/s about 1.7 m in one life. We start without that. Moving the foam by small parts of a texel at every step would blur it by about as much as it moves. If the comparison shows foam sliding against the water, add the drift then.
- **Everything reads one sea.** Whatever touches the water uses `ocean_displace` on the graphics card, or the reader in `float` on the processor: boats, wakes, floating things, the waterline on the lens, spray, rain rings. Nobody builds the waves again in another way.
- **From where to where.** Rounding on the graphics card costs about 2 mm of height within 3 km of the scene's origin. Beyond that the smallest tile loses its fine ripples. Keep a shot within 3 km of the origin, or move the origin once for the shot.
- **Target:** `packages/film-stage/src/ocean.ts`. Foam pictures and water colour live there too; `shore` and `underwater` take them from there, not as second copies.
- **Replaces:** `water-fft.ts`, under rule 2, at 8 and 15 m/s. Keep our Jerlov colours.
- **One frame alone:** the waves are a function of time and repeat after 1,024 s. One evaluation of swash's three tiles takes 0.2 ms (measured), so four take about 0.3 ms (estimate). Two things are not a function of time:
  - **Foam** fades with a life of 3.85 s. After 4 s 35 % is left, so a short window would pop. Only after about 18 s is it down to 1 %. Working it out from scratch would need some 1,000 evaluations a frame, estimate 300 ms. **So save states:** run in 20 s before the shot, estimate 0.4 s once, and keep the foam of the breaking tiles every second, about 0.25 MB for each tile. A jump replays at most 60 steps of 1/60 s, estimate 18 ms.
  - **Gusts** move with a distance that swash adds up every step (`travel`). Work it out from the wind curve.
- **New weight:** no dependency.
- **Licence:** MIT notices of swash and SamG-Coder.
- **Compare,** old and new beside each other, and beside real footage:
  - 3, 8 and 15 m/s, low and high camera, noon and sunset
  - a calm sea, 2 m/s, under swell of 2.5 m and 14 s, long layout: low camera, and with a boat
  - camera 0.5 m above the water, at the origin and 3 km away, side by side
  - from 300 m and 1,000 m up, straight down and to the horizon. For straight down the lab has `map_fs`. Take the likeness one tile further from the drawn picture too
- **Tests:** `statistics.mjs` for height, slope and foam cover; `slopes.mjs`, which compares the slopes used for light with the drawn surface and finds wrong signs and offsets; and the height test in `float`, which also covers the drawn mesh.
- **Needs:** `gpu-core`. `sky` later; a photographed sky works until then.
- **Doubt:** nobody has drawn this sea yet; the numbers are calculated. The first picture decides. The narrow width of the swell, 0.16 and 12°, was chosen by me and has no source; compare it with footage of real swell. Joining the open sea to the beach is unsolved upstream as well: swash's plan for it is `docs/notes/ocean-scales.md`, and the code (`SeaField.ts`, `SeaFloor.ts`) is not used by its own page. Until then a shot is either sea or shore.

### 4. storm: lightning, storm fronts and far rain

- **Gain:** a strike placed by the director that lights the cloud from inside, a dark front that arrives, and grey rain under far clouds.
- **Source:** AllWeatherJS `e93a83d0`:
  - brightness over time: `strokeAt` in `src/weather/lightning.js`. It has the faint leader (0.116 s), a first and two repeated strokes, and separate curves for bolt, ground, and afterglow.
  - path: `src/weather/channel.js`; place and time: `src/weather/strikes.js`, `src/directed-strikes.js`
  - cloud glow: `lightDischarge` in `src/clouds/march.js`
  - front: `src/storm-front.js`; rain veil: `src/clouds/curtain.js` with `src/weather/column.js`
  - rainbow: the block "Primary bow" in `src/clouds/march.js`, about 15 lines. A bow opposite the sun at 42° and a faint second one at 50 to 53°, broken up by the rain, a function of view and sun only. Its strength must follow the sunlight and the rain in front
  - Solstice `src/lightning.rs` is a second opinion on brightness and stroke timing, with sources.
- **Which envelope:** `strokeAt`, not the `envelope()` in `strikes.js`. That one is a single flash "with no secondary pulses". Real lightning flickers because the stroke repeats. `strokeAt` knows only two fixed rhythms, so draw the number and times of the repeats from the seed, as our `evaluateStrikeEnvelope` does (2 to 4 within 0.28 to 0.62 s).
- **Target:** new `packages/film-stage/src/storm.ts`, and `clouds.ts`.
- **Replaces:** `createStormLightning`. Keep its thunder delay and its random rhythm.
- **One frame alone:** strike and front are functions of time, one pass each. The rain veil is only partly, as shipped. The veil near the ground (`groundShower`) reads a map stored together with the cloud shadows, and `shadows.js` keeps the old map until the clouds have moved about 0.7 m or 0.185 s have passed. Draw that map again for every frame, one pass, cost not measured. Veil and cloud glow end at the scene distance, like the clouds in `sky`; cloud-atlas's own rain block is not used. The two other parts, `showerLight` and `localShower`, step through the rain themselves and store nothing.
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
- **Source:** swash:
  - all of `src/render/underwater/`, and `src/render/Caustics.ts`
  - the water surface seen from below: the branch `face < 0` in `src/render/materials/water.wgsl`
  - the hooks and the order of the passes: `src/render/View.ts`, around `under_level` and `caustic_ripple`. Read as example
  - The shadow test is an idea from `W_RAYS` in abyssal-garden `source/src/shaders.js`. Bubbles worked out from seed and age: idea from ocean-live `src/plume.hex`.
- **Target:** new `packages/film-stage/src/underwater.ts`. The branch from below goes into the material of `ocean.ts`.

**What it reads, at sea and at the shore.** Swash fills everything from its beach, a square of 72 × 72 m around the origin. Out at sea most of that does not exist. Three rules decide the sea column:

1. **The waves are counted once.** They come in through the two hooks and nowhere else. The level texture holds the still water. If it held the waves too, they would be added twice.
2. **The light patterns need something to fall on.** Nothing is there at sea, so use a **virtual light plane**, level, 4 m below the still water. It only gives the pattern its focus. It is not the sea floor, and nobody sees it.
3. **An input that is the same everywhere** is a texture of 1 × 1 texel. It needs no centre.

| Input | Read by | At sea | At the shore |
| --- | --- | --- | --- |
| Level and depth, `surf` | `under_water` in `optics.wgsl` (all files use it), `Caustics.ts` | 1 × 1: level 0, depth 4 m, the light plane | `Water.surface` |
| Level hook, `under_level` | waterline, probe, bubbles at the surface | ours: `ocean_displace` with `ocean_attenuation(200, 0, 1)` and six steps back, at full strength. Do not use the depth from `surf`: 4 m would flatten the big waves | as in `View.ts`: level of the solver plus ripples, two steps |
| Mean slope, `slopeTex` | `Caustics.ts` | 1 × 1: zero | slope of the solver |
| Ripple hook, `caustic_ripple` | `Caustics.ts` | `ocean_slope_at`, also with `ocean_attenuation(200, 0, 1)`: all waves | as in `View.ts`: ripples only |
| Ground for the light: `sandTex` in `Caustics.ts`, `heights` in `lightMap` | the pattern and the light map | 1 × 1: -4 m, the light plane | sand height |
| Ground for everything else: `heights` in `march`, `under_gap` in `surface.wgsl`, `moveBubbles` | clouds of sand, mirrored bed, bubbles | another 1 × 1: the real depth, -200 m. If the film has a floor in sight, its height map | sand height |
| Current, `flowTex` | probe, specks, bubbles | 1 × 1: zero | `Water.flow` |
| Foam, air, dirt, `foamTex` | probe, light map, `march`, `under_murk`, `spawnBubbles` | 1 × 1: zero. Foam seen from below still works, since the water material passes its own `density` to `under_foam` | `Water.foam` |
| Light pattern: `texture`, `centre`, `shear`, `extent` | light map, shafts, specks, mirrored bed | `Caustics.ts`, 26 m around the camera, **without** the clamp to the beach in `encode()` | the same, with the clamp |
| `optics`: absorption, scattering | everywhere | `jerlov-water.json`, the same type as the sea above | the same table, coastal type |
| `bed`: light coming back from below | `under_medium` | ours: nearly black blue, 0.005, 0.02, 0.04 to start with | mean colour of the wet sand; swash sets 0.18, 0.125, 0.077 |
| `murk` | `march`, mirrored bed | 0 | 1 |
| Sun, sunlight, sky light | everywhere | our sky, the same values as for the surface | the same |
| Sky picture | the surface from below, through `sky_reflection` | the same lookup as in `sea`, step 8 | the same |
| `seaLevel` | gate, first frame | 0 | still level of the beach |
| Picture `color`, depth `depthScene`, depth `depthWater` | `march`, `compose`, specks, bubbles | post chain: the opaque scene and the water drawn as two passes with a depth each, far = 0. `sceneOffset` is 0 unless the picture is drawn wider | the same |
| Camera, `jitter`, sizes | everywhere | film camera, the offset of this pass, sizes before and after the temporal filter | the same |
| `time`, `dt`, `index` | everywhere | film time, 1/60 s, number of the film frame | the same |
| `shafts`, `causticGain`, `lineWidth`, `autoBubbles`, `motes` | their parts | the defaults: 1, 1, 12, on, on | the same |
| `addSpray`, `addBubbles` | lens, bubbles | called by the shot | also by the breaking waves |
| `focus`, `aperture` | specks | fixed in `Underwater.ts` at 2.2 m and 5 mm; take them from the film camera | the same |

Made inside, no input: the line texture, light map, shafts, film on the glass, noise, and the drops.

- **Water level in two places.** `vsMote` and `spawnBubbles` ask `under_water` for the level, not the hook. With a still level that is wrong under a crest: specks above the still water would vanish. Call `under_level` there.
- **The water must end where it is drawn.** `haze_at` in `medium.wgsl` ends the view upwards at `(depth + 0.3) / dir.y`: 0.3 m above the level at the camera. That fits a beach. Under a trough, big waves stand metres higher, and the water before them would look too clear. At sea take the distance of the drawn surface (`depthWater`), and use the limit only where none was drawn, with the highest crest of this sea in place of 0.3.
- **How strong is the pattern?** `lightMap` weakens it between 2 and 6 m of depth, to 68 % at the plane of 4 m. The plane is our choice. Compare 2, 4 and 6 m by eye.
- **A centre that moves.** Needed as soon as one input at sea is a real map, such as a floor in sight. Every lookup of the form `xz / DOMAIN + 0.5` then becomes `(xz - centre) / DOMAIN + 0.5`, with the centre following the camera in whole texels. The places: `under_water` in `optics.wgsl`; `domain()` in `medium.wgsl` and in `particles.wgsl`; `under_gap` and `under_murk` in `surface.wgsl`; the two lookups in the vertex shader of `Caustics.ts`. In `View.ts` the hook has one more, for the shore. The light pattern has its own centre already.
- **How the first picture is made:** draw the light pattern; draw scene and water; `begin`; `encodeMedium` before the temporal filter; `encodeOverlay` after it; then exposure and tone curve. This order is at the top of `Underwater.ts`. The branch from below calls functions of `surface.wgsl`, `optics.wgsl`, `ocean.wgsl` and `foam.wgsl`, which all come along. In place of `shadow_sun` and `sky_reflection` put our own shadow and sky lookups.
- **Replaces:** `createUnderwaterRig`, `createUnderwaterGodRays` and `bakeBeamletCausticMap`. Keep Jerlov colours. `RainGlassEffect` stays for rain on glass: that is a different picture from water running off after a dive.
- **One frame alone:** five things to change.
  - **When does the camera cross?** `Underwater.ts` learns the water level from the graphics card some frames late. Work it out on the processor: the reader of `float` at sea, the saved state at the shore. The author asks for a match of about 1 mm with the drawn water. The reader misses it by 1 to 3 mm, so use it only to decide on which side the camera is, and let the graphics card draw the line itself, with the hook.
  - **Six steps back in the hook.** The waves push water sideways, and the hook has to undo that. Swash takes two steps, enough for its small waves. For the big ones, typical and worst error:

    | Steps | 8 m/s | 15 m/s | 20 m/s |
    | --- | --- | --- | --- |
    | 2 | 0.6, 5 mm | 1.6, 21 mm | 5.9, 126 mm |
    | 3 | 0.1, 1 mm | 0.4, 4 mm | 1.6, 41 mm |
    | 4 | below 0.1 mm | 0.1, 1 mm | 0.5, 7 mm |
    | **6** | below 0.1 mm | below 0.1 mm | 0.1, 1 mm |

  - **Film and drops** step forward, and the drops use `Math.random`. Seed them. The film lives 3 s, drops up to about 6 s with their waiting time. Replay from the moment the camera came up, at least 6 s: up to 360 cheap steps on the processor, not timed.
  - **Bubbles and specks** step forward as well. For bubbles use the formula from seed and age. For specks at sea: start place from the seed, sinking times time, and a small sway as a function of time, wrapped into the box around the eye. At the shore the current carries them, so they join the saved state.
  - **Shaft noise** counts frames. Take the number of the film frame.
  - Light patterns and shafts are one pass each. The patterns cost 0.6 ms (measured); the shafts were not measured alone.
- **New weight:** none.
- **Sound:** recordings from anywater's list, CC0, fetched from Freesound.
- **Licence:** MIT notice of swash. For the shadow test only credit, since we write it ourselves.
- **Compare:** at sea at 8 m/s and under swell: the camera half in the water, a dive in and out, a look straight up at the round window of sky, and a swimmer passing in front of the sun. Old beside new. The drawn line must lie on the drawn water.
- **Needs:** `sea`, shadows, the post chain with the two depths. The shore column comes with `shore`.

### 7. float: boats and floating things

- **Gain:** a boat heaves, pitches and rolls with the waves you see, leaves a wake, and a camera on it moves like a real one.
- **Source:** WateryJS `cd086ac6`. It has two boat models, and each does one job:

  | | Small boat: rowing boat, skiff | Ship |
  | --- | --- | --- |
  | Movement | `src/skiff/{craft,hull,voyage,waves}.js` | `src/offshore/{vessel,hull,contact-field,spray,random}.js` |
  | Wake | `src/skiff/wake.js` | `src/offshore/bow-wave.js`, and the foam map of `contact-field.js` |
  | How the wake is drawn, read as example | `skiffShape` and `waterSource` in `src/skiff/surface.js` | `seaFieldHeight` and `seaFieldShade` in `src/offshore/ocean-shader.js` |
  | Where it moves | through the world, steered by a function `helm(time, craft)` | it stands still and the water streams past |
  | What it asks of the water | `heightAt(x, z, time)` | an object `sea` with `sample`, `displace`, `attenuation` and `flow` |
  | Example to read | `demo/skiff/sim.js` | `demo/offshore/{sim,form}.js` |

  Method for the reader: `src/offshore/{probes,spectrum}.js` and `src/lagoon/fft.js`. From `spectrum.js` only `oceanConjugate` and `oceanPressure`; from `waves.js` only `mulberry`, `smoothstep` and `valueNoise`. Small bodies: swash `src/physics/{waterForces,hull,math}.ts`. Camera: idea from anywater's virtual hull. Leaves and twigs that drift: idea from WateryJS `demo/mangrove/flotsam.js`, which traces a path once and then asks where the leaf is at time t.
- **The reader** is ours. WateryJS's `probes.js` cannot be used as it is. It rebuilds its own waves, plain and without the random triangles. Two ways were weighed:
  1. switch the triangles off for the first tile, so a plain reader is right
  2. **chosen:** teach the reader the same triangles, turns and weights as `ocean_blend`

  The second way wins for two reasons. Without triangles the sea repeats plainly from the air. And the second tile has them too: its waves of 1 to 6 m are 0.2 m high, which small boats and the waterline must feel. The code is short: one whole-number hash (`ocean_hash`), three weights, one turn for each tile. Wind waves, swell and the swell's factor follow the same formulas as on the graphics card.
- **How far off is each reader?** Compared with the sea as the graphics card would draw it, with its rounding, at random points within 3 km, at three times. The first row was worked out for both layouts, the others for the short one:

  | Reader | Typical error at 3, 8, 15, 20 m/s | Worst |
  | --- | --- | --- |
  | **Chosen:** same maths, first three tiles, full 256 grid | short 1, 1, 2, 2 mm; long 2, 2, 3, 3 mm | short 8 mm, long 11 mm |
  | First two tiles only | 7, 7, 7, 8 mm | 26 mm |
  | First tile only | 39, 47, 47, 45 mm | 156 mm |
  | First two tiles on a grid cut to 64, WateryJS's standard | 30, 69, 76, 76 mm | 279 mm |
  | Plain first tile without triangles, WateryJS's way | 58, 325, 722, 2,145 mm | 7.9 m |

  Under swell it is as good: 2 mm typically, 7 mm at worst in the four cases of `sea`. So use the full grid and read between the texels in a straight line, as the graphics card does.
- **The test that guards it** has two parts, at 3, 8, 15 and 20 m/s and under swell of 2.5 m and 14 s, at three times:
  - **The surface itself.** Take 2,000 random points on the undisturbed plane within 3 km. Let the graphics card move them with `ocean_displace`, and write down where they land and how high. Ask the reader for the height at the place where each landed. No point may differ by more than 1 cm on the short layout and 1.5 cm on the long one. This way nothing has to be undone on the card, so no number of steps can spoil the test.
  - **The drawn mesh.** Draw the sea from above into a height picture, with the real patches, where the vertices are 0.1 m apart. Compare with the reader along a hull's waterline: typically about 4 mm, at worst 2 cm. A test of points alone does not see what the triangles cut off.

  It runs whenever the sea, the mesh or the reader changes.
- **What the reader must offer.** The small boat needs only the height. The ship needs more:

  | Asked for | Meaning | Source |
  | --- | --- | --- |
  | `sample(x, z, time)` | height, and the speed of the water: `vx`, `vy`, `vz` | ours, in the way of `probes.js`: one grid for each time step, and `Newton` steps that keep the best try. The speeds need one more transform |
  | `vx`, `vz` | speed of the water past the hull, **with** the stream of the ship's own way in it | ours: add `flow` |
  | `flow` | that stream, `[-speed · cos h, speed · sin h]` | ours, from the shot |
  | `attenuation(depth)` | how much weaker each wave is at the depth of the keel | `oceanPressure` |
  | `displace` | only checked for being there, never called | ours: the reader's own function |

- **A ship in our world.** `vessel.js` keeps the ship at one place and lets the sea stream past it. Our sea stands still, and the ship must travel. An adapter of ours joins them: when the ship asks for a place at time t, ask the reader at that place minus `flow · t`, plus the start. In the world the ship is then at start minus `flow · t`. This works for a straight course at one speed. For a ship that turns, use the small-boat model with a long hull, or keep the turn out of the shot.
- **Between two steps:** the small boat takes four small steps in each 1/60 s. Read a straight line between the grids of the two steps around it.
- **From an empty file to the first picture:**

  | Step | Part | Source |
  | --- | --- | --- |
  | 1 | Reader and its test | ours, above |
  | 2 | Shape of the hull | small boat: `createHullForm`, from length, beam and draught. Ship: a form as in `demo/offshore/form.js`, one for each model, measured by us. `hullPlan` helps |
  | 3 | Mass, and how it is loaded | arguments of `createCraft` and `createHullDynamics`; real numbers for each model, ours |
  | 4 | Course | `helm(time, craft)` for the boat; speed and heading for the ship. From the shot |
  | 5 | Bake: place and turn for each 1/60 s, wake foam, rings | `createVoyage` or `createShipSimulation`. Saving it is ours, in the way of `film-physics` |
  | 6 | Boat model | ours, put at the baked place |
  | 7 | Wake and bow wave in the water | ours: two functions in the sea material, height added after `ocean_displace` and foam added to `density`. They read the baked textures: rings (`rings`) and foam (`packed`, 320 × 320, 0.42 m for a cell) of the small boat, or the map of the ship's contact field (`pack()` and `rect()`), moved to the world place of the boat |
  | 8 | No water inside the boat | ours: the water is not drawn where the hull's plan covers it |
  | 9 | Spray at the bow | `createWaterSpray`, started by the events of the bow wave. `vessel.js` counts its drops with `spray.js`; only our drawing is used |

- **Target:** new `packages/film-physics/src/float.ts`; wake in `ocean.ts`; a boat move in `camera.ts`.
- **Replaces:** `bakeBuoyancy` and `sampleHeight`. The wakes of `createRiverWater` stay for calm rivers and get one change: they follow the boat's real path. Its place some seconds ago comes from the baked track, so this is still a function of time.
- **One frame alone:** boats are baked for each shot, as `film-physics` does already. The wake has two parts. Its rings follow from the track. Its foam steps forward on a grid of 320 × 320: bake it with the boat, 410 KB for each saved picture. Every sixth step is enough to try first: 4 MB for a second of film. No replay while drawing.
- **New weight:** none. The boat runs on the processor, only in the bake. The transforms for one step of the reader took 20 ms in a simple test of mine. A small boat needs them once: estimate 12 s of baking for 10 s of film at 60 steps a second. A ship needs them three times, for surface, keel depth and speeds: estimate 36 s. The long layout costs the same.
- **Licence:** MIT notices of WateryJS and swash.
- **Compare:** a rowing boat and a ship in the same sea, at 8 m/s and under the calm swell of `sea`. The hull must meet the drawn water along its whole length. Bring WateryJS's tests along: `buoyancy-presets` and `bow-wave`, which I ran and which pass, and `vessel`, `ship-contact`, `roll`, `motion` and `r02`, which I did not run. `ocean-probes` must be rewritten for our waves.
- **Needs:** `sea` and `blood-core`.

### 8. river: water that knows its stones

- **Gain:** water rises in front of a stone, drops beside it and stays low behind it. Foam gathers there, and small whirls break loose and drift away. Today our river has the right surface but passes stones as if they were painted on.
- **Source:** WateryJS `cd086ac6`, found by following every import:
  - numbers only: `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js`
  - `src/shore-field.js`: the map of the distance to bank and stones. Four of the files above need it, and so do three of the tests
  - drawing: `src/wake-field.js` puts the whirls into the map of the current; `src/foam-drift.js` draws the foam trails into a texture. The first takes its vertex shader from `src/pass.js`, the second its noise and bubble pictures from `src/textures.js`
  - left out: `src/contact.js`, for bodies moving through the stream. The two drawing files ask it for slots; ours stay empty. Both import `contactLimit`, `contactUniforms` or `contactGLSL` from it: take those lines out. It would need earlier frames
- **Target:** new `packages/film-stage/src/river-flow.ts`, which fills the bed texture that `createRiverWater` in `nature.ts` already reads. That material needs three new inputs: water level, foam, and the current with its whirls.
- **From an empty file to the first picture.** `demo/creek.js` shows the same order.

  | Step | Part | Source |
  | --- | --- | --- |
  | 1 | The place: a function for the height of the ground, the stones with place and size, the level of the water, how much water flows | ours, from the scene of the film |
  | 2 | Current along the river | `bakeReach`, with `stoneSection` for the stones in the way |
  | 3 | Current round each stone | `stoneCurrent`, written into one map by `currentMap`; `sampleCurrent` reads it back |
  | 4 | Rise before a stone and drop behind it | `stoneHead`, `easeLevel` |
  | 5 | Distance to bank and stones | `shoreField`, `shoreStages` |
  | 6 | Timetable of the whirls | `wakeSchedule`, with `bankDistance` |
  | 7 | Paths of the foam | `foamPaths`, `stoneFoam` |
  | 8 | Pass 1: current with whirls | `createWakeField`. Its input for bodies in the stream (`touch`) stays `null`. Its GLSL has to be written in WGSL, ours |
  | 9 | Pass 2: foam trails | `createFoamDrift`, with `waNoise` and `waBubbles` from `textures.js`. `touch` is `null` here too, WGSL ours |
  | 10 | Ground texture for the material | ours: height, stones and still water, in the form `createRiverWater` reads (`bed`: texture, corner, size) |
  | 11 | Mesh of the water | ours, as today: the caller gives `geometry`. Vertices about 5 cm apart at a stone, so that the rise can be seen; a guess, to be tried |
  | 12 | Vertex: height of the water from step 4 | ours, a new input of the material |
  | 13 | Pixel: ripples, mirror image, view to the bed | `createRiverWater` as it is, with its own ripple, mirror and view passes |
  | 14 | Pixel: ripples carried by pass 1, foam from pass 2 | ours, two new inputs. The foam is lit as a rough white surface by the scene's lights |
- **Together, not instead:** our material is better than WateryJS's pictures, and theirs is better than the current our callers write by hand. MengTo's creek (see below) is weaker than both.
- **Replaces:** nothing.
- **One frame alone:** yes. The current, the bank map and the foam paths are worked out once for a scene. Whirls follow a timetable that repeats after 20, 40 or 60 s, and foam trails follow a clock of 1,800 s.
- **Cost:** **two extra passes a frame**, not none as this survey said before. One small pass writes the current with up to 24 whirls, at the size of the current map. One pass draws the foam: up to 1,024 trails into a texture 1,024 wide, or more trails into one 2,048 wide, with its smaller versions. Neither was measured. The material itself then adds only texture reads.
- **New weight:** none.
- **Licence:** MIT notice of WateryJS.
- **Compare:** a creek with five stones, low camera, old beside new and beside real footage. Bring the tests along: `reach`, `current`, `stone-head`, `shedding`, `drainage` and `foam`; all pass with our three r187. Leave `rapids-grip` and two cases of `stone-head`: they test `createRapids`, which we do not take. `current` calls `bandTimes` in `pass.js`: bring that small function.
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
| Outdoors, through clouds | AllWeatherJS `sunWindow`, `src/clouds/sunbeams.js` | Asks the cloud shadow map 20 times along the view, so beams also exist when the sun itself is outside the picture |
| Under water | swash, `march` in `src/render/underwater/medium.wgsl` | Uses the same light patterns as the sea bed. 14 steps, half size, already WGSL |
| In a room or near fog | **ours**, `VolumetricFogPass` in `post-optics.ts` | Objects, blinds and spotlights cut the light |

- **Outdoors:** it must read the same cloud shadow map as the ground, the one from Solstice's pass. AllWeatherJS's own map is not taken. Limits: the map is flat, so the beams are right only below the clouds, and mountains or buildings do not cut them unless the scene's shadow map is asked too.
  - **It stops 63° from the sun** (`mu <= .46`). Beams are weak there, but a hard end could show in a wide shot. Keep the limit and fade towards it.
  - **20 steps only where the view passes clouds**, otherwise 8. Use 20 always: the number must not change inside a shot.
  - **Its sizes fit its own small sky:** clouds from 307 m, beams up to 2,550 m long, a map 2,688 m wide. The clouds of cloud-atlas are higher and wider. Set reach, map and air density again from the real cloud height.
- **Not cloud-atlas's screen rays** (`GODRAYS_FRAGMENT_SHADER`): they work only while the sun is near the picture, and fade when it leaves. That is wrong for a camera that turns.
- **Under water:** swash's shafts ignore objects. Add one question to the sun's shadow map at each step. That is the good idea in `W_RAYS`. Mind the sum: swash adds the pattern **minus one**, because the even light is counted elsewhere. In shadow the step must therefore add `shadow * pattern - 1`, which takes the even light away. `shadow * (pattern - 1)` would leave the water behind an object as bright as before. The rest of `W_RAYS` is not needed: it takes 34 steps and reads a pattern made for its own scene. Swash looks 14 m far; try more for clear water.
- **Never copy `caus()` or `W_WATER` from dive.** That light pattern is well known from the web and its licence is not clear.

## Doubtful, not proposed

- **Tornado** (AllWeatherJS `src/tornado.js`, `src/weather/vortex.js`): a function of time and good in the author's film. Take it when a film needs one, after `sky`.
- **Wave curling over a camera** (WateryJS `src/surf-zone.js`): good movement, looks like plastic. Would need swash's materials.
- **Waterfall** (WateryJS `src/plunge.js`, `droplets.js`): looks like a game. Its drops are a function of time, a good base if we ever build one; they also need `sheet-grid.js`, `plunge-kernels.js` and `offshore/dialect.js`. This gap stays open; none of the sources fills it.
- **Ice and glaciers** (WateryJS `src/ice/`): cracks under feet and glacier fronts convince, and most of it is a function of time: falling ice (`calving.js`), puffs of spray and ice dust (`plume.js`), icicles, drifting floes. No film asks for it.
- **Current through reeds and roots** (WateryJS `src/thicket.js`): belongs to `river` if a mangrove or reed shot asks for it.
- **Where puddles form on uneven ground** (WateryJS `src/drainage.js`): a small, tested way to find the hollows of a road. Useful for `createWetGround` when a film needs a wet street that is not flat.
- **Wet film and beads on leaves and moving things** (AllWeatherJS `src/rain-skin.js`, `src/runoff.js`): only for extreme close-ups.
- **Wet line on hulls** (Solstice `src/ocean/waterline.rs`): swash's `rock_wet_band` does this for stones and should do it for hulls too.
- **Seagrass that bends with the current** (swash `src/world/life/{seagrass,field,light}.wgsl`): one damped spring for each cell of the beach, so a meadow moves together. It looks right and steps forward with the beach, so it would join the saved state. Take it when a dive needs plants.
- **Light patterns at several depths** (anywater `film/encounter/photons.js`): six layers, so that an animal high above the bed is lit rightly. Swash's single pattern is enough until an animal film shows a fault.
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

Four parts that survey left to this one. MengTo/Skills is read at `e822e1e038c94172ed35ecf986c81249795bb7a8`, 2026-12-21, MIT, no numbered version; its one release, `bw`, is 71 commits older. NVlabs/nanolize is read at `1eabee609a29f047d9212e2050ff4a72708984c3`, 2026-12-24, Apache-2.0. Their own files in `reference-repos/` belong to refs-tools. Read as source and pictures; none of the demos was run.

| Part | Verdict | Why |
| --- | --- | --- |
| MengTo `agent-skills/3d/3d-ultra-realistic-water/` | no code; two ideas | `creek-optics.mjs` works out the current round one round stone. WateryJS does whole creeks with real stone shapes. The light formulas are in our material already. `ocean.mjs` has eight waves, adds up time step by step and looks stylised |
| MengTo `agent-skills/3d/3d-harbour-water/` | two ideas | Three sine waves and a mirror image; ours is better at both, and the picture looks blocky |
| MengTo `agent-skills/game-combat/water-crystal-skill-vfx/` | skip | A magic effect at night, stepped frame by frame. The author gives it 5.5 of 10 against a goal of 8 |
| nanolize `nano-code2video/harness/kit/cards/sky.md` | check numbers | Written for Blender. No code for us |

**The ideas worth keeping:**

- **Creek checklist** (`references/creek.md`): never show something above the water in the view to the bed, and foam must stay on the water and not on the camera. For the `river` comparison.
- **Asking for the height of a wave** must undo its sideways movement. The author measured an error of 0.15 m on average and up to 1.17 m without it. Our `sampleHeight` skips it. The reader in `float` does it.
- **A wake that bends** along the boat's path, 28 points long, 6 s of life. Goes into `createRiverWater`, worked out from the track; see `float`.
- **Lamps on water** make streaks as wide as the lamp seems from there. Ours has the sun and mirrored lamps only. For harbour shots at night, same place.
- **A torn, clear crown of water** for `createWaterSplashes`, whose column is solid today. The picture is the idea; no code to take.

**Check numbers for a sky, from `sky.md`:** blue sky gives about 7 % of the sun's light at sea level and under 1 % at 17 km up. From 17 km the horizon lies 4.2° down and about 470 km away. I worked that last pair out again and it is right. A storm sky is about three times brighter overhead than at the horizon. No stars when the picture is exposed for something in sunlight. These come from the author's own Blender pictures, not from photographs, so they warn but do not prove.

**Left out of `sky.md`:** everything about space and the edge of the Earth (`space_light`, `earth`, `stars` and `moon` seen from orbit, the thin blue line of the air), and the eclipse (`eclipse`, `umbra`). cloud-atlas's air ends 100 km up and I did not check it from outside. No film asks for such a view. If one does, the card's numbers are a start: from 400 km up the edge of the Earth lies 20° below level, and the shell of air is 60 km thick. Also left out: its painted shells for clouds from above (`cloud_deck`), its `ocean`, `dusk`, `night` and `storm`, because our sources do each of these better.

## Order in the port

| Order | Category | Waits for |
| --- | --- | --- |
| 1 | `wind` | `gpu-core`. Must be ready before grass, trees and rain are ported |
| 2 | `sea`, with the reader and its test from `float` | `gpu-core`; `wind` for the gusts. A photographed sky until 4 |
| 3 | `sky`, air: steps 1 to 3, 14 to 16 without clouds | `gpu-core`, lights and shadows, the agreed scale of brightness |
| 4 | `sky`, clouds: steps 4 to 13, then sunbeams | 3; `wind` for the drift; the film renderer, which must give colour and depth for each of its pictures |
| 5 | `underwater`, sea column | 2 with the reader, shadows, the post chain with two depths |
| 6 | `shore`, then the shore column of `underwater` | 2, shadows, the store for states agreed with `film-physics`; light patterns from 5, or the stand-in |
| 7 | `storm` | 4. Bolt and timing can come before it |
| 8 | `float`: boats, wakes | 2, `blood-core`, `film-physics` |
| 9 | `river` | `createRiverWater` ported |
| 10 | `cloud-light-cache` | volumes ported and found slow; otherwise never |

2 and 3 can run side by side, and so can 4, 5 and 6, and 7, 8 and 9. Build sea and sky straight from the new source. The old ones stay the target to match until rule 2 is met, and only then go.

## How sure this is

- Run on our RTX 3060: swash, cloud-atlas, AllWeatherJS, WateryJS, cloud-lab, anywater's two pages, `dive` and Solstice. "Measured" speeds come from the pages' own counters. "Estimate" is worked out from those. All other speeds are the authors' claims.
- Tests run with our three r187: 30 of AllWeatherJS, 53 of WateryJS (17 for boats, 28 for streams, 8 for its open sea). All pass.
- Not run: anywater's beach, ocean-live, cloud-atlas's export, the four handed-over parts.
- Read in full and followed through their imports: every part named under "Source". The coverage file says which folders were judged from their names only; after this round those are tests, build files, pages, pictures and sound, and parts of other subjects.
- Partly proven: that swash repeats exactly. See category 2 for what the test covers and what it does not.
- Wave heights of our sea, swash and WateryJS were worked out from their formulas on the processor. For ours, one band was also added up wave by wave.
- **Calculated, never drawn:** the four-tile sea, its slopes, its repetition, the swell, the mesh and the errors of the readers. The scripts are in `E:\mc-webgpu\scratch\refs\refs-water-sky\meas`. `settings.json` there is the settings table of `sea`, and `check.ts` compares the two. `lib.ts` takes its settings from that file, its wave energies from swash's own `spectrum.ts`, and nothing from anywhere else. `table.ts`, `swell.ts`, `both.ts`, `mesh.ts`, `reach.ts` and `steps.ts` print the numbers. The four weaker readers in `float` come from the older `reader.ts`; `time.ts` timed the transforms. The rounding of the graphics card was imitated. The test in `float` must confirm it on the card.
- **Clouds that end at objects** are worked out from the shader text, not drawn. The four pictures under "Must pass" decide.
- **The build lists** in `sky`, `shore`, `sea`, `underwater`, `float` and `river` were checked by a script (`walk.py` in the folder below): every function, setting and texture they name exists in the source or in our code, and the shader files taken for the sea and the underwater view call nothing outside themselves, except the level hook. What is marked "ours" does not exist yet. A build is the real proof.
- Pictures are in `E:\mc-webgpu\scratch\refs\refs-water-sky`, folders `shots` and `sheets`.
- Our own sky and clouds were drawn on the same card with their standard settings and plain AgX: `sheets\ours-run.jpg`. The clouds are black blobs with white rims, and the sunset burns out to yellow. A tuned film can look better than this.
- **Weak: how our sea looks beside swash's.** My first side-by-side picture (`run-sea.jpg`) is spoiled and must not be used. The one of our sea alone (`ours-run.jpg`) was drawn at 11 m/s, with waves that fault 1 makes far too high. A new pair with the same wind, sun, lens and camera height is prepared (`cap4.mjs` with `h.json`, and `ours/sea.ts`), but the graphics card did not come free in time. The verdict on the sea rests on the wave heights and on reading the code. Rule 2 asks for the real picture anyway.
- Our lightning was not drawn: my test page called it wrongly. It is judged from its code only.
