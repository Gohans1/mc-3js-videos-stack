# Blood port status

The orchestrator updates this after every change. Child threads branch from `blood-port` and are merged into it after review. The WebGPU board is `docs/port/webgpu/STATUS.md` on the `webgpu-port` branch.

**2026-12-26, split in two:** the owner is sure about Blood and unsure about WebGPU, so each has its own branch and pull request; Blood comes first. See "Two separate scopes" and "The finished video does not change" in the charter. The survey notes, realism guides and picture work that were on the shared branch moved to `webgpu-port`.

Limits: 15 agents at once, all opencode DeepSeek V4.1 Flash 1214 (orchestrator max, workers low), at most four in the quiet hours. RAM is the real limit: read free RAM in one step and start agents in the next, only above 4 GB.

**Heavy work:** one job at a time on the whole computer, through the queue in `E:/mc-webgpu/scratch/owner/`; the rules are in the charter. Since 2026-12-26 it is first come, first served; before, a step could wait 79 minutes while others passed it. Start run scripts detached: a background command of an agent ends after two hours. Blood jobs go before WebGPU jobs. `C:/Users/PC/AppData/Local/ultimate-work/alone.txt` is kept by the owner to yield the computer to Jeff and updates itself; never edit or delete it. Heavy work always goes through the shared queue, which does the yielding; nobody runs heavy work outside the queue.

**Bloodshot trial stopped (2026-12-27):** the owner dropped the comparison renders; no Bloodshot trial runs. Everyone works normally.

**Order of heavy jobs:** 1 Blood 0.0.23; 2 film-physics, scripts-find as they finish; 3 blood-studio; 4 live-studio-spec (5 to 9 hours, resumable); 5 the later categories; WebGPU jobs fill every gap in which no Blood job is ready.

