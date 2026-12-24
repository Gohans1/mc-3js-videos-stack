# SamG-Coder/ProcThreeTree (TreeGen)

1. **Verdict:** `take parts`. The best generated trees in this survey, with a WebGPU path already written.
2. **What it is:** a seeded generator of trees and plants with grown branches, bark and leaves, wind, seasons, cut wood and simplified versions for far away. It also has an editor in the browser.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Tree growth | `src/grow.js`, `src/growth.js`, `src/branch-growth.js`, `src/junction.js`, `src/trunk-base.js`, `src/surface-roots.js`, `src/conifer.js`, `src/pine.js`, `src/spruce.js`, `src/rules.js`, `src/random.js`, `src/tree.js` | new `packages/film-stage/src/trees/` | Real branching, root flare and forks. |
| Bark, leaf and cavity maps | `src/bark*.js`, `src/peeling.js`, `src/foliage.js`, `src/maps.js` `generateMaps` | same | Birch bark peels, oak bark cracks; no picture files. |
| WebGPU material and wind | `src/webgpu.js` `createWebGPUWindUniforms`, `createTreeWindNode`, `createWebGPUTreeMaterial`, `upgradeTreeToWebGPU`, `makeDoubleFacedGeometry`; `src/leaf-wind.js` | `packages/film-stage/src/trees/wind.ts`, `material.ts` | Colour and shadow move together through one node. |
| Cut trunks, stumps and logs | `src/saw.js` `saw`, `src/cut-wood.js` `timberFor`, `paintCutWood` | same; used by `createFelledLog` in `film-props/src/outdoor-kit.ts` | Rings, heartwood and bark edge on the cut face. Ours is crude. |
| Vines, moss and lianas hanging from branches | `src/hanging/` | same | We have none. |
| Season and leaf colour by date | `src/phenology.js`, `src/autumn.js` | same | One number moves a forest from May to November. |
| Species data, about 20 trees | chosen entries of `src/plants/` | `packages/film-stage/src/trees/species.ts` | Oak, beech, birch, maple, ash, willow, spruce, pine and similar. The full catalogue is too heavy. |

It **replaces** the `@dgreenheck/ez-tree` package: `createProceduralTree` and the fallback cones in `film-stage/src/grass.ts`, `growTreeVariants` in `film-props/src/farm/trees.ts`, and `growGardenTreeSpecies` and `growSpruceSpecies` in `film-stage/src/nature.ts`. `createAcaciaTree` was shaped for the savanna films; delete it only if the generated umbrella thorn looks as good beside it.

## What we leave out

- **Forest drawing** (`src/forest/`, `src/impostor.js`, `src/lod.js`, `src/bc3.js`): ours (`forest.ts`, `impostor-octahedral.ts`, `foliage-mips.ts`) already does distant trees. Revisit its meshlet path only if a WebGPU forest is too slow.
- **Grass, rocks, reef and most of 2,137 plants:** other sources in this survey are better, or scans are.
- **WebGL wind** (`src/wind.js`, `src/shaders.js`), editor, exporters for game engines and Blender, plug-ins, `webmcp.js`, and the small language model for "describe a tree" (Apache-2.0).

## Weight

- Clone 147 MB without history, `src` 5.2 MB. No runtime dependency except three.js.
- Measured: importing `src/webgpu.js` pulls the whole species catalogue, 2.6 MB minified (928 kB gzip). With 20 species the target is under 400 kB; this is an estimate.
- Measured on this CPU with three.js 0.187.0:

| Tree | Build | Triangles |
| --- | --- | --- |
| English oak | 160 ms | 216,000 |
| Silver birch | 69 to 89 ms | 190,000 |
| Norway spruce | about 70 ms | 152,000 |
| Scots pine | about 100 ms | 144,000 |

- Oak bark maps at 512 px: 396 ms. Oak geometry: 14.4 MB in memory. The live editor, textures included, showed 1.0 to 7.4 s per tree.
- GPU frame time not measured.

## Fit

- **Licence:** MIT, © 2026 SamG-Coder and contributors. The four research tables in `src/studies/` are CC BY 4.0; we do not take them.
- **WebGPU:** yes, for "stock three.js 0.187.0 or later". The rest of the library is WebGL.
- **Pure function of time:** wind takes absolute seconds, direction, strength and an optional loop length. **Seeds:** yes; the same recipe gave the same hash twice; no `Math.random` in `src`.
- **Windows:** yes. **Alive:** very; 1,500 stars and frequent releases.
- **Limit:** leaves are flat cards. In a full-frame shot of one branch a scanned model still wins.

## Evidence

Read `src/`. Ran `cpu.mjs`. Opened oak, birch and spruce in the hosted editor: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-pt.jpg`; upstream pictures in `sheets\tree.jpg`. The shader-art-coding skill's repository catalogue already listed an older version (914 species) for its wind shadows only.

Judged by eye: trunk, bark and silhouette are realistic at medium distance; crowns are slightly too even.

The hosted fork "Heartwood" (maxliebscher/ProcThreeTree), a walk through a rainy forest of these trees, reached its start screen. Its forest looked convincing behind the title. The walk itself was not played.

## Following upstream

- Repository https://github.com/SamG-Coder/ProcThreeTree, branch `main`, commit `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`, 2026-12-25T06:40:47+11:00, version 2.24.0.
- Growth and maps would be **copied**, material and wind **adapted**, the species list reduced on purpose.
- Read updates: `git diff 88284c2655d9c1bbea7af0dd06e4b0f7d23d9922..HEAD -- src/grow.js src/growth.js src/branch-growth.js src/junction.js src/trunk-base.js src/surface-roots.js src/conifer.js src/pine.js src/spruce.js src/rules.js src/bark*.js src/peeling.js src/foliage.js src/maps.js src/webgpu.js src/leaf-wind.js src/saw.js src/cut-wood.js src/hanging src/phenology.js src/autumn.js`
- Check: the geometry hash of English Oak, seed 334, must equal upstream's; render at t = 3 directly and after playing 0 to 3 must be identical, shadow included.
