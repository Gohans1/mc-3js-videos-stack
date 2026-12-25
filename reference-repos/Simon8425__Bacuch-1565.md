# Simon8425/Bacuch-1565

1. **Verdict:** `take parts`: how it lights forests.

2. **What it is.** A walkable Slovak valley of the year 1565 in the browser, with woods, fields, village and church. It has its own WebGL 2 engine and heavy light calculation in Rust compiled to WebAssembly. AI agents wrote it, measuring every step against photographs.

3. **What we take.**

   | Part | Upstream | Goes to | How |
   | --- | --- | --- | --- |
   | Light lost inside a tree crown: each crown is an egg shape, and the sun fades with the length of its way through it. The sky depends only on how deep and how low a leaf sits | `tr_body` in `src/core/07b-evaluate.js`; size, middle and colour of the egg are measured from the leaves in `src/scene/25b-trees.js`, its leaf density is a rule set by hand there (7.0 for needles, otherwise 2.6 to 7.5 by height); settings in `src/core/05e-light-desk.js` | `packages/film-stage/src/forest.ts` | `tr_body` adapted nearly as it is, rewritten as nodes. `tr_leafLight` in the same file is an idea only: it needs many functions and settings of this one valley |
   | Light of a distant crown, from 36 m on, fully from 50 m. Two rules: the sun on a leaf is the **smaller** of what its own crown lets through and the shadow there, `min(sun, other)`, never the product; and a second light step from leaf to leaf, `pow(sun, 0.35) * other`, fills the crown with dim green. The shadow is read as metres behind the first blocker (`tr_deep`), not as lit or dark | `tr_crownFar` and `tr_deep` in `src/core/07b-evaluate.js`; switched on by `crownFarOn` in `src/core/05e-light-desk.js` | `packages/film-stage/src/forest.ts` | Idea only: full of settings for this one valley. The distant woods in our pictures are lit by it |
   | Shadows of hills and trees over four kilometres, from one map of how high the shade stands | `src/core/06a-crest.js`, read by `src/core/07-lighting.js` | `packages/film-stage/src/shadows.ts` | Adapted, rewritten for WebGPU |
   | Pools of sun on the forest floor, with the leaves above a pool taken out of the shadow pass | `src/core/05f-pools.js`; `sk_gapAt` in `06a-crest.js`; `FS_SUN` in `src/scene/25b-trees.js` | `packages/film-stage/src/forest.ts` and the near-tree shadow caster in `nature.ts` | Adapted |
   | Soft green light under thin crowns, and small round pictures of the sun on the ground | `sk_leaves`, `sk_canopy` and `sk_pinholes` in `src/core/06a-crest.js`, used in `src/core/07-lighting.js` | `packages/film-stage/src/forest.ts` | Adapted. Needs one more layer in the shade map: the leaves between a spot and the sun |
   | A tree picture that throws a shadow | `FS_CARD_SUN` in `src/scene/25b-trees.js` | `packages/film-stage/src/forest.ts` | Idea only. `impostor-octahedral.ts` has such a caster, but for another kind of atlas; the survey sets out both ways and recommends moving forests to that kind |
   | A list of 13 common plant-lighting faults, and target numbers for forest, grass and shade | `docs/plans/VEGETATION-LIGHT.md` | `skill-data/lighting` | Adapted text. Its targets were measured for that valley, so treat them as a start |

   The first thing this list found is in our own code: `packages/film-stage/src/forest.ts:422` lets light through leaves that are in shadow, line 474 stops distant trees from receiving shadows, and line 473 stops them from throwing any, so they never shade each other. The missing caster is fault 1 of that list.

4. **What we leave out.** The crown blocks (`src/core/06f-crown-bricks.js`), which store light in 20×28×20 cells for each kind of tree: upstream has them **switched off** (`K_crownTrue` and `crownNet` are 0 in `src/core/05d-desk-prevod.js`), so its good pictures come from the parts above. Compare them later, if the simple formula is not enough. The engine: WebGL 2, and it would replace three.js. The bounced light of the whole valley (`06b-world-light.js`, `06c-nooks.js`, `06g-baked-rooms.js`): three.js light probes are the simpler choice. Lit air (`09a-air.js`): beautiful, but it gathers earlier frames; listed as doubtful. The photo-comparison tools (`tools/realism`, `tools/look`): tied to its own views and to reference pictures from other games. All models, textures and terrain: each has its own licence in `CREDITS.md`, and we have our own sources.

5. **Weight.** Measured: 313 MB of history and 322 MB of game data (the README says 440 MB). What we take is a few hundred lines of shader and one map. No dependency.

6. **Fit.** Code is MIT. `07-lighting.js` also credits `iso-rpg-engine` by SamG-Coder, MIT: keep both notices. Assets are separate and mixed: CC BY 4.0 (land), CC0 (textures, leaves), OFL (fonts); none taken. Its light for one hour of the day can be computed once and kept, which suits our films. 40 stars; no release.

7. **Evidence.** Read at the commit below: `docs/TECHNIQUE.md`, `docs/plans/BAKED-GI.md`, `FOREST.md`, `VEGETATION-LIGHT.md`, and the source files above. The authors' screenshots of the woods, the misty valley and the wheat field are the most natural landscapes in this survey. **Run** in our browser session on the RTX 3060: it started on the third try, after two to three minutes, then ran without errors at 17.7 ms a frame at 1600×900 (perhaps held at 60 frames a second). Six views were taken; the woods look close to real. Pictures: `E:\mc-webgpu\scratch\refs\refs-engines\sheets\bacuch.jpg`.

## Following upstream

- `https://github.com/Simon8425/Bacuch-1565`, branch `main`, commit `03ddbff79ea4b946e4ae0f37df170e9a0f136f20`, 2026-12-19. No release or tag.
- Our own changes to keep: shader nodes instead of GLSL, metres and names of `film-stage`, results that depend only on the time of day.
- To update: read `git diff 03ddbff7..HEAD -- src/core/07b-evaluate.js src/scene/25b-trees.js src/core/05e-light-desk.js src/core/06a-crest.js src/core/05f-pools.js src/core/07-lighting.js docs/plans/VEGETATION-LIGHT.md`. The check is the same forest from outside and inside beside the last accepted picture.
