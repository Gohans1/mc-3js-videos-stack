# Minecraft removal

For the agent who carries out stage 2. Every file is in [minecraft-removal.json](minecraft-removal.json): `delete`, `edit` (with `cut` and `keep`) or `move` (with `to`). `removedNames` lists functions, tests, commands and headings that disappear. The plan was applied to a clone of `085c85ea` and tested; the numbers are at the end.

## Before you start

1. **The old Minecraft films must leave `films/` first. The owner does this, not you.** While one of them is there, `bun install` fails for the whole repository: `Workspace dependency "mc-actor" not found` and `block-model-renderer@catalog: not in catalog`, exit 1. `bun.lock` names these 19: airplane-emergency-door, bee-attack-mc, bomb-under-bed, cant-sleep-at-night, cave-home, doghouse-offset-door, elon-musk-short, empty-pot, erasto-cave, girl-joined-navy, gta6-13-years, hidden-ninja, jungle-below, jungle-slime-base, north-korea-border, panopticon, speed-cushions, swim-deep-water, trapped-underground-for-3-days. A film made after that lock also counts if its `package.json` names `mc-actor`, `mc-assets` or `block-model-renderer`. After the removal those films no longer run in this repository; tag the last commit that runs them.
2. Get the owner's answers to "The owner decides" below. Without an answer, keep.
3. Run `python docs/port/minecraft-removal-check.py drift`. It lists planned files that vanished or changed since the plan, and changed files that name Minecraft code but have no row. For code that is now Blood, cut the features named in the row, not the old lines.

## Order

1. `git apply --3way docs/port/minecraft-removal.patch`: every proven `edit` and the three moved files. Where a file changed, use its row. The patch leaves out `bun.lock`.
2. Delete the `delete` rows, and the old `path` of the `move` rows where it is still there. Never delete through a link; `vault/`, `films/` and both vaults on E: stay untouched.
3. In the checkout that holds `films/`, run `bun install` to renew `bun.lock`. A checkout without films drops their workspaces from the lock.
4. `bun run comments ratchet`. For `scripts/lint/test-ratchet.json`, delete the `asset-preview.test.mjs` row by hand while another file is over its ceiling.
5. `python docs/port/minecraft-removal-check.py links`, then `leftovers` (0 without a reason).
6. `bunx oxlint` with a config that turns on only `no-undef`, before and after: the typecheck skips test files, so a cut import whose name is still used shows up nowhere else until the test runs.
7. Typecheck, lint, tests package by package, `bun run new-film`, one still from a real film, and Studio's Props view with a gizmo drag.
8. Delete the patch, the JSON, the check script and this file.

## Easy to get wrong

| Looks like | Is |
| --- | --- |
| `packages/clip-catalog` | Half and half. The tools that bake clips onto the block rig go. The search over the finished catalogue (`catalog.py`, `jev.*`, `catalog_eval.py`) serves `find --kind mocap` |
| `placed-lane.mjs`, `objects/placed.ts` | Hold `asset use prop:global:<id>` and the viewport move handle. Both stay under new names |
| `vault/props` in Blood Studio | The owner's own props, exported only through the `minecraft` registry. The patch gives them `vault-props` |
| `BlockSpeedPanel` | A timeline block, not a game block |
| `film-stage/flight`, creative player | Camera controls of the camera lab |
| `--check touch` without a target | Scans `soleNow`, which `real-actor` also sets |
| `mc-comments`, `mc-test`, `mc-films`, `MC_*` | Names only |
| "voxel" | Smoke, fluids, tree shading, SDF |

## The owner decides

