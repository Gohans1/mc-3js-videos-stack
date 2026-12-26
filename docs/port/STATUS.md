# Blood port status

The orchestrator updates this after every change. Child threads branch from `blood-port` and are merged into it after review. The WebGPU board is `docs/port/webgpu/STATUS.md` on the `webgpu-port` branch.

**2026-12-26, split in two:** the owner is sure about Blood and unsure about WebGPU, so each has its own branch and pull request; Blood comes first. See "Two separate scopes" and "The finished video does not change" in the charter. The survey notes, realism guides and picture work that were on the shared branch moved to `webgpu-port`.

Limits: 15 agents at once, all Opus 5.6 medium, at most four in the quiet hours. RAM is the real limit: read free RAM in one step and start agents in the next, only above 4 GB. The account limit cuts every agent off after about five hours of full load: resume the same threads after the reset.

**Heavy work:** one job at a time on the whole computer, through the queue in `E:/mc-webgpu/scratch/owner/`; the rules are in the charter. Since 2026-12-26 it is first come, first served; before, a step could wait 79 minutes while others passed it. Start run scripts detached: a background command of an agent ends after two hours. Blood jobs go before WebGPU jobs.

**Order of heavy jobs:** 1 Blood 0.0.23; 2 film-physics, scripts-find as they finish; 3 blood-studio; 4 live-studio-spec (5 to 9 hours, resumable); 5 the later categories; WebGPU jobs fill every gap in which no Blood job is ready.

## Categories

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| blood-core | done: all 22 steps passed at 06683eb2, 179 of 179 Blood tests, 96 of 97 skills cases (one differs on purpose). `mc ci` cannot pass yet: the original has the same two faults (`render-pipeline-wave4.test.ts:101`, `scripts/real-cast.ts:162`) | passed: round 1: 7 and 12; round 2: seat A 2, seat B 4; round 3: seat B 1 | yes (d1857fae) |
| Blood 0.0.23 and the `picture` ledger rows | done at 1ef2e8fb: all steps passed on 0.0.23 over two runs; `run-all.ps1` once more after 18:00. 886 picture files are held to the original by `mc ledger check`; 1,962 files still to do. At the merge: the 29 interface files of `packages/camera-lab/src` go back to `blood`, then tell every worker the five steps of its report (merge, delete `dist/bin/mc.exe` and `.blood`, build, always `mc blood`, `webgpu` rows to `picture`). Cold builds take twice as long, builds after an edit the same | round 1: 3 (what films load is not fully guarded, `beats.ts` marked for deletion though films import it, `mc.cmd` fails in a folder with Vietnamese letters); fixed at 3d72595c; round 2: 3 (versions in the template and Live Studio, page files of Live Studio, two files wrongly frozen; the compiler part is sound); fixed at a6bd03a8; round 3: 1, finished (`mc` cannot fill an empty package cache); the worker fixes it, then the merge | - |
| film-physics, film-kit | no code changes in this branch: films call all of it from their own page or bake script, so it stays TypeScript with a written reason for each file. The Blood cue command worked (400 random tracks as the original) but would have been a second copy of `audio.ts`, which films import; it is on `keep/physics-cues`. The faster helpers and a fix that shows the real error when Rapier traps are on `keep/film-kit-reuse`, for `webgpu-port` | round 1: seat A 3, seat B 4; nothing of the reviewed code is left, so no round 2; the orchestrator checked that the two packages equal the original | yes, ledger only |
| scripts-find | 273537b7: `find`, `assets:semantic`, `eval:find`, `fetch:openfilm` in Blood; `find` 330 of 330 answers equal, 1,265 to 452 ms with 10,334 sounds. 39 rows wait for other categories. After 18:00: `E:/mc-webgpu/scratch/scripts-find/run/evening1.sh`, the full OpenFilm import (sound conversion was slower than the original), `cli-catalog.test.mjs`. Reviewers look closely at: old kit stars no longer taken over, a film's own `.env` no longer read | seat A 2, finished (keys in the root `.env.local` do not reach Jev, a film's own licence note is ignored; old stars are safe, 6,512 converted sounds the same size and the 1,883 hashed ones identical); worker fixing. Seat B after the evening run | - |
| script-desk | **deleted for good by the owner on 2026-12-26** (he uses Notion). Nothing of the app is kept. Its general libraries (`sqlite`, `dom`, `browser`, `js/text`, page build) are on `keep/blood-web-libs`, not built in that combination; copy what a category needs. Still on the disk until after 18:00: `E:/mc-webgpu/scratch/script-desk` and the worktree `t3-d0e8dc03-147fc7b1e61e9207`; delete both with `cmd /c rd /s /q` (they hold links, which `rd` does not follow), then `git worktree prune` | - | removed |
| blood-studio | done at 2484b80f: 87 Blood and 45 TypeScript tests, lint 0, desktop builds; pictures in `E:/mc-webgpu/scratch/blood-studio/after`. Still owed: speed old against new (`run/run-all.ps1`, needs a calm evening), rows of `blood.ts` and `toolbar.ts`, a folder opened by address can lie outside the visible part of the sidebar, real Minecraft sounds never tried. After the merge its packages get a `studio_` prefix | round 1: seat A 3 (a star or note drops the Content ID warning, "Saved" shown for a note that was lost, wrong card after a search); seat B (looks) 3 (code shown in place of pictures, sounds named by number, the same thing in several folders); the worker fixes all of both since 08:50, then builds the shared "dead app" protection, applies all eight `better-*` skills (charter), then two fresh reviewers, who use `better-interface`. Seat C, an ordinary user, needs the running app: after 18:00 | - |
| live-studio-spec | 1f48a4da: the proof that a finished video does not change is recorded from the original: draft, 1440p and 1080p final, stills, sound mix and poster repeat exactly (frames to the encoder, sound samples, FFmpeg arguments), both deliberate faults caught; joined spans to record again. Still 5 to 9 hours: the behaviour recordings, their replay, the version without Minecraft, inventory, timings. First place tonight: `E:/mc-webgpu/scratch/live-studio-spec/run/run-all.ps1` | two reviewers after the run | - |
| issue-writer | 33b4ae88: 7 new drafts from blood-core, 3 withdrawn, 23 in all; reproductions wait for Blood 0.0.23, then one fresh review | first 19 passed in round 3 (seat A 1, seat B 0) | first 19 |
| scripts-assets | - | - | - |
| scripts-sound | - | - | - |
| scripts-ops | - | - | - |
| clip-catalog | must still measure new clips after the Minecraft removal, on a realistic body from `real-actor` | - | - |
| shader-tool | the shader skill's commands in Blood, its GLSL untouched. Not started; the WGSL version (19b31674) belongs to `webgpu-port` | - | - |
| camera-lab interface, server and tools | what is not picture | - | - |
| studio-films (Live Studio Lite inside Blood Studio) | a category of its own, first of the Live Studio ones, once blood-studio is merged and the `lite-*` and `ui-lite-*` recordings exist (phone included): 35 files, see the charter. Steps: 1 every function of Lite in Blood Studio with one film, web and phone; 2 every film of a folder; 3 the native window; 4 Tailscale and several devices | two seats, one of them on a phone-sized screen and over Tailscale | - |
| studio-rooms (the full Live Studio inside Blood Studio) | after studio-films. Order: 1 editor without stage, 2 the 3D stage in a page of its own, 3 sound, camera and text tools, one room or panel at a time; each step meets the budgets before the next begins. `packages/live-studio/perf/NOTES.md` says where the time goes today | two seats, one of them only for speed and memory | - |
| Live Studio: render pipeline, server and CLI, checks | need live-studio-spec | - | - |
| skills and docs | last | - | - |
| third-party notices | last | - | - |

