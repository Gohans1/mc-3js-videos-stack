# SamG-Coder/ProcThreeTree (TreeGen)

1. **Verdict:** `take parts`. The best generated trees in this survey. Wind and base material exist for WebGPU; the bark and leaf light we judged exist only for WebGL and have to be written again.
2. **What it is:** a seeded generator of trees and plants with grown branches, bark and leaves, wind, seasons, cut wood and simplified versions for far away. It also has an editor in the browser.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Finished trees, with bark and leaf maps, for a species, seed and season | run as a tool: `src/rules.js` `rules`, `src/grow.js` `grow`, **then `src/leaf-wind.js` `leafWind`**, `src/lod.js` `createMeshLOD`, `src/maps.js` `generateMaps` for `"bark"` and `"leaf"` | new `scripts/tools/grow-tree.ts`, output on the asset shelf | Real branching, root flare and forks. Birch bark peels, oak bark cracks. |
| Cut trunks, stumps and logs | run as a tool: `rules({ species, seed, cutHeight })`, then `grow`, and `generateMaps(recipe, "cut")` for three more maps of the sawn ends; they call the internal `saw`, `timberFor` and `paintCutWood` themselves | same script; `createFelledLog` in `film-props/src/outdoor-kit.ts` | A cut that follows the shape of a grown trunk. Ours already has rings, splits and bark (`createEndGrainMaterial`), on a plain log. |
| Leaves in the wind, the shader half | `src/webgpu.js` `createTreeWindNode`, `createWebGPUTreeMaterial`, `makeDoubleFacedGeometry` | `createFoliageMaterial` in `packages/film-stage/src/nature.ts` | Each leaf bends about its own stalk, and colour and shadow move together. Ours flutters by position (`windBend`). |
| Bark: fork blend, young bark, relief with its shadow | `src/bark-shader.js` (136 lines, WebGL), written again in TSL | `packages/film-stage/src/nature.ts` | The bark we judged. `src/webgpu.js` has none of it. |
| Leaf light: sun through the leaf, needles lit from above | `src/tree.js` `applyLeafLighting`, `bothFaces` and the needle normals (WebGL), written again in TSL | same | `src/webgpu.js` has only the underside colour. Ours has its own light through leaves: compare, keep one. |
| Vines hanging from branches and ledges | `src/hanging/` (6 files with `src/random.js`, 1,400 lines) | new `packages/film-props/src/hanging-plants.ts` | We have none (searched for vine, liana, hanging plant, climber). Climbing on walls comes from WeedsJS. |

**Why a tool and not a port.** `src/grow.js` imports 262 files with 83,400 lines (counted here): the data of every plant hangs on it. The generator needs no browser and no graphics card, so a script can run the pinned commit once for each tree, and a film loads the result like a scan. The generator runs whole, so `upstream.json` tracks all of `src/` and `docs/phenology/`.