| Question | Recommendation |
| --- | --- |
| Game sounds (`vault/mc-sound`, `find --kind mc`) | The plan keeps reading and mixing them and removes only the builder. `find` itself says Mojang's sounds are fine in Minecraft videos, not in others, so drop the kind once no realistic film uses it |
| Repository `mc-3js-videos-stack`, skill `mc-films` | Rename the skill to `films`. Rename the repository last: worktrees, links and the git remote carry the name |
| `MC_VAULT_ROOT`, `MC_VAULT_EXTERNAL`, `MC_MEDIA_HOME`, `MC_SEMANTIC_*`, `~/.cache/mc-films`, `mc-films-vault-*.zip` | Keep: they are in private env files, caches and archives. If renamed, all at once |
| Lint plugins `mc-comments`, `mc-comment-guard`, `mc-test` | Rename with the skill; every inline disable comment names them |
| Folders `packs`, `jar`, `mcasset`, `mcprep` in `pack:vault` archives | Keep until the owner has emptied them; removing the names leaves them out of new backups |
| `film-stage/sky` `createCloudLayer` (blocky clouds) | Delete: only tests call it, but `lookdev` exports it, so ask whether a film uses it |
| `film-kit` attention, balance, cartoon, effort, explore, handeye, hesitate, lean, notice, overlap, posture, reach, startle, steady, steer, tremor, steps, touch | Keep: general motion math. Inside this repository only Minecraft code and tests called them; realistic films use `real-actor` |

## Gone for good

- Making, rendering or repairing a Minecraft film here: starter, player rig, toon face, blocks, items, mobs, sky, weather, particles, recipes, worlds.
- `find` for blocks, items, mobs, faces, particles, biomes and recipes; `asset pick`, `unpick` and `preview`; `bun run link`; `setup --profile`; `new-film --template`.
- Studio: Expressions, the block library, placed objects with W/E/R, the snap switch (snap is always 1/16 m and 15 degrees).
- Building `vault/mc-sound`, and measuring new clips for the mocap catalogue. New Mixamo clips are still found by `real-asset shelf --type motion`.

## Proof

Two clones of `085c85ea` on E:, one untouched, one with the removal; checks ran one at a time on 2026-12-25.

257 files deleted, 170 edited, 3 moved, 3644 without a Minecraft link: 4074 tracked files checked. 51,953 lines removed and 954 added, 1,355 of the removed ones in `bun.lock`. `bun.lock` goes from 931 to 747 package versions (184 versions, 127 names: block-model-renderer, minerender, headless-three, gl, canvas, skia-canvas, prismarine-nbt, the node-gyp chain).

The patch with `git apply --3way`, then the `delete` and `move` rows, gives exactly the tested tree, except `bun.lock`.

| Check | Before | After |
| --- | --- | --- |
| Typecheck, root | 1 error (`scripts/real-cast.ts:162`) | same error |
| Typecheck, live-studio, script-desk, camera-lab, real-film | clean | clean |
| oxlint | 1 error (`render-pipeline-wave4.test.ts:101`) | same error |
| Comment ratchet / test-guard ratchet | ok / fails on the wave4 file | same |
| `no-undef` over all code | 6 kinds | same 6 |
| Leftover search | | 0 without a reason |
| Blood `catalog` check and test | ok, 16 pass | ok, 14 pass |
| Blood `server` check, `app` test | `http` package refused by Blood 0.0.22 / no output | same |
| blood-studio `bun test` | 42 pass, 2 fail (30 s limit) | 44 pass |
| film-stage | 619 pass, 3 fail | 611 pass, 6 fail (a) |
| film-kit | 50 pass | 45 pass |
| film-physics | 49 pass | 49 pass |
| film-props | 234 pass | 231 pass |
| real-actor | 849 pass | 842 pass, 6 fail (b) |
| script-desk | 23 pass | 23 pass |
| camera-lab | 92 pass | 92 pass |
| scripts | 907 pass, 16 fail | 868 pass, 14 fail (c) |
| live-studio | not finished: 25 of 309 files in 40 minutes | **not run** |
| Film from `templates/real-film` | **not run** | **not run** |

- (a) The 3 failures of the untouched clone (missing OpenFilm assets), plus 3 without a test name: `contact-shadow-mask`, `programs-gpu` and `sky-light-gpu` stopped at 60 s, 60 s and with `net::ERR_ABORTED`. The removal changes no file in `packages/film-stage`, so load is the likely cause, but they have **not been run again**.
- (b) A cut import was still called in `vram-wave14-actors` and `vram-wave18-actors`. Fixed; both files pass. The whole package has not been run again.
- (c) Four were new. `find.test.ts` and `sound-kit-cli.test.ts` were wrong in the plan; fixed, both pass. `sound-raw.test.mjs` and `sheet-view.test.mjs` ran into the 30 s limit and have **not been run again**. The `new-film` and `film-bootstrap` failures are in both clones: the fixture cannot resolve `film-stage/lights-meta`.

Run the lines marked "not run" before the removal is merged.