## Categories

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| blood-core | done: all 22 steps passed at 06683eb2, 179 of 179 Blood tests, 96 of 97 skills cases (one differs on purpose). `mc ci` cannot pass yet: the original has the same two faults (`render-pipeline-wave4.test.ts:101`, `scripts/real-cast.ts:162`) | passed: round 1: 7 and 12; round 2: seat A 2, seat B 4; round 3: seat B 1 | yes (d1857fae) |
| Blood 0.0.23 and the `picture` ledger rows | merged at ca21b6d9 on 2026-12-26 15:43 with only the small tests run (`ledger` and `mc` 15 of 15 each, lint clean, ledger check ok). All 29 steps passed on the merged state on 2026-12-26 20:11, with a first start on an empty package cache in 116 s (573a34eb). Cold builds take twice as long as on 0.0.22, builds after an edit the same. Every worker, once: merge blood-port, delete `dist/bin/mc.exe` and `.blood`, `.\mc.cmd blood build` through the queue, always `mc blood`, `webgpu` rows to `picture`; inside `job.ps1` set `BLOOD_CACHE_DIR` back to `E:\mc-webgpu\toolchain\cache` | round 1: 3, round 2: 3, round 3: 1; all fixed | yes (ca21b6d9) |
| film-physics, film-kit | no code changes in this branch: films call all of it from their own page or bake script, so it stays TypeScript with a written reason for each file. The Blood cue command worked (400 random tracks as the original) but would have been a second copy of `audio.ts`, which films import; it is on `keep/physics-cues`. The faster helpers and a fix that shows the real error when Rapier traps are on `keep/film-kit-reuse`, for `webgpu-port` | round 1: seat A 3, seat B 4; nothing of the reviewed code is left, so no round 2; the orchestrator checked that the two packages equal the original | yes, ledger only |
| scripts-find | 273537b7: `find`, `assets:semantic`, `eval:find`, `fetch:openfilm` in Blood; `find` 330 of 330 answers equal, 1,265 to 452 ms with 10,334 sounds. 39 rows wait for other categories. After 18:00: `E:/mc-webgpu/scratch/scripts-find/run/evening1.sh`, the full OpenFilm import (sound conversion was slower than the original), `cli-catalog.test.mjs`. Reviewers look closely at: old kit stars no longer taken over, a film's own `.env` no longer read | seat A 2, finished (keys in the root `.env.local` do not reach Jev, a film's own licence note is ignored; old stars are safe, 6,512 converted sounds the same size and the 1,883 hashed ones identical); both fixed at 29894cb1 with tests on 0.0.22, 0.0.23 merged in; the test for the locked index has not passed yet. Evening: clean build, ledger check, tests, 330 comparisons, the checks of the Script Desk removal (`cli-catalog` likely fails for five `earshot` commands, not ours), OpenFilm timing. Then seat B. 2026-12-27: merged blood-port fffae6f3, clean build 0.0.23 done, ledger row fixed be22efc8; check+lint+13 package tests running; parity + OpenFilm import + seat B still to do | - |
| script-desk | **deleted for good by the owner on 2026-12-26** (he uses Notion). Nothing of the app is kept. Its general libraries (`sqlite`, `dom`, `browser`, `js/text`, page build) are on `keep/blood-web-libs`, not built in that combination; copy what a category needs. Still on the disk until after 18:00: `E:/mc-webgpu/scratch/script-desk` and the worktree `t3-d0e8dc03-147fc7b1e61e9207`; delete both with `cmd /c rd /s /q` (they hold links, which `rd` does not follow), then `git worktree prune` | - | removed |
| blood-studio | done at 2484b80f: 87 Blood and 45 TypeScript tests, lint 0, desktop builds; pictures in `E:/mc-webgpu/scratch/blood-studio/after`. Still owed: speed old against new (`run/run-all.ps1`, needs a calm evening), rows of `blood.ts` and `toolbar.ts`, a folder opened by address can lie outside the visible part of the sidebar, real Minecraft sounds never tried. After the merge its packages get a `studio_` prefix | round 1: seat A 3 (a star or note drops the Content ID warning, "Saved" shown for a note that was lost, wrong card after a search); seat B (looks) 3 (code shown in place of pictures, sounds named by number, the same thing in several folders); both fixed (7e4b1adc and later); Flexoki dark, the "dead app" libraries (`blood/lib/alive`, `alive_server`), loading on demand, guards and budgets (`perf/limits.ts`) are written at 1a76f3bb, finished at 41d120fe with all small tests passed on 0.0.22; `better-*` list comes with the final report. The native window gets sound of its own instead of an embedded browser. Decided: a room is a page of its own inside the app. Evening: `E:/mc-webgpu/scratch/blood-studio/run/run-all.ps1` (0.0.23, clean build, pictures, screens, dead-server trial, speed, size of a room). Check that `tailscale status` at the start holds up nothing on this PC. Then two fresh reviewers, who use `better-interface`. Seat C, an ordinary user, needs the running app: after 18:00. 2026-12-27: run-all.ps1 running (tools passed 03:16, check waiting); uncommitted work being committed; two fresh reviewers + seat C still to do | - |
| live-studio-spec | 1f48a4da: the proof that a finished video does not change is recorded from the original: draft, 1440p and 1080p final, stills, sound mix and poster repeat exactly (frames to the encoder, sound samples, FFmpeg arguments), both deliberate faults caught; joined spans to record again. Still 5 to 9 hours: the behaviour recordings, their replay, the version without Minecraft, inventory, timings. First place tonight: `E:/mc-webgpu/scratch/live-studio-spec/run/run-all.ps1`. 2026-12-27: run-all.ps1 running; uncommitted work being committed | two reviewers after the run | - |
| issue-writer | 741dda7c: 22 drafts; the first nine are true on 0.0.23; then the second group, six new drafts, and faults of Bloodshot (`E:/mc-webgpu/bloodshot-trial/FAULTS.md`). By order of the owner (2026-12-27) all issues stay LOCAL in `blood-issues/` and wait for the owner's approval; nothing is posted to GitHub | the first 19 passed in round 3 (seat A 1, seat B 0); the six new ones and all Bloodshot drafts need one fresh reader | - |
| scripts-assets | started 2026-12-26 20:20 on `t3/scripts-assets`, on top of `t3/scripts-find`; common brief `E:/mc-webgpu/scratch/owner/briefs/scripts-common.md`. 2026-12-27: build3.sh finished, `mc blood check` failed (1), worker fixing | two seats | - |
| scripts-sound | started 2026-12-26 20:20 on `t3/scripts-sound`, on top of `t3/scripts-find`; common brief `E:/mc-webgpu/scratch/owner/briefs/scripts-common.md`; takes the point tracker and the camera pose fit, see `bloodshot-parts.md`. 2026-12-27: `mc blood check` passed (`ok all`), package tests running (full1/full2), then build + prove.sh | two seats | - |
| scripts-ops | started 2026-12-26 20:20 on `t3/scripts-ops`, on top of `t3/scripts-find`; common brief `E:/mc-webgpu/scratch/owner/briefs/scripts-common.md`. 2026-12-27: `mc blood check` passed; 7 package tests pass, others fail partly (need node_modules + real bugs), commit 94a5d7f9; build.sh stopped to yield to Jeff SCP | two seats | - |
| clip-catalog | must still measure new clips after the Minecraft removal, on a realistic body from `real-actor` | - | - |
| shader-tool | the shader skill's commands in Blood, its GLSL untouched. Started 2026-12-27 on `t3/port-shader-skill-commands`; the WGSL version (19b31674) belongs to `webgpu-port` | two seats | - |
| camera-lab interface, server and tools | what is not picture. Started 2026-12-27 on `t3/port-camera-lab-interface` | two seats | - |
| studio-films (Live Studio Lite inside Blood Studio) | a category of its own, first of the Live Studio ones, once blood-studio is merged and the `lite-*` and `ui-lite-*` recordings exist (phone included): 35 files, see the charter. Steps: 1 every function of Lite in Blood Studio with one film, web and phone; 2 every film of a folder; 3 the native window; 4 Tailscale and several devices | two seats, one of them on a phone-sized screen and over Tailscale | - |
| studio-rooms (the full Live Studio inside Blood Studio) | after studio-films. Order: 1 editor without stage, 2 the 3D stage in a page of its own, 3 sound, camera and text tools, one room or panel at a time; each step meets the budgets before the next begins. `packages/live-studio/perf/NOTES.md` says where the time goes today | two seats, one of them only for speed and memory | - |
| Live Studio: render pipeline, server and CLI, checks | need live-studio-spec | - | - |
| skills and docs | last | - | - |
| third-party notices | last | - | - |