**Wind must be saved with the tree.** `grow` writes no wind. `leafWind` needs working data that only a fresh tree has (`rigLinks`, `lodGrids`, `userData.bladeStride`) and returns silently without it. Tested on English oak: 801,999 of 918,648 values were not zero on the fresh leaves, 0 after saving and loading. So the tool runs it before saving, the file keeps `wind`, `color`, and for wood `joint` and `youngSkin`, and the script counts the values that are not zero in the finished file. The full list, the detail levels, the species for each of our presets and the way a set gets its trees are in [refs-nature-vfx.md](../docs/port/refs/refs-nature-vfx.md#2-trees).

## What it replaces

Our present trees are what the port must match until a side-by-side picture shows that the new ones are better.

| Ours | Used by | Do |
| --- | --- | --- |
| `createProceduralTree` (`film-stage/src/grass.ts`): the package `@dgreenheck/ez-tree`, cones if it fails | `createForest`, `growTreeVariants` (`film-props/src/farm/trees.ts`) and `createTreeBelt` | replace; the package goes |
| `growGardenTreeSpecies`, `createAcaciaTree` (`film-stage/src/nature.ts`) | `living-room-home`, `savanna-highway` (valley oak, chaparral, toyon); the dome tree in `home.ts` | replace |
| `growSpruceSpecies` (`nature.ts`), with scanned bark and branches | `forest-clearing` | keep apart until it loses its own comparison |
| `growAcaciaSpecies` (`nature.ts`), umbrella crowns | both savanna sets | keep apart |
| Palms and mangroves in `coastal-kit.ts`; scanned keyaki, ginkgo and birch in `sets/park.ts` | beach, river, park | keep |

## What we leave out

- **Forest drawing** (`src/forest/`, `src/impostor.js`, `src/bc3.js`): ours already does distant trees. The survey proposes to keep only our octahedral kind. Revisit its meshlet path only if a WebGPU forest is too slow.
- **Grass, rocks, reef and most of 2,137 plants:** other sources in this survey are better, or scans are. **Ferns are open:** by default they are three crossed cards; with `detail: "closeup"` they have real fronds (39,000 to 137,000 triangles, measured). Try one beside our scan `fern_02` first.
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

- Simplified by `createMeshLOD` without a browser: the oak keeps 51,542 triangles at factor 0.2 and 11,488 at 0.028. Our own garden tree has 45,348 at its finest level (measured).

- Oak bark maps at 512 px: 396 ms. Finished trees before packing: oak 15.1 MB (8.2 MB gzip), birch 11.9 (6.3), spruce 9.1 (4.9), and six maps at 512 px, 6.3 MB raw. Sawn ends add three at 1024 px, 12.6 MB raw. The live editor, textures included, showed 1.0 to 7.4 s per tree.
- GPU frame time not measured.

## Fit

- **Licence:** MIT, © 2026 SamG-Coder and contributors. Not MIT: `src/studies/` and `src/plants/brazil-domains.js` (CC BY 4.0) and `src/plants/country-ranges.js` (CC BY 3.0). The tool reads them; never copy them without their credit.
- **WebGPU:** yes, for "stock three.js 0.187.0 or later". That covers wind, base material and sawn ends. Bark and most of the leaf light are WebGL only, in `src/bark-shader.js` and `src/tree.js`.
- **One frame alone:** yes. The tree is a file, and wind is a function of place and time in the same pass. **Seeds:** yes; the same recipe gave the same hash twice; no `Math.random` in `src`.
- **Windows:** yes. **Alive:** very; 1,500 stars and frequent releases.
- **Limit:** leaves are flat cards. In a full-frame shot of one branch a scanned model still wins.

## Evidence

Read `src/`. Ran `cpu.mjs`. Opened oak, birch and spruce in the hosted editor: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-pt.jpg`; upstream pictures in `sheets\tree.jpg`. The shader-art-coding skill's repository catalogue already listed an older version (914 species) for its wind shadows only.

**These pictures were all drawn with WebGL 2:** the editor uses `WebGLRenderer`. Upstream's WebGPU look was not seen.

Judged by eye: trunk, bark and silhouette are realistic at medium distance; crowns are slightly too even.

The hosted fork "Heartwood" (maxliebscher/ProcThreeTree), a walk through a rainy forest of these trees, reached its start screen. Its forest looked convincing behind the title. The walk itself was not played.

## Following upstream

- Repository https://github.com/SamG-Coder/ProcThreeTree, branch `main`, commit `88284c2655d9c1bbea7af0dd06e4b0f7d23d9922`, 2026-12-25T06:40:47+11:00, package version 2.24.0, one commit after the tag v2.24.0. A tag v2.25.0 exists since; it was not judged.
- Growth, wind data, cutting, detail levels and maps are **run as a tool**; wind and leaf material, bark shader, leaf light and hanging vines are **adapted**.
- Read updates: `git diff --stat 88284c2655d9c1bbea7af0dd06e4b0f7d23d9922..HEAD -- src docs/phenology`, then the full diff of what our species use. Any change there can change a tree.
- Check: for every species on our shelf, geometry and maps grown twice give the same hash, and the hash of the new commit is compared with the old one; the saved file has `wind` values that are not zero in each level; a render at t = 3 directly and after playing 0 to 3 is identical, shadow included. Close pictures of a fork, of young bark and of a branch against the sun match upstream's WebGL ones.
