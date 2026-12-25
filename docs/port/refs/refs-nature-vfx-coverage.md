# Coverage: every folder of the nature and effects repositories

Made by comparing `git ls-tree` of each clone, at the commit named below, with a list of verdicts. It covers folders at the first and second level. The script stops if a folder has no row, and it passed: **178 folders, none without a verdict.** Script: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\coverage.mjs`.

The column "Judged" says how:

- **opened:** the main code file of the folder was opened. For folders we take from, the files we take were read as well. For folders we leave, often only the beginning of that file.
- **looked at:** its pictures, models or running demo were viewed.
- **by name:** only the folder name and its file list. Used for tests, build files, pages and pictures.

"Not named before" counts the folders whose path did not appear in the first version of our documents.

| Repository | Folders | Not named before | Without a verdict now |
| --- | --- | --- | --- |
| SamG-Coder/ProcThreeTree | 49 | 38 | 0 |
| kevintngo/vfx-forge | 7 | 1 | 0 |
| 00vchannel/00GameDevs-VFX-Library | 23 | 19 | 0 |
| bingbing202609-cell/sdf-worlds | 3 | 1 | 0 |
| owenyuwono/apate | 4 | 2 | 0 |
| maxliebscher/FireyJS | 8 | 3 | 0 |
| maxliebscher/GeoloJS | 12 | 7 | 0 |
| maxliebscher/WeedsJS | 8 | 3 | 0 |
| maxliebscher/FoodsJS | 11 | 5 | 0 |
| maxliebscher/animaJS | 12 | 3 | 0 |
| maxliebscher/KonstruktJS | 27 | 19 | 0 |
| maxliebscher/AlltagJS | 14 | 9 | 0 |
| **Together** | **178** | **110** | **0** |

The other repositories of the maxliebscher profile are not taken and have their reason in [maxliebscher.md](../../../reference-repos/maxliebscher.md). 21 of them were judged by their README alone; they are the table "Not about films" there.

## SamG-Coder/ProcThreeTree

Commit `88284c26`, 49 folders. Details: [SamG-Coder__ProcThreeTree.md](../../../reference-repos/SamG-Coder__ProcThreeTree.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | `rules`, `grow`, `leafWind`, `createMeshLOD`, `generateMaps` run as a tool; wind and leaf material ported; `bark-shader.js` and the leaf light of `tree.js` written again in TSL |
| `src/hanging` | **take** | opened | Vines that hang; 5 files |
| `src/plants` | **take parts** | opened | Data of 2,137 plants. Used by the tool, never copied |
| `src/forest` | **replaced by ours** | opened | Places trees, distant slices, meshlets. Ours: `createForest` with the octahedral tree pictures. Meshlets only if a WebGPU forest is too slow |
| `src/nature` | **leave** | opened | Ground plants, ferns, coral. Scans are better for most. Ferns are open: compare one close-up fern with our scan `fern_02` first |
| `src/rocks` | **leave** | opened | Rounded stones from six charts. GeoloJS is better |
| `src/shader` | **leave** | opened | A node editor for leaf and bark looks. Our materials do this |
| `src/studies` | **leave** | opened | Compares trees with field data; the tables are CC BY 4.0. The tool may read them |
| `editor` with `branches`, `engines`, `forest`, `paint`, `shader`, `sprites`, `trace` | **leave** | opened | Editor windows: drawing branches, export to game engines, a small path tracer in WebGL, sprite sheets. We call `src/` directly |
| `editor/images`, `editor/locales`, `editor/tree-prompt` | **leave** | by name | Pictures, translations, and a language model for "describe a tree" |
| `experiments` with `canopy-opacity` | **leave** | opened | Test of the drawing order of see-through leaves |
| `plugins` with `godot`, `unity` | **leave** | opened | The same wind formula in other shader languages |
| `plugins/blender`, `plugins/giants`, `plugins/spawn`, `plugins/unreal` | **leave** | by name | Exports for other programs |
| `docs` with `beds`, `engines`, `files`, `guides`, `images`, `library`, `phenology`, `reference`, `scenes`, `site`, `tutorials` | **leave** | by name | Guides and pictures; only the start of `docs/engines/formats.md` was read. `phenology` holds the dates the tool reads and is tracked with it |
| `scripts` with `studies`, `tree-prompt`; `test` with `engines`; `examples` with `sprites`; `.github` with `workflows` | **leave** | by name | Build, tests, examples |

## kevintngo/vfx-forge

Commit `52b2b79f`, 7 folders. Details: [kevintngo__vfx-forge.md](../../../reference-repos/kevintngo__vfx-forge.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `engine` | **take parts** | opened | `07_geometry.js` for ideas; `05_fluid.js` and `06_volume.js` as a reserve. Sky, terrain, rocks, plants, sea and its renderer stay out |
| `effects` | **take parts** | opened | Ideas from explosion, meteor and water. Smoke and fire belong to the reserve. Lightning goes to refs-water-sky. Autocannon was compared with our `gunfire.ts` and `createMuzzleFlash`: already have. Beam, black hole, blades, frost, portal, shield, teleport and warp stay out; of these only the use of the gas solver and of particles was looked up |
| `renders` with `stills` | **take parts** | looked at | Pictures to compare with |
| `tools` | **leave** | opened | `render.mjs`, its own renderer; no picture here in seven tries |
| `docs` with `images` | **leave** | by name | `ENGINE.md` and `WORLD.md` were read |

## 00vchannel/00GameDevs-VFX-Library

Commit `d52b8c17`, 23 folders. Details: [00vchannel__00GameDevs-VFX-Library.md](../../../reference-repos/00vchannel__00GameDevs-VFX-Library.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `effects` with `area`, `beams`, `environment`, `explosions`, `portals`, `projectiles`, `screen`, `shields`, `smoke`, `vortices` | **leave** | opened | Anime look. One effect of each folder opened: settings only, the drawing is in `runtime`. All 102 thumbnails viewed |
| `runtime` | **leave** | opened | Bundled WebGL code that steps forward with `update(deltaSeconds)` |
| `assets` with `thumbs` | **leave** | looked at | The thumbnails |
| `cli`; `docs`; `examples` with `react-three-fiber`, `vanilla-three`; `types` with `effects`; `.github` with `ISSUE_TEMPLATE` | **leave** | by name | Copy tool, guides, examples, types |

## bingbing202609-cell/sdf-worlds

Commit `c63a65e2`, 3 folders. Details: [bingbing202609-cell__sdf-worlds.md](../../../reference-repos/bingbing202609-cell__sdf-worlds.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `twin` with `planet` | **leave** | opened | Planet and city split over two machines; clouds and air belong to refs-water-sky |
| `docs` | **leave** | looked at | Pictures and a video |

## owenyuwono/apate

Commit `ae62cac4`, 4 folders. Details: [owenyuwono__apate.md](../../../reference-repos/owenyuwono__apate.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | The outline idea in `shell.glsl` |
| `public` with `textures` | **leave** | by name | Brick pictures without a stated licence |
| `docs` | **leave** | looked at | Comparison pictures |

## maxliebscher/FireyJS

Commit `96dcbcbe`, 8 folders. Details: [maxliebscher__FireyJS.md](../../../reference-repos/maxliebscher__FireyJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | Flames, embers, lava, hot metal, exhaust. Area fires, ash flow, chimney, fixtures and sound stay out |
| `demo` | **leave** | looked at | 15 scenes opened live |
| `examples`; `test`; `tools`; `promo`; `docs` with `media` | **leave** | by name | Start pages, tests, build, film, pictures |

## maxliebscher/GeoloJS

Commit `89d491bc`, 12 folders. Details: [maxliebscher__GeoloJS.md](../../../reference-repos/maxliebscher__GeoloJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | `compile`, breaking, cobbles, material. Browser workers, WebGL version and the five `landscaping-*` files that only those use stay out |
| `src/formations` | **take** | opened | Basalt, hoodoo, tsingy, concretions |
| `public` with `assets` | **leave** | by name | Rock pictures from an image model; two are Poly Haven scans, fetch them there |
| `demo` | **leave** | looked at | Four views opened live |
| `tests` with `helpers`; `tools`; `docs` with `media`; `.github` with `workflows` | **leave** | by name | Tests, build, pictures |

## maxliebscher/WeedsJS

Commit `77711810`, 8 folders. Details: [maxliebscher__WeedsJS.md](../../../reference-repos/maxliebscher__WeedsJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | Moss, meadow flowers, grain, climbers. Grass, trees, vegetables, ferns and reef stay out |
| `lab` | **leave** | opened | Demo pages; `moss-scene.js` shows how moss is set up. Ten views opened live |
| `scripts`; `test`; `docs` with `media`; `.github` with `workflows` | **leave** | by name | Build, tests, pictures |

## maxliebscher/FoodsJS

Commit `2deacca0`, 11 folders. Details: [maxliebscher__FoodsJS.md](../../../reference-repos/maxliebscher__FoodsJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | Material, builder, about 30 dishes. Tables and steam stay out |
| `src/world` | **take parts** | opened | Only `bakery.js`, `larder.js`, `kit.js`; the rest are whole menus of the world |
| `demo` | **leave** | looked at | Seven views opened live |
| `examples`; `promo`; `test`; `tools`; `docs` with `media`; `.github` with `workflows` | **leave** | by name | Examples, film, tests, build, pictures |

## maxliebscher/animaJS

Commit `c388cbdb`, 12 folders. Details: [maxliebscher__animaJS.md](../../../reference-repos/maxliebscher__animaJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | Only movement tables with a clean licence, by name; insect movement. `bison-strides.js`, herding, hunting and ecology stay out |
| `assets` | **take parts** | looked at | Single insect files only |
| `assets/credits` | **take** | by name | The notice that must travel with the insects |
| `extras` with `sculpts` | **leave** | looked at | From an AI model service, rights unclear |
| `example` | **leave** | looked at | Nine views opened live |
| `test`; `tools`; `docs` with `media`; `.github` with `workflows` | **leave** | by name | Tests, build of the models, pictures. `docs/MOTION.md` is taken with the tables |

## maxliebscher/KonstruktJS

Commit `5565a78c`, 27 folders. Details: [maxliebscher__KonstruktJS.md](../../../reference-repos/maxliebscher__KonstruktJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | Assembly rig and small helpers. `structure.js` is replaced by ours |
| `src/crossings`, `src/stone`, `src/stonecraft` | **take** | opened | Rope, stone and timber bridges, walls |
| `src/castle` | **take parts** | opened | Without its materials |
| `src/paths` | **take parts** | opened | Only `strip.js`, a helper of the bridges. Roads: ours |
| `src/terrain` | **take parts** | opened | Only `site.js` and `mesh.js`. `wetness.js` darkens walls near water; `createWetGround` and refs-water-sky cover wetness |
| `src/ruin` | **leave** | opened | Cuts any finished model along a ragged surface, 95 lines. refs-engines chose another cutter, three-pinata; `src/castle` breaks its own walls |
| `src/facade`, `src/gothic`, `src/loghouse`, `src/plaster`, `src/roof`, `src/waterwheel` | **leave** | opened | Good shapes, one-off buildings. Take one when a film asks |
| `src/fences`, `src/timber` | **leave** | opened | Fences, boardwalks, pergolas. We have farm fences and `createWoodenPier` |
| `src/homestead`, `src/wildwood`, `src/workshop` | **leave** | opened | Gates, woven willow, garden furniture. Scans are better |
| `demo` | **leave** | looked at | Gorge and bench opened live; castle, ruin, roof and water wheel run from the clone |
| `tests`; `tools`; `docs` with `media`; `.github` with `ISSUE_TEMPLATE`, `workflows` | **leave** | by name | Tests, build, pictures |

## maxliebscher/AlltagJS

Commit `01276ff5`, 14 folders. Details: [maxliebscher__AlltagJS.md](../../../reference-repos/maxliebscher__AlltagJS.md).

| Folder | Verdict | Judged | Why |
| --- | --- | --- | --- |
| `src` | **take parts** | opened | `geometry.js`, `math.js`, `skin.js`; `plan.js` and `use.js` as an idea |
| `src/garden` | **take parts** | opened | Wheelbarrow, watering can, secateurs, when a film needs them |
| `src/collections`, `src/market`, `src/street` | **leave** | opened | Market, street and 43 more groups; they look like a clean toy town. One file of each opened |
| `src/generated` | **leave** | opened | Lists written by its build |
| `demo` | **leave** | looked at | Four views opened live |
| `demo/items`; `tests`; `tools`; `docs` with `media`; `.github` with `workflows` | **leave** | by name | Item lists, tests, build, pictures |
