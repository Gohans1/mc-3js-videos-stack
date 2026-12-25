# Minecraft removal

For the agent who carries out stage 2. Every file is in [minecraft-removal.json](minecraft-removal.json): `delete`, `edit` (with `cut` and `keep`) or `move` (with `to`). `removedNames` lists functions, tests, commands and headings that disappear. The plan was made against `1496d981` and applied to a clone of it. What was tested, and what was not, is at the end.

## Before you start

1. **The old Minecraft films must leave `films/` first. The owner does this, not you.** While one of them is there, `bun install` fails for the whole repository: `Workspace dependency "mc-actor" not found` and `block-model-renderer@catalog: not in catalog`, exit 1.
   - `bun.lock` names these 19: airplane-emergency-door, bee-attack-mc, bomb-under-bed, cant-sleep-at-night, cave-home, doghouse-offset-door, elon-musk-short, empty-pot, erasto-cave, girl-joined-navy, gta6-13-years, hidden-ninja, jungle-below, jungle-slime-base, north-korea-border, panopticon, speed-cushions, swim-deep-water, trapped-underground-for-3-days. A newer film counts too if its `package.json` names `mc-actor`, `mc-assets` or `block-model-renderer`.
   - Tell the owner: a film holds links into the vault (`assets/public/...`) and into the repository (`node_modules`). Move the folder on the same drive. Copying it and then deleting the original can copy gigabytes of vault, or delete the vault through a link.
   - Those films do not run after the removal. The tag of step 1 still runs them.
2. The techniques under "Write again first" exist in `templates/real-film/lab`.
3. The owner has answered "The owner decides". Without an answer, keep.
4. The owner has answered this question. No agent opens a film for it.
   > 26 films in `bun.lock` stay, and Git does not track them, so no check here can see them. Which of them use something that is going? Please search the text of each film, read-only, `node_modules` and `assets` left out, for these names, and send back the file names:
   >
   > - packages: `mc-actor`, `mc-assets`, `film-kit-demo`, `block-model-renderer`, `minerender`
   > - modules: `film-kit/mcmotion`, `clip-catalog/catalog`
   > - from `film-kit/steps`: `gameSteps`, `stepSounds`, `BLOCK_SOUND`, `LAYERED`, `SOUND_TYPE`; from `film-kit/touch`: `SPOT`
   > - in `package.json`: `"template": "film"`, `"placed"`
   > - files and commands: `placed.json`, `picks.json`, `templates/film`, `scripts/mc/`, `scripts/link`, `setup:mc-sound`, `bun run link`, `asset pick`

   A film with a hit is changed by its owner, or stays with the tag of step 1.

## Where to work

In a new, clean worktree on a new branch, with nothing else in it. `films/` is ignored by Git, so this worktree has none, and it does not need them.

Four checkouts hold `films/`: `C:\Users\PC\Desktop\mc-3js-videos-stack`, `C:\Users\PC\Desktop\mc-3js-gohans`, and the worktrees `t3-338cbe5f-…` and `t3-48e709fa-…`. Do not write in any of them. `vault/` and the vaults on E: stay untouched, whatever a step says.

## Order

One commit per step. A step succeeded when the command's exit code is 0 **and** `git status --short` shows what the step says, nothing else. The way back while you are on this branch: `git reset --hard <commit of the step before>` in this worktree only. After a merge: `git revert -m 1 <merge>`, never a reset.

1. **Tag.** `git tag minecraft-last` on the commit you start from, in the new worktree. Way back: `git tag -d minecraft-last`.
2. **Compare.** `python docs/port/minecraft-removal-check.py drift` lists planned files that vanished or changed since the plan (delete rows too), and new or changed files without a row that hold a Minecraft word, in their text or their name. Read every CHANGED `delete` row: something realistic may have moved in. Update the JSON for GONE and NO ROW (or give the word a reason in the script, if it is right as it stands), commit, and run `drift` again. Way back: reset.
3. **Edit.** `drift` ends with a ready `git apply --index` line. It leaves out each file that the patch no longer fits; without that, one bad file makes Git refuse the whole patch. Run the line, then do the files under "by hand" from their rows. They include every row that has no hunk in the patch, such as one you added in step 2. A `move` row done by hand starts with `git mv <path> <to>`, then the edit: left under its old name, step 4 deletes it. For code that is now Blood, cut the features the row names, not the old lines. Way back: reset.
4. **Delete.** Never with a file manager or `rm`: only what Git tracks.
   ```sh
   python -c "import json;print(*[r['path'] for r in json.load(open('docs/port/minecraft-removal.json',encoding='utf-8'))['rows'] if r['action']!='edit' and not r['path'].endswith('.gitignore')],sep='\n')" | tr -d '\r' | git --literal-pathspecs rm -q --ignore-unmatch --pathspec-from-file=-
   ```
   `git status --short` shows only `D` lines: 259 while no row is GONE. Way back: reset.
