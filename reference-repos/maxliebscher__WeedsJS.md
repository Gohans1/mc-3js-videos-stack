# maxliebscher/WeedsJS

1. **Verdict:** `take parts`. Take moss, meadow flowers, grain fields and wall climbers. Leave the rest.
2. **What it is:** a WebGPU plant library with 191 plants, fields, hedges, climbers, moss and a reef. Wind, season and growth are settings.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Moss and lichen growing on any mesh | `src/surface-cover.js` `createSurfaceCover`; `src/surface-field.js`, `surface-geometry.js`, `surface-net.js`, `surface-map.js`, `surface-tuft.js`, `surface-proxy.js` | new `packages/film-stage/src/surface-cover.ts` | Real tufts with height, on scanned rocks, roots and walls. We only have moss as colour. The best part of this repository. |
| Meadow flowers and their mixed stands | `src/meadow-flowers.js`, `src/plants.js` `plantShape`, `src/biome.js`, `src/community.js`, `src/habitat.js` | `packages/film-props/src/meadow.ts` | Breaks up our plain grass field. |
| Wheat, barley and other grain | `src/heritage-grains.js` `grainShape`, `src/arable.js`, `src/crops.js` `createCrop` | `packages/film-props/src/farm/crops.ts` | Ours has maize only. |
| Ivy and other wall climbers that follow a wall | `src/climber-plan.js` `trainClimber`, `src/climbing.js`, `src/climber-support.js`, `src/climber-detail.js` | `packages/film-props/src/climbers.ts` | We have none. |
| Trampled and mown paths in a field | `src/tracks.js`, `src/contacts.js`, `src/contact-node.js` | idea only, for `createTroddenGrass` in `film-stage/src/nature.ts` | Compare when that file is ported; keep one version. |

## What we leave out

- **Grass:** ours (`createGrassField`, `createGrassFieldLOD`, `sowGrassField`) already covers it, with scanned options. Keep ours.
- **Trees, conifers, shrubs, vines:** the orchard view looks flat and artificial. Trees come from `SamG-Coder__ProcThreeTree.md`.
- **Maize, sunflowers, kitchen garden, ferns, reef:** clear shapes but an illustrated look; the corn cob fails in close-up. Use scans.
- Editor, labs and WebGL path.

## Weight

- Clone 11 MB without history; source 25,700 lines, no image files.
- Measured: `field.js` with everything 720 kB minified (298 kB gzip); `crops.js` 511 kB (211 kB). Upstream does not split the species, so take single files.
- GPU, read from the demo's own counter on the RTX 3060 at 1600 × 900: 56 fps with 0.95 million triangles in the maize field, at its highest setting. The moss stone uses 231,000 triangles.
- No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher. No separate assets.
- **WebGPU:** native, TSL. **Seeds:** yes; no `Math.random` or clock in `src`.
- **Pure function of time:** wind is driven by a time uniform. Growth is a value from 0 to 1.
- **Windows:** yes. **Alive:** very; 0.24 after a few weeks, with frequent renames.

## Evidence

Read `src/`, `docs/API.md`. Opened ten views of the hosted demo in WebGPU: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-w.jpg`, `shots\w-moss.png`.

Judged by eye: moss is near photoreal and works close up. The hay meadow is good at medium distance with depth of field. The grain field is good from above. Ivy is good in shape, a little plastic in shading. Dandelion, maize and orchard look computer-made.

## Following upstream

- Repository https://github.com/maxliebscher/WeedsJS, branch `main`, commit `777118108a958c673ee527118291cecff04b4624`, 2026-12-24T22:28:04+01:00, package version 0.24.1.
- Moss, flowers, grain and climbers would be **adapted**; tracks are an **idea**.
- Read updates: `git diff 777118108a958c673ee527118291cecff04b4624..HEAD -- src/surface-*.js src/meadow-flowers.js src/plants.js src/biome.js src/community.js src/habitat.js src/heritage-grains.js src/arable.js src/crops.js src/climb*.js`
- Check: grow moss on the same scanned rock with the same seed twice and compare hashes; render it beside upstream's Moss Lab "Mixed colony".
