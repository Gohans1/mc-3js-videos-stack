# Minecraft removal

For the agent who carries out stage 2. Every file is in [minecraft-removal.json](minecraft-removal.json): `delete`, `edit` (with `cut` and `keep`) or `move` (with `to`). `removedNames` lists functions, tests, commands and headings that disappear. The plan was made against `1496d981` and applied to a clone of it. What was tested, and what was not, is at the end.

## Before you start

1. **The old Minecraft films are not on this machine. Nothing to move here.** The owner searched Desktop, the user folders, E: five levels deep and the worktrees: none of the 19 films `bun.lock` names is there (airplane-emergency-door, bee-attack-mc, bomb-under-bed, cant-sleep-at-night, cave-home, doghouse-offset-door, elon-musk-short, empty-pot, erasto-cave, girl-joined-navy, gta6-13-years, hidden-ninja, jungle-below, jungle-slime-base, north-korea-border, panopticon, speed-cushions, swim-deep-water, trapped-underground-for-3-days). `C:\Users\PC\Desktop\mc-3js-gohans\films` holds only airport-world, airtest, korea-border-world and partstest. The names remain only in `bun.lock`.
   - **On another machine that still holds one of those films, `bun install` fails for the whole repository** after the removal: `Workspace dependency "mc-actor" not found` and `block-model-renderer@catalog: not in catalog`, exit 1. A newer film counts too if its `package.json` names `mc-actor`, `mc-assets` or `block-model-renderer`. Move that folder out on the same drive (a film holds links into the vault and into the repository; copying then deleting can copy gigabytes of vault or delete the vault through a link), or keep that machine on the tag of step 1.
   - Those films do not run after the removal. The tag of step 1 still runs them.
   - `C:\Users\PC\Desktop\mc-3js-videos-stack\films` is Jeff's: do not edit, move or delete it.
2. The techniques under "Write again first" exist in `templates/real-film/lab`.
3. **The owner's instruction (2026-12-27):** delete the Minecraft code when the port is done and keep the sounds. The deletion is its own branch, after Blood, not earlier, and is never pushed. The rows under "The owner decides" are recommendations; without an answer, keep.
4. **The other 26 films use nothing that is going.** The owner grepped `.ts`, `.json` and `.mjs` in `C:\Users\PC\Desktop\mc-3js-gohans\films` (`node_modules`, `assets` and `.studio` left out) for the removed names (`mc-actor`, `mc-assets`, `film-kit-demo`, `block-model-renderer`, `minerender`, `film-kit/mcmotion`, `clip-catalog/catalog`, `SPOT`, `"template": "film"`, `"placed"`, `placed.json`, `picks.json`, `templates/film`, `scripts/mc/`, `scripts/link`, `bun run link`, `asset pick`): 0 files hit. The 26 films are not in that folder either. No agent opens a film.

## Where to work

In a new, clean worktree on a new branch, with nothing else in it. `films/` is ignored by Git, so this worktree has none, and it does not need them.