5. **Leftovers on disk, then the two `.gitignore` files.** `templates/film/.gitignore` and `packages/film-kit-demo/.gitignore` hide copies of Mojang files and links into the vault. Once they are gone, `git add -A` would commit those copies. So first look, in this worktree and in every checkout that will receive the merge:
   ```sh
   git status --short --ignored -- templates/film packages/film-kit-demo packages/mc-actor packages/mc-assets
   ```
   ```powershell
   Get-ChildItem templates/film, packages/film-kit-demo, packages/mc-actor, packages/mc-assets -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue
   ```
   A clean worktree shows nothing: then `git rm` the two files. In another checkout, give its owner the list and leave it alone. A link is removed as a link (`cmd /c rmdir <link>`), before its folder. Way back: reset.
6. **Install, then the ceilings.** The new worktree has no packages yet, and steps 6 and 8 need them. Run `bun install` once, then at once `git checkout -- bun.lock`: with no `films/` here the install drops the films from the lock. Never commit that lock; `git status --short` shows nothing now. Then `bun run comments ratchet`. In `scripts/lint/test-ratchet.json` delete the `asset-preview.test.mjs` row by hand while another file is over its ceiling. Way back: reset.
7. **Check.** Both must end with "0 … without a reason":
   ```sh
   python docs/port/minecraft-removal-check.py links minecraft-last
   python docs/port/minecraft-removal-check.py leftovers
   ```
   `links` compares with the tag, so it shows only what the removal broke. A reason in the script covers one phrase, never a file or folder. Fix the hit; add a reason only if the phrase is right as it stands.