## Merges into `blood-port` (2026-12-27)

Nothing has been merged into `blood-port` since 2026-12-26 20:12. No branch has passed review since then. What each branch still needs:

- `t3/scripts-find` (32 ahead): seat A passed (2 blockers fixed); needs clean build 0.0.23 check/lint/tests, parity (330 find cases + semantic/assets/index/eval/fetch/cached), OpenFilm import comparison, then seat B review.
- `t3/scripts-sound` (88 ahead): `mc blood check` passed; needs full package tests (full1/full2), build, prove.sh, then two reviewer seats.
- `t3/scripts-ops` (77 ahead): `mc blood check` passed; needs remaining package tests (node_modules + real bugs), build.sh, parity, then two reviewer seats.
- `t3/scripts-assets` (52 ahead): needs `mc blood check` pass, tests, parity, then two reviewer seats.
- `t3/blood-studio-visual-overhaul` (54 ahead): needs `run-all.ps1` (speed, pictures, screens, dead-server, size), two fresh reviewers (`better-interface`), seat C (ordinary user).
- `t3/live-studio-spec-tests` (25 ahead): needs `run-all.ps1` (behaviour recordings, replay, no-Minecraft, inventory, timings), then two reviewers.
- `t3/plan-minecraft-removal` (14 ahead): plan reviews passed; tests `all.sh` ran (612 checks/files, 0 new failures), plan/patch updated (253 delete, 185 edit, 3 move, all sounds stay), `blood-port` merged (147c789c); owner answered: the 19 Minecraft films are not on this machine (only in `bun.lock`; another machine holding one breaks `bun install`), the 26 films in `mc-3js-gohans/films` have 0 hits, Jeff's `films/` untouched. Deletion waits for the port to finish, own branch, after Blood, no push.
- `t3/port-camera-lab-interface` (1 ahead): just started; needs commits, tests, two reviewers.
- `t3/port-shader-skill-commands` (0 ahead): just started; needs commits, tests, two reviewers.
- `t3/blood-windows-port-prep` (6 ahead): local `blood-issues/` drafts only; stays local, waits for the owner's approval.

## Before the pull request

1. Take in `origin/master`.
2. `git diff master` on the picture layer is empty; three.js is still 0.187.0.
3. One film made from `templates/real-film`, rendered by the old and the new programs: same frames, same sound.
4. The ledger has no row left to do; `mc ci` passes, or fails only where the original does.
5. The script that rewrites old command lines in the films' `package.json` works on copies of films from before the port, and those films then open and render as before.
6. Remove `docs/port`, after moving what later agents need (the Blood guide) into the lasting docs.
7. Show the owner the pull request text. Push only after the owner says so. Push and open it as Gohans1, through `C:/Users/PC/AppData/Local/ultimate-work/as-gohans.sh` (read its head); plain `git` and `gh` on this computer are somebody else's account.

The Minecraft removal is a pull request of its own, on top of Blood: plan on t3/plan-minecraft-removal (147c789c: 253 delete, 185 edit, 3 move, all sounds stay), both plan reviews finished, tests `all.sh` ran on 2026-12-27 (612 checks/files before and after, 0 new failures), `blood-port` merged. Owner answered on 2026-12-27: the 19 Minecraft films are not on this machine (only in `bun.lock`); on another machine that still holds one, `bun install` fails for the whole repository until it is moved out. The 26 films in `mc-3js-gohans/films` have 0 hits for the removed names. `mc-3js-videos-stack/films` is Jeff's: do not edit, move or delete. The deletion happens when the port is done, on its own branch, after Blood, not earlier, never pushed. Technique demos in `templates/film/lab` are first written again for `templates/real-film/lab`.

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