Four checkouts hold `films/`: `C:\Users\PC\Desktop\mc-3js-videos-stack` (Jeff's; do not edit, move or delete anything in its `films/`), `C:\Users\PC\Desktop\mc-3js-gohans` (only airport-world, airtest, korea-border-world, partstest), and the worktrees `t3-338cbe5f-…` and `t3-48e709fa-…`. Do not write in any of them. `vault/` and the vaults on E: stay untouched, whatever a step says.

## Order

One commit per step. A step succeeded when the command's exit code is 0 **and** `git status --short` shows what the step says, nothing else. The way back while you are on this branch: `git reset --hard <commit of the step before>` in this worktree only. After a merge: `git revert -m 1 <merge>`, never a reset.

1. **Tag.** `git tag minecraft-last` on the commit you start from, in the new worktree. Way back: `git tag -d minecraft-last`.
2. **Compare.** `python docs/port/minecraft-removal-check.py drift` lists planned files that vanished or changed since the plan (delete rows too), and new or changed files without a row that hold a Minecraft word, in their text or their name. Read every CHANGED `delete` row: something realistic may have moved in. Update the JSON for GONE and NO ROW (or give the word a reason in the script, if it is right as it stands), commit, and run `drift` again. Way back: reset.
3. **Edit.** `drift` ends with a ready `git apply --index` line. It leaves out each file that the patch no longer fits; without that, one bad file makes Git refuse the whole patch. Run the line, then do the files under "by hand" from their rows. They include every row that has no hunk in the patch, such as one you added in step 2. A `move` row done by hand starts with `git mv <path> <to>`, then the edit: left under its old name, step 4 deletes it. For code that is now Blood, cut the features the row names, not the old lines. Way back: reset.
4. **Delete.** Never with a file manager or `rm`: only what Git tracks.
   ```sh
   python -c "import json;print(*[r['path'] for r in json.load(open('docs/port/minecraft-removal.json',encoding='utf-8'))['rows'] if r['action']!='edit' and not r['path'].endswith('.gitignore')],sep='\n')" | tr -d '\r' | git --literal-pathspecs rm -q --ignore-unmatch --pathspec-from-file=-
   ```
   `git status --short` shows only `D` lines: 253 while no row is GONE. Way back: reset.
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
   python docs/port/minecraft-removal-check.py leftovers minecraft-last
   ```
   `links` compares with the tag, so it shows only what the removal broke. A reason in the script covers one phrase, never a file or folder, except the six files in `SOUND_ONLY`, which must be the same as at the tag. Fix the hit; add a reason only if the phrase is right as it stands.
8. **Test** the hand checks under "Still to run". The automated checks and tests ran on 2026-12-27 (see Proof). Oxlint needs a run with only `no-undef` switched on, on the tag and on the branch: no typecheck covers the test files, so a cut import whose name is still used shows up nowhere else.
9. **Clean up.** Delete this file, the JSON, the patch, its `.gitattributes` line and the check script. Way back: reset.
10. **Ask the owner for one moment** for the merge, the wording and the lock. Name the checkout the owner names for the lock; never write in `C:\Users\PC\Desktop\mc-3js-videos-stack\films` (Jeff's). Until the lock is renewed, a frozen install fails.
11. **Merge, wording, `bun.lock`.**
    - Merge the branch.
    - The owner puts the section "From minecraft-removal" of [agents-md-proposals.md](agents-md-proposals.md) into `AGENTS.md` and `HUMAN.md`. No agent edits those two. Until then every agent still reads about `mc-actor` and `new-film --template film`, and `leftovers` excuses it.
    - `bun.lock` lists the workspaces under `films/`, so it is renewed only in the checkout the owner names, then committed. Never in Jeff's `films/`.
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
| Kind `mc`, `--edition`, `setup:mc-sound`, `mc-sound-packs.json`, the Minecraft tab | The Minecraft sounds. They stay whole, see "The owner decides" |
| `scripts/vault-assets.json`, `vault/jar/client.jar` | Now only for the sounds: the build reads the game version and its file list from the first, and the English subtitles (`en_us.json`) from the second. `setup:vault` keeps fetching the jar |
| `film-kit/steps` | Stays whole. `gameSteps`, `stepSounds`, `BLOCK_SOUND`, `LAYERED` and `SOUND_TYPE` choose a sound by the name of the surface; the file imports only `./hash` |
| `mc-comments`, `mc-test`, `mc-films`, `MC_*` | Names only |
| "voxel" | Smoke, fluids, tree shading, SDF |

## The owner decides

| Question | Answer in the plan |
| --- | --- |
| When and where the removal happens | **Decided on 2026-12-27: when the port is done, on its own branch, after Blood, not earlier, never pushed.** The Minecraft sounds stay |
| The 19 Minecraft films / the other 26 films | **Answered on 2026-12-27:** the 19 are not on this machine (only in `bun.lock`); another machine that holds one breaks `bun install` until it moves it out. The 26 in `mc-3js-gohans/films` have 0 hits for the removed names. `mc-3js-videos-stack/films` is Jeff's: do not touch |
| Minecraft game sounds and mod-pack sounds (`vault/mc-sound`) | **Decided on 2026-12-25: they stay, exactly as today**: the files, building and restoring them, Studio's Minecraft tab with its edition filter, "Include Minecraft", mod-pack music, search, the swap picker, suggestions, Jev search, `find` with `--edition` and `--license`, `sound-kit`, Blood Studio's list and the guides. Every licence line and label stays too. The files that hold nothing else have no row. In shared files only the blocks, items, mobs and placed objects are cut |
| Repository `mc-3js-videos-stack`, skill `mc-films` | Rename the skill to `films`. Rename the repository last: worktrees, links and the git remote carry the name |
| `MC_VAULT_ROOT`, `MC_VAULT_EXTERNAL`, `MC_MEDIA_HOME`, `MC_SEMANTIC_*`, `~/.cache/mc-films`, `mc-films-vault-*.zip` | Keep: they are in private env files, caches and archives. If renamed, all at once |
| Lint plugins `mc-comments`, `mc-comment-guard`, `mc-test` | Rename with the skill; every inline disable comment names them |
| Folders `packs`, `jar`, `mcasset`, `mcprep` in `pack:vault` archives | Keep until the owner has emptied them; removing the names leaves them out of new backups |
| `film-kit` attention, balance, cartoon, effort, explore, handeye, hesitate, lean, notice, overlap, posture, reach, startle, steady, steer, tremor, steps, touch | Keep: general motion math. Inside this repository only Minecraft code and tests called them; realistic films use `real-actor` |

## What no longer works

- Making, rendering or repairing a Minecraft film here: starter, player rig, toon face, blocks, items, mobs, sky, weather, particles, recipes, worlds. The tag still does it.
- `find` for blocks, items, mobs, faces, particles, biomes and recipes, with `--variants` and `--broken`; `asset pick`, `unpick` and `preview`; `bun run link`; `setup --profile`; `new-film --template`.
- Studio: Expressions, the block library, placed objects with W/E/R, the snap switch (snap is always 1/16 m and 15 degrees).
- A sound that follows a placed block, item or mob by its name (`spatial.target`). It can still follow an actor, a prop, a scene anchor or a fixed point. An old cue whose object is gone still loads, but without `spatial.at` the mix and the export stop with an error that names it: set `spatial.at`.
- `slim_jar.mjs` and `client_assets.zip`: only pictures came from there.

Changed for the Minecraft sounds: `setup:check` names a missing `vault/mc-sound` as a warning that does not block. It was an item of the `minecraft` profile, which goes. `bun run setup` runs `setup:vault` every time, as the bare command did; the `real-film` profile, which skipped it, goes. `setup:vault` is the command to name for these sounds: it fetches the game jar with the subtitle texts, `setup:mc-sound` alone does not and now says so. Studio's command panel reads the pack names for `find --source` from `scripts/mc-sound-packs.json`, no longer from the jars in `vault/packs`.

For a while only: measuring new clips for the mocap catalogue. The `clip-catalog` category brings it back on a realistic body from `real-actor`. Until then new Mixamo clips are found by `real-asset shelf --type motion`, and wrong tags are corrected with `catalog_review.py --fix`.

## Numbers

4166 tracked files checked: 253 deleted, 185 edited, 3 moved, 3725 without a Minecraft link or kept as they are. 50,254 lines removed and 1,155 added, 1,355 of the removed ones in `bun.lock`. `bun.lock` goes from 931 to 747 package versions (184 versions, 127 names: block-model-renderer, minerender, headless-three, gl, canvas, skia-canvas, prismarine-nbt, the node-gyp chain).

## Proof

Without running the code, on the plan as it is now:

- The patch and the `delete` and `move` rows, applied to `1496d981` in a separate Git index, give the proven tree except `bun.lock`.
- `links` and `leftovers` end with 0 without a reason on that tree. In `leftovers`, six files that are only about the sounds are excused as a whole while they are the same as at the tag (`SOUND_ONLY` in the script); every other reason covers one phrase.
- Planted in that tree and all reported: `minecraft-mobs.ts` and `minecraft-creeper.png` by name, `steve-rig.test.ts`, `--no-pick`, `edition: "modded"`, `picked.zip`, `client.jar`, `redstone`, `wearToon`, `--source gohans`, `<pack-slug>`, `--kind block`, a line about Minecraft blocks and `"mob"` in `find.ts`, "Vanilla blocks" in `app/sound/groups.ts`, `touch.SPOT` through a namespace import, an HTML `<script src>` to a missing file. After the review also: a changed `mc-sound-packs.json`, and a line about Minecraft blocks in `build_mc_sound_vault.mjs` and in the sound guide.
- All 121 changed JavaScript and TypeScript files parse, except `scripts/vault.d.mts`: it holds declarations only, which Bun's parser refuses. Every changed JSON and Python file parses.

After the plan branch merged `blood-port` (c1d12fbe, commit f4e58be1), `drift` reports 23 changed planned files, 2 gone and 24 new files or lines to give a row or a reason: the Blood port's own files (`blood/`, `workspace.blood`, `install-later/`, shared docs). Step 2 refreshes them before the patch is applied; the patch still applies to `1496d981`.

Tests on the plan as it is now (2026-12-27, one at a time, before and after on clones of `1496d981`; `bash E:/mc-webgpu/scratch/minecraft-removal/all.sh`):

- All 612 checks and test files ran on both sides (611 files; `scripts/test/asset-global-prop.test.mjs` is new, so it has no before row). 586 pass on both, 21 fail on both with the same failure, 2 that failed before now pass (`page.test.mjs` after its rewrite, `new-film-ratio.test.mjs` without `--template film`), and 1 was fixed in the plan (`render-bench-run.test.mjs`, see below).
- The 21 failures on both sides are the same as before the removal: the OpenFilm asset fixtures (`bridge-collab`, `collaboration`, `doc-collab-isolation`, `events`, `history`, `openfilm-preview`, `openfilm`, `timeline-client`, `render-pipeline-wave8`), the missing `film-stage/lights-meta` fixture (`film-bootstrap`, `fresh-machine-setup`), `asset`, `deliver`, `media-ocr`, `sheet-qc-sound-fixes`, `voice-fixes`, `cli-catalog`, and the known `render-pipeline-wave4` error in oxlint and test-guard.
- Checks: oxlint has the same 1 error and the same 21 warnings on both sides; `no-undef` the same 6 kinds; the comment ratchet passes on both (151 tokens, 77 files after); test-guard fails only on the known `render-pipeline-wave4` error; the five typechecks are clean except the same root error (`scripts/real-cast.ts:162`).
- Sounds: all sound tests pass on both sides (`sound-library-view`, `sound-kit-view`, `sound-kit`, `sound-kit-client`, `sound-jev-search`, `sound`, `audio-search`, `render-pipeline-wave14`, `cli-runtime`, `alive7`, `mc-sound-vault`, `sound-zip`, `sound-kit-cli`, `find`, `find-dual`, `dual-eval`, `openfilm-search`, `semantic`, `vram-wave11/12/19-scripts`, `comments.test.mjs`).
- blood-studio tests, `clip-catalog` (`python test_tools.py`), `spatial-audio-py`, and the three film-stage GPU tests (`contact-shadow-mask`, `programs-gpu`, `sky-light-gpu`, with the GPU lock) pass on both sides. Blood `catalog` and `app` were not rerun: `workspace.blood` pins Blood 0.0.19, which the installed Blood refuses; the first-version results are in the history table below.
- Found by these tests and fixed in the plan: `keys.ts` keeps the base key for the objects lane (`edit === "objects"`), `page.test.mjs` trimmed from 501 to 500 lines, the comment in `setup_vault.mjs` removed (it broke `mc-comments(no-comments)` and the comment ratchet), unused imports and functions removed from `find.test.ts`, `vram-wave10-scripts.test.ts`, `vram-wave14-actors.test.ts` and `vram-wave18-actors.test.ts`, `state-machines.test.mjs` and `timeline-speed-ui.test.ts` edited to drop the removed object selection, and `render-bench-run.test.mjs` lowered its CPU floor from 0.5 to 0.3: the removal shrinks the modules the fake bench loads, so the same work measures 0.47 CPU s instead of about 0.55.

On the plan before the owner kept the sounds, and not repeated since:

- Order steps 1 to 5 and 7 in a fresh clone: every command exited 0. The install of step 6 on 2026-12-25: exit 0, 51 packages removed, 1,355 lines gone from `bun.lock`, and `git checkout -- bun.lock` left a clean tree. No dependency changed since. The ceilings were not tried.
- `drift` with changes planted named all of them: an edited file, two missing files, an `edit` and a `move` row without a hunk, a new `minecraft.blood`, a new Blood file with only `mob_sheet` in it, a new file that imports `mc-actor`. Its line still applied everything else.

**The tests below ran on the first version of the plan** (`085c85ea`, 2026-12-25, one at a time). Many files changed after them, so read them as history:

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

By hand, after the merge (point 8 of the order): `bun run new-film` and one still of that film; Studio's Props view with a gizmo drag; the sound browser: the Minecraft tab lists, filters by edition and plays, "Include Minecraft" adds them, a cue from `vault/mc-sound` keeps its name and "show in library" finds it; `bun run find cave --kind mc/horror --edition vanilla` and `--show` with the licence line; Blood Studio's list; `bun run setup:check` with and without `vault/mc-sound`.