8. **Test** everything under "Still to run". Oxlint needs a run with only `no-undef` switched on, on the tag and on the branch: no typecheck covers the test files, so a cut import whose name is still used shows up nowhere else.
9. **Clean up.** Delete this file, the JSON, the patch, its `.gitattributes` line and the check script. Way back: reset.
10. **Ask the owner for one moment** for the merge, the wording and the lock. Name the checkout that has the films (the owner's is `C:\Users\PC\Desktop\mc-3js-videos-stack`). Until the lock is renewed, a frozen install fails.
11. **Merge, wording, `bun.lock`.**
    - Merge the branch.
    - The owner puts the section "From minecraft-removal" of [agents-md-proposals.md](agents-md-proposals.md) into `AGENTS.md` and `HUMAN.md`. No agent edits those two. Until then every agent still reads about `mc-actor` and `new-film --template film`, and `leftovers` excuses it.
    - `bun.lock` lists the workspaces under `films/`, so it is renewed only where the films are: `bun install` in the checkout the owner named, then commit the lock.
    - Way back, in this order: `git revert -m 1 <merge>`, then `git checkout <merge>^1 -- bun.lock` and commit, then `bun install`. The lock alone would not fit the new `package.json` files.

## Write again first

Owner: the real-film template category, in `templates/real-film/lab`, before step 1. These show general techniques and are in no other file:

| Technique | Now in `templates/film/lab` |
| --- | --- |
| A change hidden while a pillar covers it | `continuity.ts` |
| A live readout on a monitor in the scene | `instrument.ts` |
| Cut faces with caps, X-ray rim, caustics | `surfaces.ts` |
| HTML overlay and captions over the picture | `showcase.ts` |

## Easy to get wrong

| Looks like | Is |
| --- | --- |
| `packages/clip-catalog` | Half and half. The tools that bake clips onto the block rig go. The search (`catalog.py`, `jev.*`, `catalog_eval.py`) and the tag correction (`catalog_review.py --fix`) stay |
| `placed-lane.mjs`, `objects/placed.ts` | Hold `asset use prop:global:<id>` and the viewport move handle. Both stay under new names |
| `vault/props` in Blood Studio | The owner's own props, exported only through the `minecraft` registry. The patch gives them `vault-props` |
| `BlockSpeedPanel` | A timeline block, not a game block |
| `film-stage/flight`, creative player | Camera controls of the camera lab |
| `film-stage/sky` `createCloudLayer` | Stays: the realistic guides recommend it |
| `--check touch` without a target | Scans `soleNow`, which `real-actor` also sets |
| Kind `mc` and the flag `minecraft` in the mixer and Studio's sound code | An old cue must keep playing and keep its name. The flag is what keeps the sound out of every list |
| `mc-comments`, `mc-test`, `mc-films`, `MC_*` | Names only |
| "voxel" | Smoke, fluids, tree shading, SDF |

## The owner decides

| Question | Answer in the plan |
| --- | --- |
| Minecraft game sounds and mod-pack sounds (`vault/mc-sound`) | **Decided: no longer offered**, because Mojang allows them in Minecraft videos only. Studio's Minecraft tab, its edition filter and "Include Minecraft" go. Music, sound effects, search, the swap picker, suggestions, Jev search, `find`, the guides and Blood Studio's list leave out everything from that folder, mod-pack music too. A cue that already points to one keeps its name and plays, and "show in library" opens it under On timeline. Favourites, Core Kit and film files keep what the owner picked by hand. The files in the vault stay, and so do the `mc-…` entries in `sound-kit/core.json`. `compute_mc_peaks.py` goes: it only rebuilt a file that is finished. To bring them back, take these from the tag with `git checkout minecraft-last --`: `packages/live-studio/app/sound`, the `packages/live-studio/src/sound*` files, `scripts/sound-kit.ts`, `scripts/find.ts`, `packages/blood-studio/catalog/sources/sound.blood` and their tests; then cut the block, item and mob kinds out of `find.ts` and the placed objects out of `app/sound/scene-spatial.ts` again |
| Repository `mc-3js-videos-stack`, skill `mc-films` | Rename the skill to `films`. Rename the repository last: worktrees, links and the git remote carry the name |
| `MC_VAULT_ROOT`, `MC_VAULT_EXTERNAL`, `MC_MEDIA_HOME`, `MC_SEMANTIC_*`, `~/.cache/mc-films`, `mc-films-vault-*.zip` | Keep: they are in private env files, caches and archives. If renamed, all at once |
| Lint plugins `mc-comments`, `mc-comment-guard`, `mc-test` | Rename with the skill; every inline disable comment names them |
| Folders `packs`, `jar`, `mcasset`, `mcprep` in `pack:vault` archives | Keep until the owner has emptied them; removing the names leaves them out of new backups |
| `film-kit` attention, balance, cartoon, effort, explore, handeye, hesitate, lean, notice, overlap, posture, reach, startle, steady, steer, tremor, steps, touch | Keep: general motion math. Inside this repository only Minecraft code and tests called them; realistic films use `real-actor` |

## What no longer works

- Making, rendering or repairing a Minecraft film here: starter, player rig, toon face, blocks, items, mobs, sky, weather, particles, recipes, worlds. The tag still does it.
- `find` for blocks, items, mobs, faces, particles, biomes, recipes and Minecraft sounds; `find --license minecraft`, `--edition`; `asset pick`, `unpick` and `preview`; `bun run link`; `setup --profile`; `new-film --template`.
- Studio: Expressions, the block library, placed objects with W/E/R, the snap switch (snap is always 1/16 m and 15 degrees), the Minecraft tab, the edition filter and mod-pack music in the sound browser, Minecraft sounds in the swap picker, in search and in suggestions.
- Building `vault/mc-sound`.

For a while only: measuring new clips for the mocap catalogue. The `clip-catalog` category brings it back on a realistic body from `real-actor`. Until then new Mixamo clips are found by `real-asset shelf --type motion`, and wrong tags are corrected with `catalog_review.py --fix`.

## Numbers

4166 tracked files checked: 259 deleted, 217 edited, 3 moved, 3687 without a Minecraft link. 54,289 lines removed and 1,354 added, 1,355 of the removed ones in `bun.lock`. `bun.lock` goes from 931 to 747 package versions (184 versions, 127 names: block-model-renderer, minerender, headless-three, gl, canvas, skia-canvas, prismarine-nbt, the node-gyp chain).

## Proof

Without running the code, on the plan as it is now:

- Order steps 1 to 5 and 7 were carried out in a fresh clone: every command exited 0, and the result is the proven tree except `bun.lock`. The install of step 6 was tried on 2026-12-25: exit 0, 51 packages removed, 1,355 lines gone from `bun.lock`, and `git checkout -- bun.lock` left a clean tree. The ceilings were not tried.
- `drift` with changes planted named all of them: an edited file, two missing files, an `edit` and a `move` row without a hunk, a new `minecraft.blood`, a new Blood file with only `mob_sheet` in it, a new file that imports `mc-actor`. Its line still applied everything else.
- `links` and `leftovers` end with 0 without a reason. On the first version of this plan the same script reports 6 broken pointers and 919 words.
- Planted in a clone of the result and all reported: `minecraft-mobs.ts` and `minecraft-creeper.png` by name, `steve-rig.test.ts`, `--no-pick`, `--edition modded`, `picked.zip`, `client.jar`, `redstone`, `wearToon`, `--source gohans`, `<pack-slug>`, `steps.gameSteps()` through a namespace import, an HTML `<script src>` to a missing file.
- All 149 changed JavaScript and TypeScript files parse, except `scripts/vault.d.mts`: it holds declarations only, which Bun's parser refuses. Every changed JSON and Python file parses.
- No test has run on the sound browser changes, nor on the rewritten test in `page.test.mjs`.

**The tests below ran on the first version of the plan** (`085c85ea`, 2026-12-25, one at a time). After them 73 files changed again, so read them as history:

| Check | Before | After |
| --- | --- | --- |
| Typecheck, root | 1 error (`scripts/real-cast.ts:162`) | same error |
| Typecheck, live-studio, script-desk, camera-lab, real-film | clean | clean |
| oxlint | 1 error (`render-pipeline-wave4.test.ts:101`) | same error |
| Comment ratchet / test-guard ratchet | ok / fails on the wave4 file | same |
| `no-undef` over all code | 6 kinds | same 6 |
| Blood `catalog` check and test | ok, 16 pass | ok, 14 pass |
| Blood `server` check, `app` test | `http` package refused by Blood 0.0.22 / no output | same |
| blood-studio `bun test` | 42 pass, 2 fail (30 s limit) | 44 pass |
| film-stage | 619 pass, 3 fail | 611 pass, 6 fail (a) |
| film-kit / film-physics / film-props | 50 / 49 / 234 pass | 45 / 49 / 231 pass |
| real-actor | 849 pass | 842 pass, 6 fail (b) |
| script-desk / camera-lab | 23 / 92 pass | 23 / 92 pass |
| scripts | 907 pass, 16 fail | 868 pass, 14 fail (c) |

- (a) The 3 failures of the untouched clone (missing OpenFilm assets), plus `contact-shadow-mask`, `programs-gpu` and `sky-light-gpu`, stopped at 60 s, 60 s and with `net::ERR_ABORTED`. The removal changes no file in `packages/film-stage`, so load is the likely cause.
- (b) A cut import was still called in `vram-wave14-actors` and `vram-wave18-actors`. Fixed; both files passed afterwards.
- (c) `find.test.ts` and `sound-kit-cli.test.ts` were wrong in the plan and were fixed. `sound-raw.test.mjs` and `sheet-view.test.mjs` ran into the 30 s limit. The `new-film` and `film-bootstrap` failures are in both clones: the fixture cannot resolve `film-stage/lights-meta`.

## Still to run

In this order, one at a time, each on the tag and on the branch, before the merge. Install first (step 6). Done so far: the install, and oxlint on the tag (its one known error). `bash E:/mc-webgpu/scratch/minecraft-removal/all.sh` runs points 1 to 7, skips what is in `logs/r3/results.tsv`, and stops by itself when the owner is back.

1. oxlint, the `no-undef` run, both ratchets.
2. The five typechecks: root, live-studio, script-desk, camera-lab, real-film.
3. The sound browser: `sound-library-view`, `sound-kit-view`, `sound-kit`, `sound-kit-client`, `sound-jev-search`, `sound`, `audio-search`, `render-pipeline-wave14` of live-studio, `sound-kit-cli` of scripts.
4. The other changed live-studio tests: `page` (its rewritten test never ran), `spatial-reverb-span`, `studio-ui-ux`, `contract-cam-text`, `cli-catalog`, `help`, then the rest of the edited ones.
5. Tests of `scripts`, `real-actor`, `clip-catalog` (`python test_tools.py`), Blood `catalog`, blood-studio. `sound-raw` and `sheet-view` with a longer limit.
6. The rest of live-studio, 309 files, one by one: only 25 ever ran, on the untouched clone.
7. film-stage with the GPU lock: `contact-shadow-mask`, `programs-gpu`, `sky-light-gpu`.
8. By hand: `bun run new-film` and one still of that film; Studio's Props view with a gizmo drag; the sound browser with an old cue from `vault/mc-sound`: it plays, keeps its name, "show in library" finds it, and no list offers it.
