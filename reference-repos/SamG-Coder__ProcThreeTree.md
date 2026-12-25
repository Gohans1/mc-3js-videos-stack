# SamG-Coder/ProcThreeTree (TreeGen)

1. **Verdict:** `take parts`. The best generated trees in this survey, with a WebGPU path already written.
2. **What it is:** a seeded generator of trees and plants with grown branches, bark and leaves, wind, seasons, cut wood and simplified versions for far away. It also has an editor in the browser.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Finished trees, with bark and leaf maps, for a species, seed and season | run as a tool: `src/grow.js` `grow`, `src/rules.js` `rules`, `src/maps.js` `generateMaps`, `src/lod.js`, `src/phenology.js` | new `scripts/grow-tree.ts`, output on the asset shelf | Real branching, root flare and forks. Birch bark peels, oak bark cracks. |
| Cut trunks, stumps and logs | `src/saw.js` `saw`, `src/cut-wood.js` `timberFor`, `paintCutWood`, `src/wood-parts.js` | same script; `createFelledLog` in `film-props/src/outdoor-kit.ts` | A cut that follows the shape of a grown trunk. Ours already has rings, splits and bark (`createEndGrainMaterial`), on a plain log. |
| Leaves in the wind | `src/leaf-wind.js` `leafWind`; `src/webgpu.js` `createTreeWindNode`, `createWebGPUTreeMaterial`, `makeDoubleFacedGeometry` | `createFoliageMaterial` in `packages/film-stage/src/nature.ts` | Each leaf bends about its own stalk, and colour and shadow move together. |
| Vines hanging from branches and ledges | `src/hanging/` (6 files with `src/random.js`, 1,400 lines) | new `packages/film-props/src/hanging-plants.ts` | We have none. Climbing on walls comes from WeedsJS. |

**Why a tool and not a port.** `src/grow.js` imports 284 files with 89,530 lines: the data of every plant hangs on it. The first version of this file planned to copy "about 20 species, under 400 kB"; that was a wrong guess. The generator needs no browser and no graphics card, so a script can run the pinned commit once for each tree, and a film loads the result like a scan. The core that shapes a tree is listed in `upstream.json`.

## What it replaces

Our present trees are what the port must match until a side-by-side picture shows that the new ones are better.

| Ours | Used by | Do |
| --- | --- | --- |
| `createProceduralTree` (`film-stage/src/grass.ts`): the package `@dgreenheck/ez-tree`, cones if it fails | `createForest`, `growTreeVariants` (`film-props/src/farm/trees.ts`) and `createTreeBelt` | replace; the package goes |
| `growGardenTreeSpecies`, `createAcaciaTree` (`film-stage/src/nature.ts`) | `living-room-home`, `savanna-highway`; the dome tree in `home.ts` | replace |
| `growSpruceSpecies` (`nature.ts`), with scanned bark and branches | `forest-clearing` | keep apart until it loses its own comparison |
| `growAcaciaSpecies` (`nature.ts`), umbrella crowns | both savanna sets | keep apart |
| Palms and mangroves in `coastal-kit.ts`; scanned keyaki, ginkgo and birch in `sets/park.ts` | beach, river, park | keep |

## What we leave out

- **Forest drawing** (`src/forest/`, `src/impostor.js`, `src/lod.js`, `src/bc3.js`): ours (`forest.ts`, `impostor-octahedral.ts`, `foliage-mips.ts`) already does distant trees. Revisit its meshlet path only if a WebGPU forest is too slow.
- **Grass, rocks, reef and most of 2,137 plants:** other sources in this survey are better, or scans are.
- **Its own wind clock** (`createWebGPUWindUniforms`, `src/wind.js`, `src/shaders.js`): the shared `wind.ts` of refs-water-sky drives the leaves. Also left out: editor, exporters for game engines and Blender, plug-ins, `webmcp.js`, and the small language model for "describe a tree" (Apache-2.0).

## Weight

- Clone 147 MB without history, `src` 5.2 MB. No runtime dependency except three.js.
- Measured: importing `src/webgpu.js` pulls the whole species catalogue, 2.6 MB minified (928 kB gzip). That is one more reason to run it as a tool.
- Measured on this CPU with three.js 0.187.0:

| Tree | Build | Triangles |
| --- | --- | --- |
| English oak | 160 ms | 216,000 |
| Silver birch | 69 to 89 ms | 190,000 |
| Norway spruce | about 70 ms | 152,000 |
| Scots pine | about 100 ms | 144,000 |

- Oak bark maps at 512 px: 396 ms. Finished trees before packing: oak 15.1 MB (8.2 MB gzip), birch 11.9 (6.3), spruce 9.1 (4.9), and nine maps at 512 px, 9.4 MB raw, made in 0.8 to 2 s. The live editor, textures included, showed 1.0 to 7.4 s per tree.
- GPU frame time not measured.

## Fit

- **Licence:** MIT, © 2026 SamG-Coder and contributors. The four research tables in `src/studies/` are CC BY 4.0; we do not take them.
- **WebGPU:** yes, for "stock three.js 0.187.0 or later". The rest of the library is WebGL.
- **One frame alone:** yes. The tree is a file, and wind is a function of place and time in the same pass. **Seeds:** yes; the same recipe gave the same hash twice; no `Math.random` in `src`.
- **Windows:** yes. **Alive:** very; 1,500 stars and frequent releases.
- **Limit:** leaves are flat cards. In a full-frame shot of one branch a scanned model still wins.

## Evidence

Read `src/`. Ran `cpu.mjs`. Opened oak, birch and spruce in the hosted editor: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-pt.jpg`; upstream pictures in `sheets\tree.jpg`. The shader-art-coding skill's repository catalogue already listed an older version (914 species) for its wind shadows only.

Judged by eye: trunk, bark and silhouette are realistic at medium distance; crowns are slightly too even.

The hosted fork "Heartwood" (maxliebscher/ProcThreeTree), a walk through a rainy forest of these trees, reached its start screen. Its forest looked convincing behind the title. The walk itself was not played.

## Following upstream

- Repository https://github.com/SamG-Coder/ProcThreeTree, branch `main`, commit `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`, 2026-12-25T06:40:47+11:00, package version 2.24.0, one commit after the tag v2.24.0. A tag v2.25.0 exists since; it was not judged.
- Growth and maps are **run as a tool**, material, cutting and hanging vines **adapted**.
- Read updates: `git diff 88284c2655d9c1bbea7af0dd06e4b0f7d23d9922..HEAD -- src/grow.js src/growth.js src/branch-growth.js src/junction.js src/trunk-base.js src/surface-roots.js src/conifer.js src/pine.js src/spruce.js src/rules.js src/bark*.js src/peeling.js src/foliage.js src/maps.js src/webgpu.js src/leaf-wind.js src/saw.js src/cut-wood.js src/hanging src/phenology.js src/autumn.js src/lod.js src/wood-parts.js`
- Check: the geometry hash of English Oak, seed 334, must equal upstream's; render at t = 3 directly and after playing 0 to 3 must be identical, shadow included.
