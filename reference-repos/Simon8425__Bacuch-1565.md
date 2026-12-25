# Simon8425/Bacuch-1565

1. **Verdict:** `take parts`: how it lights forests.

2. **What it is.** A walkable Slovak valley of the year 1565 in the browser, with woods, fields, village and church. It has its own WebGL 2 engine and heavy light calculation in Rust compiled to WebAssembly. AI agents wrote it, measuring every step against photographs.

3. **What we take.**

   | Part | Upstream | Goes to | How |
   | --- | --- | --- | --- |
   | Light inside tree crowns: each kind of tree becomes a 20×28×20 block that stores how much sun, from eight sides, and sky reaches each cell | `src/core/06f-crown-bricks.js` | `packages/film-stage/src/forest.ts`, `impostor-octahedral.ts` | Adapted: the calculation nearly as it is, the shader rewritten as nodes |
   | Shadows of hills and trees over four kilometres, from one map of how high the shade stands | `src/core/06a-crest.js` | `packages/film-stage/src/shadows.ts` | Adapted, rewritten for WebGPU |
   | A list of 13 common plant-lighting faults, and target numbers for forest, grass and shade | `docs/plans/VEGETATION-LIGHT.md` | `skill-data/lighting` | Adapted text. Its targets were measured for that valley, so treat them as a start |

   The first thing this list found is in our own code: `packages/film-stage/src/forest.ts:422` lets light through leaves that are in shadow, and line 474 stops distant trees from receiving shadows.

4. **What we leave out.** The engine: WebGL 2, and it would replace three.js. The bounced light of the whole valley (`06b-world-light.js`, `06c-nooks.js`, `06g-baked-rooms.js`): three.js light probes are the simpler choice. Lit air (`09a-air.js`): beautiful, but it gathers earlier frames; listed as doubtful. The photo-comparison tools (`tools/realism`, `tools/look`): tied to its own views and to reference pictures from other games. All models, textures and terrain: each has its own licence in `CREDITS.md`, and we have our own sources.

5. **Weight.** Clone about 400 MB, 440 MB of game data once joined. The crown block is 11,200 cells for each kind of tree. No dependency.

6. **Fit.** Code is MIT; `06f` also credits `iso-rpg-engine` by SamG-Coder, MIT. Assets are mixed: CC BY 4.0, CC0, OFL and others. Its light for one hour of the day can be computed once and kept, which suits our films. 40 stars; no release.

7. **Evidence.** Read at the commit below: `docs/TECHNIQUE.md`, `docs/plans/BAKED-GI.md`, `FOREST.md`, `VEGETATION-LIGHT.md`, and the source files above. The authors' screenshots of the woods, the misty valley and the wheat field are the most natural landscapes in this survey. @@BAC@@

## Following upstream

- `https://github.com/Simon8425/Bacuch-1565`, branch `main`, commit `03ddbff79ea4b946e4ae0f37df170e9a0f136f20`, 2026-12-19. No release.
- Our own changes to keep: shader nodes instead of GLSL, metres and names of `film-stage`, results that depend only on the time of day.
- To update: read `git diff 03ddbff7..HEAD -- src/core/06f-crown-bricks.js src/core/06a-crest.js docs/plans/VEGETATION-LIGHT.md`. The check is the same forest from outside and inside beside the last accepted picture.
