# Blood port status

The orchestrator updates this after every change. Branches are merged into `blood-port` after the orchestrator's own check (solo mode). The WebGPU board is `docs/port/webgpu/STATUS.md` on the `webgpu-port` branch.

**2026-12-27 14:47 — solo mode (owner's order):** one orchestrator alone owns the whole 3js project (Blood + WebGPU), running Opus 5.6 medium. No delegates, new threads or reviewers; one subagent (Opus 5.6, medium) only for Blood and Bloodshot issue drafts. Before each merge the orchestrator reads the whole diff as a stranger, runs check, lint and tests, compares with the original, tries the real program, and writes what it checked, the numbers and what it could not check.

**2026-12-27, the owner on Live Studio:** the full Live Studio is not ported; it stays as it is and must keep working (live-render, live-server, live-ui, live-checks, live-studio-spec, studio-rooms are out of scope, ledger `keep`). Live Studio Lite goes into Blood Studio (live-lite, studio-films) right after blood-studio, with every function, on the phone too. Everything else is still Blood and WebGPU (WGSL, TSL).

**2026-12-26, split in two:** the owner is sure about Blood and unsure about WebGPU, so each has its own branch and pull request; Blood comes first. See "Two separate scopes" and "The finished video does not change" in the charter. The survey notes, realism guides and picture work that were on the shared branch moved to `webgpu-port`.

Limits: one orchestrator (Opus 5.6 medium) and the one issue subagent. RAM is the real limit: check free RAM before a heavy step, only above 4 GB.

**Heavy work:** one job at a time on the whole computer, through the queue in `E:/mc-webgpu/scratch/owner/`; the rules are in the charter. Since 2026-12-26 it is first come, first served; before, a step could wait 79 minutes while others passed it. Start run scripts detached: a background command of an agent ends after two hours. Blood jobs go before WebGPU jobs. `C:/Users/PC/AppData/Local/ultimate-work/alone.txt` is kept by the owner to yield the computer to Jeff and updates itself; never edit or delete it. Heavy work always goes through the shared queue, which does the yielding; nobody runs heavy work outside the queue.

**Bloodshot trial stopped (2026-12-27):** the owner dropped the comparison renders; no Bloodshot trial runs. Everyone works normally.

**Order of heavy jobs:** Blood first, one branch at a time: blood-studio, Lite inside Blood Studio (both first since the owner's words of 2026-12-27 on the one app), scripts-ops, clip-catalog, the rest of scripts-find, skills/docs, third-party. WebGPU after, or in gaps when Blood waits: golden, gpu-core, light-truth, shader-skill, then the rest.

## Still missing (owner's list, 2026-12-27)

Blood:
- Blood Studio: merged. Owed: the speed numbers, pictures to the owner, its helper programs in Blood.
- Lite inside Blood Studio: merged. Owed: a faster first start of the native video.
- Then in this order: scripts-ops (last check running), the rest of scripts-find, clip-catalog, the helper programs of Blood Studio.
- Blood and Bloodshot issues of the friction pages: checked and posted by the one subagent, by the rules in the charter.
- Skills and docs, third-party notices, then the Minecraft removal (sounds stay), then the pull request: last. Push and pull request wait for the owner.

WebGPU (details on its board): three.js still 0.187.0 on the branch, `light-truth` not run, about 124 files with old GLSL, most items from the reference repositories not done.

## Categories

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| blood-core | done: all 22 steps passed at 06683eb2, 179 of 179 Blood tests, 96 of 97 skills cases (one differs on purpose). `mc ci` cannot pass yet: the original has the same two faults (`render-pipeline-wave4.test.ts:101`, `scripts/real-cast.ts:162`) | passed: round 1: 7 and 12; round 2: seat A 2, seat B 4; round 3: seat B 1 | yes (d1857fae) |
| Blood 0.0.23 and the `picture` ledger rows | merged at ca21b6d9 on 2026-12-26 15:43 with only the small tests run (`ledger` and `mc` 15 of 15 each, lint clean, ledger check ok). All 29 steps passed on the merged state on 2026-12-26 20:11, with a first start on an empty package cache in 116 s (573a34eb). Cold builds take twice as long as on 0.0.22, builds after an edit the same. Every worker, once: merge blood-port, delete `dist/bin/mc.exe` and `.blood`, `.\mc.cmd blood build` through the queue, always `mc blood`, `webgpu` rows to `picture`; inside `job.ps1` set `BLOOD_CACHE_DIR` back to `E:\mc-webgpu\toolchain\cache` | round 1: 3, round 2: 3, round 3: 1; all fixed | yes (ca21b6d9) |
| film-physics, film-kit | no code changes in this branch: films call all of it from their own page or bake script, so it stays TypeScript with a written reason for each file. The Blood cue command worked (400 random tracks as the original) but would have been a second copy of `audio.ts`, which films import; it is on `keep/physics-cues`. The faster helpers and a fix that shows the real error when Rapier traps are on `keep/film-kit-reuse`, for `webgpu-port` | round 1: seat A 3, seat B 4; nothing of the reviewed code is left, so no round 2; the orchestrator checked that the two packages equal the original | yes, ledger only |
| scripts-find | 273537b7: `find`, `assets:semantic`, `eval:find`, `fetch:openfilm` in Blood; `find` 330 of 330 answers equal, 1,265 to 452 ms with 10,334 sounds. 39 rows wait for other categories. After 18:00: `E:/mc-webgpu/scratch/scripts-find/run/evening1.sh`, the full OpenFilm import (sound conversion was slower than the original), `cli-catalog.test.mjs`. Reviewers look closely at: old kit stars no longer taken over, a film's own `.env` no longer read | seat A 2, finished (keys in the root `.env.local` do not reach Jev, a film's own licence note is ignored; old stars are safe, 6,512 converted sounds the same size and the 1,883 hashed ones identical); both fixed at 29894cb1 with tests on 0.0.22, 0.0.23 merged in; the test for the locked index has not passed yet. Evening: clean build, ledger check, tests, 330 comparisons, the checks of the Script Desk removal (`cli-catalog` likely fails for five `earshot` commands, not ours), OpenFilm timing. Then seat B. 2026-12-27: merged blood-port fffae6f3, clean build 0.0.23 done, ledger row fixed be22efc8; check/lint/tests/parity/OpenFilm import done; seat B round 1 PASS with 2 blockers (R1 film .env, R2 eval:find --max-requests), fixed in ed71c5e9; seat B round 2 PASS 0 blockers | yes (d0a01646) |
| script-desk | **deleted for good by the owner on 2026-12-26** (he uses Notion). Nothing of the app is kept. Its general libraries (`sqlite`, `dom`, `browser`, `js/text`, page build) are on `keep/blood-web-libs`, not built in that combination; copy what a category needs. Still on the disk until after 18:00: `E:/mc-webgpu/scratch/script-desk` and the worktree `t3-d0e8dc03-147fc7b1e61e9207`; delete both with `cmd /c rd /s /q` (they hold links, which `rd` does not follow), then `git worktree prune` | - | removed |
| blood-studio | merged 2026-12-27 17:26 (t3/blood-studio-visual-overhaul). Checked on the merged source: `mc blood check` clean, tests of app, catalog, server, cli, protocol, alive, studio_sound, desktop, camera_lab, mc and ledger all pass, 60 TypeScript tests, lint 0, web and native builds, every screen looked at (light, 200% zoom, 320 and 360 px, dead server, two versions of a note). **Not measured yet:** speed (`run/run-all.ps1` waits for 20 quiet minutes). Not checkable here: `bake-dances` (its motion file is missing on this computer). Known: a folder opened by address can lie below the visible part of the sidebar (Blood has no command for it). 41 ledger rows left: `tools`, `perf` and the build and fixture programs of `viewer` are still TypeScript; they go to Blood after Lite. | self-check of the whole diff and the `better-*` skills, 2026-12-27; found and fixed: a slider without a name, a full-screen button cut off on phones, one card per row at 360 px | yes |
| live-studio-spec | **out of scope** (owner, 2026-12-27: Live Studio stays as it is). The recordings of Lite in it (`lite-*`, `ui-lite-*`) are used by studio-films. Kept on `t3/live-studio-spec-tests` (4c2f6448), not merged; its background scripts are stopped | - | - |
| issue-writer | from 2026-12-27 the one subagent, called after each finished category; rules in the charter. 741dda7c: 22 drafts; the first nine are true on 0.0.23; then the second group, six new drafts, and faults of Bloodshot (`E:/mc-webgpu/bloodshot-trial/FAULTS.md`). Since 2026-12-27 15:00 the owner lets checked drafts be posted without his approval, by the rules in the charter | the first 19 passed in round 3 (seat A 1, seat B 0); the six new ones and all Bloodshot drafts need one more careful reading | - |
| scripts-assets | **merged** 2026-12-28 (`t3/scripts-assets`): `real-asset`, `real-cast` and `baku` in Blood. Checked: whole diff read; type check clean on the merged source; 786 package tests; ledger check ok; paired runs real-asset 89 the same and 4 explained, real-cast 47 and 5, baku 37 and 7, a second set of 67 with 45 the same and 22 explained; `git diff` of the picture layer empty. Old bun tests on the merged source, with Bun's 5 s limit in place of the usual 30 s: 688 pass, 10 fail: 3 fail on the original too, 1 (`setup --vault-zip`) is fixed in scripts-ops, 6 ran out of the 5 s or right after one that did; they run again with scripts-ops. The one lint error (`render-pipeline-wave4.test.ts`) is in the original | self-check, whole diff | yes |
| scripts-sound | started 2026-12-26 20:20 on `t3/scripts-sound`, on top of `t3/scripts-find`; common brief `E:/mc-webgpu/scratch/owner/briefs/scripts-common.md`; takes the point tracker and the camera pose fit, see `bloodshot-parts.md`. 2026-12-27: `mc blood check` passed, 17/17 package tests, paired proof same bytes/samples, 11/11 old test files pass; round 1 both seats failed (A 7 blockers incl. 1 Critical, B 6 blockers), all 13 fixed in commits up to 4a0b1f3c; round 2 seat A PASS 0 blockers; seat B round 2 could not run (DeepSeek allowance opens 18:40 UTC) | yes (b2bbc80e) |
| scripts-ops | started 2026-12-26 20:20 on `t3/scripts-ops`, on top of `t3/scripts-find`; common brief `E:/mc-webgpu/scratch/owner/briefs/scripts-common.md`. 2026-12-27: `mc blood check` passed; 7 package tests pass, others fail partly (need node_modules + real bugs), commit 94a5d7f9; build.sh stopped to yield to Jeff SCP | self-check | - |
| clip-catalog | must still measure new clips after the Minecraft removal, on a realistic body from `real-actor` | - | - |
| shader-tool | **merged** 2026-12-28 (`t3/port-shader-skill-commands`): the shader skill's commands in Blood, its GLSL untouched. Checked: type check 57 refusals to 0; tests shader 8, films_commands 4, py 25, mc 15, skills 12, 14 old bun tests; paired runs: 68 command lines the same and 4 with a better message on purpose, bundle and check 134 the same, 30 of 30 single-shader pages identical, marsh 404 of 404 seeds the same bytes, bakes within 3.4e-13, 6 scenes with 0 different pixels, looked at. Pairing found three real faults, all fixed (the marsh origin, a doubled angle in `jacobi`, the strides of `bvh`). 4 to 5 times faster. `bake-leaf --nu/--nv` now refuses what is no multiple of 8. Left for scripts-ops: `scripts/setup_optics.ts` still writes the old names in the index | self-check, whole diff | yes |
| camera-lab interface, server and tools | **no app of its own** (owner, 2026-12-27). Its functions are in the viewer of Blood Studio (framing guides, the shot as JSON, props inside a set, free flight, tools for agents); `sync-assets` and `bake-dances` are Blood; the React page, its server and its start script are removed. The earlier Blood version of the page is kept on `keep/camera-lab-app` | self-check | yes, with blood-studio |
| studio-films, live-lite (Live Studio Lite inside Blood Studio) | **merged** 2026-12-28 (`t3/studio-films`); plan and record in `studio-films.md`. Lite is gone; `bun run studio:lite` opens Blood Studio on the film. Checked: 1,056 answers of the server and notes files the same as Lite, 0 different; tests of room, app, films, server, desktop, studio_lite, notes, ink, films_commands, ledger and mc pass; phone, light colours and the native window looked at; a note survives a film whose disk is away, a dead server, a locked file, a full browser store and two writers. The full Live Studio was started on a new film and shows it; its audio tests pass, and its failing tests are those that fail in the original. Speed, medians of 7 (Lite, Blood Studio): first frame in a browser just started 812 and 1,098 ms, again 117 and 162 ms, note on the disk 116 and 153 ms, main thread while playing 6 and 14 %, page memory 5.8 and 1.7 MB. **Slower than Lite** in a browser just started, because it first starts the graphics card. In the native window the video shows after 4 to 9 s with a new profile. Not tried by hand in the native window: choosing files, download, answer fields, adding folders, 125 to 150 % scale (all tried on the web) | self-check of the whole diff, 2026-12-27 and 28 | yes |
| studio-rooms (the full Live Studio inside Blood Studio) | **out of scope** (owner, 2026-12-27) | - | - |
| Live Studio: render pipeline, server and CLI, pages, checks | **out of scope** (owner, 2026-12-27: left as it is). Ledger `keep` | - | - |
| skills and docs | last | - | - |
| third-party notices | last | - | - |

## Merges into `blood-port` (solo mode, 2026-12-27)

Merged: `t3/scripts-assets` (2026-12-28), `t3/scripts-find` (d0a01646), `t3/scripts-sound` (b2bbc80e; self-check done 2026-12-28: all of it read again, 21 package tests and 21 old test files pass, 56 outputs of the paired run have the same bytes, the 61 differences are program names in messages and how ffmpeg is called; 33 lint notes on style stay), `t3/blood-studio-visual-overhaul` (2026-12-27).

Solo order, one branch finished before the next:
- `t3/scripts-assets`: type check clean, whole diff read; the last paired runs are going.
- `t3/scripts-ops`: all of its work is in; the full check is running.
- rest of scripts-find (38 ledger rows for other categories), clip-catalog, skills/docs, third-party.
- `t3/plan-minecraft-removal`: separate branch on top of Blood, done last, no push.
- `t3/live-studio-spec-tests`: not merged, kept at 4c2f6448; its recordings of Lite serve studio-films.
- `t3/blood-windows-port-prep`: `blood-issues/` drafts; the branch stays local, the drafts are posted by the rules in the charter.

2026-12-28, after the merges: the old bun tests were run on this branch and on the original. The original fails 7 of the same files (tighten FIX-53, asset heard seconds, deliver loudness, init dry run, new-film ports and copies, reference sidebyside). Of what only failed here, one was a real fault (a child's words were lost when its time was up, so the voice aligner could not say why; fixed in `lib/proc`), five were tests of the old programs (rewritten), two wait for scripts-assets, one for scripts-ops.

Drive E: 2026-12-28, about 9 GB of own builds and temp files deleted, 9.8 to 19 GB free.

A merged branch loses its worktree at once (the branch stays). Below 15 GB free on C: clean up before heavy work.

## Before the pull request

1. Take in `origin/master`.
2. `git diff master` on the picture layer is empty; three.js is still 0.187.0.
3. One film made from `templates/real-film`, rendered by the old and the new programs: same frames, same sound.
4. The ledger has no row left to do; `mc ci` passes, or fails only where the original does.
5. The script that rewrites old command lines in the films' `package.json` works on copies of films from before the port, and those films then open and render as before.
6. Remove `docs/port`, after moving what later agents need (the Blood guide) into the lasting docs.
7. Show the owner the pull request text. Push only after the owner says so. Push and open it as Gohans1, through `C:/Users/PC/AppData/Local/ultimate-work/as-gohans.sh` (read its head); plain `git` and `gh` on this computer are somebody else's account.

The Minecraft removal is a pull request of its own, on top of Blood, and is not done earlier than Blood: plan on t3/plan-minecraft-removal (147c789c: 253 delete, 185 edit, 3 move, all sounds stay; tests `all.sh` run 2026-12-27, 0 new errors; not pushed). The owner answered on 2026-12-27: the 19 Minecraft films named in `bun.lock` are not on this machine (searched Desktop, user folders, E: five deep, worktrees; `C:/Users/PC/Desktop/mc-3js-gohans/films` has only airport-world, airtest, korea-border-world, partstest) — nothing to move here; another machine that keeps those films will break `bun install` after the removal. The old names grepped in `mc-3js-gohans/films` (.ts/.json/.mjs, without node_modules, assets, .studio) had 0 hits; the other 26 films are not there either. `C:/Users/PC/Desktop/mc-3js-videos-stack/films` belongs to Jeff: never edit, move or delete it. Technique demos in `templates/film/lab` are first written again for `templates/real-film/lab`.

## 3D work written in Blood, found 2026-12-25

Read only from their README files, nothing run; all created after 21 December 2026.

- `anomalyco/bloodshot` (MIT, 0.1.x, by the makers of Blood, public since 2026-12-25): a whole film studio in code with a path tracer. The owner asked for a trial on 2026-12-26: one scene against three.js, in `E:/mc-webgpu/bloodshot-trial`, nothing of it in this repository. On Windows it does not use RTX hardware yet (its issue 62). If it wins, the size of `webgpu-port` is put to the owner again. Apart from the picture, its sound, checking and editing parts are judged in `docs/port/bloodshot-parts.md` (reviewed, 3 blockers, corrected): the point tracker and the camera pose fit go to scripts-sound, the flash scanner later to the checks as a report only.
- `tuancookiez-hub/bloodyframes` (MIT, Windows first): videos from code with simple 3D scenes; its 3D drawing is C. Worth reading for the Live Studio render pipeline and sound.
- `juanpimg/blood.3d`, `spacemandev-git/bones-games-engine`, `Joseluk/bgpu`: drawing libraries; notes on the `webgpu-port` branch.

## Open points

- FFmpeg misses a peak in the last samples of a file, so a film that ends on a hard loud cut can pass the -1.5 dBTP limit and still be above it. Kept as it is for the port, because the numbers must stay; decide afterwards.
- About 60 local films in the owner's `donkey-film` checkout are untracked and built on an older package layout.
- The running review links and Live Studio on 4377 are not ours: leave them.
- `E:\mc-webgpu\films-legacy` is a backup of text sources made 2026-12-25. No more copies: the owner said to leave unrelated projects alone.
