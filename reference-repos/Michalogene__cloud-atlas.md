# Michalogene/cloud-atlas

**Verdict: take parts, and install later (optional).** The best sky and clouds in this survey, and the only one that turns a sky into a light for the scene.

## What it is

A sky maker in the browser: physical air, sky-wide clouds seen from below, inside and above, and simulated single clouds. It writes the sky as an HDR picture.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts` | `packages/film-stage/src/atmosphere.ts` | Real air with light bounced many times, sunset colours that are not painted, and haze that colours far hills correctly (`integrateAir`). Ours, `createPhysicalSkyDome`, has one bounce, mixes grey by hand for overcast days, and gives no haze |
| `src/shaders/cloudFieldGLSL.ts`, `src/shaders/skyscapeCloudShader.ts`, `src/weather/CloudTextures.ts` | `packages/film-stage/src/clouds.ts` | One cloud field with real heights in kilometres, so shape, light and shadow agree, from the ground, inside and above. Ours works only from the ground and its colours do not come from the sky |
| `src/shaders/skyCompositeShader.ts` | same files | Puts sun, sky and clouds together |
| `src/export/SkyExporter.ts`, `captureEquirectangularHDR` in the engine | `packages/film-stage/src/sky-light.ts` | Sky to HDR picture. The same picture can light the film through three.js, so clouds and light on faces agree. We have no such export |
| `public/volumes` (14 simulated clouds, CC0) | real-asset shelf, only when a film needs one | Single clouds for `vdb.ts` |

## What we leave out

- React, the interface, sounds, MCP server and colab. Films need none of it.
- The clock: it uses real time for wind. Ours is driven by film time.
- `public/sky-fluid`: extra motion maps, 3.3 MB. Try without them first.
- Single simulated clouds as hero shots: in the author's sheet several, such as the supercell, look soft.
- The tool as a program: see `../install-later/cloud-atlas.md`.

## Weight

- Clone 30 MB. Shader text of the parts about 58 KB. Textures are made at start. Optional volumes 0.3 to 1.7 MB each, 11 MB for all.
- On screen on our RTX 3060 at 1280 × 720: 4.7 ms from the ground and 4.0 ms above the clouds, as the page's own readout says. It spreads its work over several frames; a film frame needs them all at once, so expect more.
- No new dependency for us.

## Fit

- **Licence:** code MIT. Exported skies and the simulated clouds CC0.
- **WebGPU:** no, WebGL2 and three 0.174. All shaders must be rewritten in WGSL. For the air model, swash (`src/render/sky/luts.wgsl`) and Solstice (see the survey file) show the same method already in WGSL.
- **Picture depends only on time:** not as shipped, because it blends with earlier frames. `renderConvergedFrames` clears the history and draws one full frame, which is what we need.
- **Seeds:** yes; only the "random sky" button is unseeded.
- **Windows:** runs. **Alive:** 33 commits, 18 stars, last change 2026-12-23.
- **Limit:** brightness is not in physical units. The port must set it once against our exposure. No light shafts.

## Evidence

- Read commit `e0efbc89`: the files above, exporter, command line and MCP server.
- Ran the hosted page on the RTX 3060: `ca-fair.png` and `ca-above.png` in `E:\mc-webgpu\scratch\refs\refs-water-sky\shots`. The view above the clouds is excellent. Small torn pieces look a little like cotton.
- Author's sheet: `sheets\cloudatlas.jpg`. The storm sky is good. Our own domes, drawn the same day in `sheets\ours-run.jpg`, are far behind: near-black clouds with a white rim, and a sunset that burns out to flat yellow.
- Not run: the command line export.

## Following upstream

- Repository: https://github.com/Michalogene/cloud-atlas, branch `main`
- Judged: `e0efbc899cf996c4cdf45708d9039d5cec9cf498`, 2026-12-23. No release; `package.json` says 2.0.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/shaders/atmosphereGLSL.ts`, `src/weather/AtmosphereLuts.ts` | `packages/film-stage/src/atmosphere.ts` | to be adapted, proposed |
| `src/shaders/cloudFieldGLSL.ts`, `skyscapeCloudShader.ts`, `skyCompositeShader.ts`, `src/weather/CloudTextures.ts` | `packages/film-stage/src/clouds.ts` | to be adapted, proposed |
| `src/export/SkyExporter.ts` | `packages/film-stage/src/sky-light.ts` | to be adapted, proposed |

**Keep when updating:** film time instead of real time, a full frame without history, our exposure, and the shadow map on the ground, which is not theirs.

**Update:** `git diff e0efbc899cf996c4cdf45708d9039d5cec9cf498..HEAD -- src/shaders src/weather src/export`. Then draw the sky test shots at noon, sunset, overcast and from above, in order and shuffled.