## Before the pull request

1. Take in `origin/master`.
2. `git diff master` on the picture layer is empty; three.js is still 0.187.0.
3. One film made from `templates/real-film`, rendered by the old and the new programs: same frames, same sound.
4. The ledger has no row left to do; `mc ci` passes, or fails only where the original does.
5. The script that rewrites old command lines in the films' `package.json` works on copies of films from before the port, and those films then open and render as before.
6. Remove `docs/port`, after moving what later agents need (the Blood guide) into the lasting docs.
7. Show the owner the pull request text. Push only after the owner says so.

The Minecraft removal is a pull request of its own, on top of Blood: plan on t3/plan-minecraft-removal (e4197641: 253 delete, 182 edit, 3 move, all sounds stay), both plan reviews finished, tests `all.sh` still to run through the queue. 19 Minecraft films in the owner's `films/` break `bun install` after it: ask before moving or deleting them. Before stage 2 the owner answers the question about removed names in the other 26 films. Technique demos in `templates/film/lab` are first written again for `templates/real-film/lab`.

## 3D work written in Blood, found 2026-12-25

Read only from their README files, nothing run; all created after 21 December 2026.

- `tuancookiez-hub/bloodyframes` (MIT, Windows first): videos from code with simple 3D scenes; its 3D drawing is C. Worth reading for the Live Studio render pipeline and sound.
- `juanpimg/blood.3d`, `spacemandev-git/bones-games-engine`, `Joseluk/bgpu`: drawing libraries; notes on the `webgpu-port` branch.

## Open points

- About 60 local films in the owner's `donkey-film` checkout are untracked and built on an older package layout.
- The running review links and Live Studio on 4377 are not ours: leave them.
- `E:\mc-webgpu\films-legacy` is a backup of text sources made 2026-12-25. No more copies: the owner said to leave unrelated projects alone.
