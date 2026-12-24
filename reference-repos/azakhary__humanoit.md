# azakhary/humanoit

**Verdict: take parts, and install later.** It lights hair by how much hair is in the way, which ours does not, and that code is free to use. Its people look good too, but they come from Epic's MetaHuman data, so they stay out of this repository.

## What it is

An editor in the browser for making a person: face, body, hair made of real strands, clothes sewn from patterns, and movement. An AI can drive it. It exports GLB, OBJ, texture maps and hair curves.

## What we take

All of it is MIT code by Humanoit, for WebGL2, to be rewritten in TSL. Paths are under `src/hair-studio/`.

| Upstream | Gives | Goes to |
| --- | --- | --- |
| `locks/optics.js`: `densityGrid` | A small 3D grid that says how much hair is where, filled from the strands | new `packages/real-actor/src/hair-light.ts` |
| `strand-light.js`: `bakeStrandLight` | How much sky light reaches each cell, so the inside of a hairstyle is dark | same |
| `strand-shadow.js`: `movingGrid`, `strandMass`, `strandCone` | Soft shadow from the hair on itself, the forehead, the neck and the collar, also while it moves | same, read by `fur.ts` and `skin.ts` |
| `short-cuts.js`: `shortCut` | Side part, crew, buzz and slicked-back cuts from 20,000 rooted strands with a fixed seed | `packages/real-actor/src/strand-hair.ts`, beside `fadeCut` and `mopCut` |
| `strand-spans.js`, idea only | Draws thin strands in depth order so they can be transparent | a second step, only if edges still look wiry |

**Compared with ours.** `packages/real-actor/src/fur.ts` already draws strands with suitable highlights. For depth it has only two constants, `uRootShade` and `uAmbient`: every root is equally dark, whatever hair lies above it. Its shadow on skin is an ordinary shadow map. `skin.ts` and `eyes.ts` already have scattering, a refracting iris, the tear line and lids, so I do not propose its skin or eye code.

## What we leave out

- **Character models, rigs, textures and presets.** Epic's Unreal Engine licence, not MIT. Do not commit an exported Humanoit character here.
- **Hair from a photo.** Its model and data (SAFE-Hair) allow only noncommercial research. Never use it for these videos.
- Stockings and After Hours fabric: rights not cleared.
- `dynamics.js`, hair physics: steps forward in time, so it needs a bake. Our wind already works from time alone.
- The garment system in `src/clothing/`: large and tied to its own body. Use the tool and export instead.
- Its server and its twelve `humanoit-*` skills: they only make sense with the tool installed.

## Weight

The three light files are about 520 lines upstream. The grid has up to about 100 cells on its long side, so its texture should stay in the low megabytes; memory and speed here are not measured. No dependency. The whole clone is 61 MB, and the character download is 83 MB more.

## Fit

Code MIT, notice required. A few files are Apache-2.0, such as `lock-curl.js` and `alembicExport.ts`; we take none of them. The light at rest depends only on the strands. For moving hair the grid must be rebuilt from the pose at that time, never from the frame before; upstream says it never feeds one result into the next. It supports Windows. Very active: 7,600 stars, last change 24 December.

## Evidence

Read commit `31ebd492`: the main parts of the hair files above, `LICENSES.md`, and the setup, hair, Companion and MCP guides. Looked at the documentation pictures and at a frame sheet of the official video, `E:\mc-webgpu\scratch\refs\tools\humanoit-sheet.jpg`. From those, hair, lashes, wet eyes and knit look more real than typical Rocketbox and MPFB people. Skin is somewhat glossy, and most presets are young women. No side-by-side picture was made.

**The editor was not run.** It first asks the user to accept Epic's licence, and that is the owner's decision.

## Following upstream

- Repository: https://github.com/azakhary/humanoit, branch `main`
- Judged: `31ebd492d41543327421d4ff33850549b15a675b`, 2026-12-24, package version 1.2.0

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/hair-studio/locks/optics.js`, `strand-light.js`, `strand-shadow.js` | `packages/real-actor/src/hair-light.ts` | to be adapted, proposed |
| `src/hair-studio/short-cuts.js` | `packages/real-actor/src/strand-hair.ts` | to be adapted, proposed |

**Keep:** our own head measurements instead of its fixed skull; TSL; the grid rebuilt from time.

**Update:** `git diff 31ebd492..HEAD -- src/hair-studio/locks/optics.js src/hair-studio/strand-light.js src/hair-studio/strand-shadow.js src/hair-studio/short-cuts.js LICENSES.md`. Check with the before and after pictures in `../docs/port/refs/refs-tools.md`, category 1.
