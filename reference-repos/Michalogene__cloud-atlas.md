# Michalogene/cloud-atlas

**Verdict: take parts, and install later (optional).** The best sky and clouds in this survey, and the only one that turns a sky into a light for the scene.

## What it is

A sky maker in the browser: physical air, sky-wide clouds seen from below, inside and above, and simulated single clouds. It writes the sky as an HDR picture.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts` | `packages/film-stage/src/atmosphere.ts` | Real air with light bounced many times, sunset colours that are not painted, and haze that colours far hills correctly (`integrateAir`). Ours, `createPhysicalSkyDome`, has one bounce, mixes grey by hand for overcast days, and gives no haze |
| `src/shaders/cloudFieldGLSL.ts`, `src/shaders/skyscapeCloudShader.ts`, `src/weather/CloudTextures.ts` | `packages/film-stage/src/clouds.ts` | One cloud field with real heights in kilometres, so shape, light and shadow agree, from the ground, inside and above. Ours works only from the ground and its colours do not come from the sky |
| `src/shaders/skyCompositeShader.ts`, and the order of passes in `src/scene/CloudEngine.ts` | same files | Puts sun, sky and clouds together |
| `src/export/SkyExporter.ts`, `captureEquirectangularHDR` in the engine | `packages/film-stage/src/sky-light.ts` | Sky to HDR picture. The same picture can light the film through three.js, so clouds and light on faces agree. We light from pictures and small scenes, but nothing saves a drawn sky |
| `public/volumes` (14 simulated clouds, CC0) | real-asset shelf, only when a film needs one | Single clouds for `vdb.ts` |

## What we leave out

- Its light shafts, `GODRAYS_FRAGMENT_SHADER` in `cloudShader.ts`: they work in the finished picture and fade when the sun leaves it. AllWeatherJS's sunbeams win; see "Light shafts" in the survey.
- React, the interface, sounds, MCP server and colab. Films need none of it.
- The clock: it uses real time for wind. Ours is driven by film time.
- `public/sky-fluid`: extra textures, 3.3 MB, for torn cloud edges and the wind of cirrus. The hosted page loads them by itself, so the pictures we judged most likely show them. Try without them first, then compare. The readme calls the simulated volumes CC0 but does not name these textures.
- Single simulated clouds as hero shots: in the author's sheet several, such as the supercell, look soft.
- The tool as a program: see `../install-later/cloud-atlas.md`.

## Files that hold the behaviour

| Subject | Files |
| --- | --- |
| Air | `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts` |
| Clouds | `src/shaders/{cloudFieldGLSL,skyscapeCloudShader}.ts`, `src/weather/CloudTextures.ts` with all the noise. From `src/shaders/cloudShader.ts` only `FULLSCREEN_VERTEX_SHADER`, and `CUBE_TO_EQUIRECT_FRAGMENT_SHADER` for the HDR file |
| Settings and weather | `src/weather/{VolumetricCloudSystem,WeatherSystem}.ts`, `deriveSeedParams` in `src/sky/SkyRecipe.ts`. `src/types.ts` holds only names for the page |
| Order of passes, HDR capture | `src/scene/CloudEngine.ts` (91 KB; read it, do not copy it), `src/shaders/skyCompositeShader.ts`, `src/export/SkyExporter.ts` |
| Left out | `src/weather/SkyFluidLoader.ts`: optional extra textures. `VolumetricCloudSystem.ts` imports it; with `procedural` textures it is never called, so cut the import. `SKYSCAPE_RESOLVE_FRAGMENT_SHADER`: mixes neighbours across object edges. The rain block of the cloud shader: `storm` does that |
| Replaced by ours | `LightningController`, the clock and the automatic quality inside `CloudEngine.ts` |

## Weight

- Clone about 30 MB with `--depth 1`, about 83 MB with full history. Source text to rewrite about 120 KB. Textures are made at start. Optional volumes 0.3 to 1.7 MB each, 11 MB for all.
- On screen on our RTX 3060 at 1280 × 720: 4.7 ms looking up from 320 m and 4.0 ms above the clouds, as the page's own readout says. It spreads its work over several frames. It also draws the clouds at 62 to 88 % of the width. A film frame needs all passes at once and at full size: 16 passes, estimate 85 to 200 ms, and 190 to 440 ms at 1080p.
- No new dependency for us.

## Fit

- **Licence:** code MIT. Exported skies and the simulated clouds CC0.
- **WebGPU:** no, WebGL2 and three 0.174. All shaders must be rewritten in WGSL. For the air model, swash (`src/render/sky/luts.wgsl`) and Solstice (see the survey file) show the same method already in WGSL.
- **Picture depends only on time:** not as shipped. `renderConvergedFrames` clears the picture history, but its random offsets continue from the last frame (`skyFrameCounter`), the wind is added up in `VolumetricCloudSystem.ts`, and the automatic quality follows the speed of the computer. Its blending also keeps about 40 % of the first noisy pass after 16. For films: a fixed number of passes with offsets from 0 and equal weight, as `captureEquirectangularHDR` does, wind from the shot's curve, automatic quality off.
- **Seeds:** yes; only the "random sky" button is unseeded.
- **Windows:** runs. **Alive:** 33 commits, 18 stars, last change 2026-12-23.
- **Limit:** the clouds never look at a scene. Our march ends at the depth of the film in every pass; see "Clouds and objects" in the survey. Everything is in kilometres.
- **Limit:** brightness is not in physical units. The port must set it once against our exposure. The HDR export draws a sea in the lower half and includes the exposure; both must go before it lights a scene.

## Evidence

- Read commit `e0efbc89`: the files above, exporter, command line and MCP server.
- Ran the hosted page on the RTX 3060: `ca-fair.png` and `ca-above.png` in `E:\mc-webgpu\scratch\refs\refs-water-sky\shots`. The view above the clouds is excellent. Small torn pieces look a little like cotton. The page loads `public/sky-fluid` by itself, so this is probably not the look of the noise alone.
- Author's sheet: `sheets\cloudatlas.jpg`. The storm sky is good. Our own domes, drawn the same day in `sheets\ours-run.jpg`, are far behind: near-black clouds with a white rim, and a sunset that burns out to flat yellow.
- Not run: the command line export. Which quality the page chose was not noted. The counters and offsets were found by reading the engine, not by comparing pictures.

## Following upstream

- Repository: https://github.com/Michalogene/cloud-atlas, branch `main`
- Judged: `e0efbc899cf996c4cdf45708d9039d5cec9cf498`, 2026-12-23. No release; `package.json` says 2.0.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts` | `packages/film-stage/src/atmosphere.ts` | to be adapted, proposed |
| `src/shaders/cloudFieldGLSL.ts`, `skyscapeCloudShader.ts`, `skyCompositeShader.ts`, `cloudShader.ts` (two helper texts), `src/weather/{CloudTextures,VolumetricCloudSystem,WeatherSystem}.ts`, `src/sky/SkyRecipe.ts` | `packages/film-stage/src/clouds.ts` | to be adapted, proposed |
| `src/export/SkyExporter.ts`, `src/scene/CloudEngine.ts` (capture and order of passes) | `packages/film-stage/src/sky-light.ts` | to be adapted, proposed |

**Keep when updating:** film time instead of real time, a fixed number of equal passes without history, the end of the march at the scene distance with its last piece counted, no thinning near the lens, no rain block, the sun as its own light and out of the capture, our exposure, and the shadow map on the ground, which is not theirs.

**Update:** `git diff e0efbc899cf996c4cdf45708d9039d5cec9cf498..HEAD -- src/shaders src/weather src/scene src/sky src/export src/types.ts`. Then draw the sky test shots at noon, sunset, overcast and from above, in order and shuffled.
