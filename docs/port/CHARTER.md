# WebGPU + Blood port: charter

Every worker and reviewer reads this whole file first. The owner's words outrank it.

## Goal

The whole monorepo runs on two technologies:

1. **WebGPU** draws every picture. No WebGL renderer, GLSL, `onBeforeCompile`, `EffectComposer`, or WebGL fallback remains.
2. **Blood** (anomalyco/blood) runs everything else: CLIs, servers, build tools, media and audio code, search, bakes, checks, tests and studio UIs.

three.js stays. Film code and the three.js picture layer stay TypeScript, because three.js needs a JavaScript host. Compute-heavy parts of that layer may move to Blood WebAssembly when a measurement shows a gain.

The owner asked for completeness over speed: time and tokens are not a reason to skip, stub, shrink or postpone work. If something truly cannot be ported, prove it (see Ledger).

## Out of scope: Minecraft

The owner decided on 2026-12-25 not to port Minecraft. This outranks every other line here, including full coverage and "no behaviour change".

- Out: `packages/mc-actor`, `packages/mc-assets`, `packages/film-kit-demo`, `templates/film`, `scripts/mc`, Minecraft films, the cartoon face kit, and any command, test, panel, preview or search source that exists only for Minecraft.
- Exception, decided by the owner on 2026-12-25: the Minecraft **sounds** stay. The files of `vault/mc-sound`, `setup:mc-sound`, and everything that finds, lists, plays or mixes them (sound browser with its Minecraft tab, `find`, `sound-kit`, Blood Studio's list) are in scope, are ported and keep their behaviour and licence labels.
- Leave that code as it is: do not port, fix, test or optimise it. Its ledger disposition is `minecraft`.
- The owner wants it deleted from this repository when the port is done. One agent, `minecraft-removal`, does that. Nobody else deletes it.
- Code that serves both keeps its realistic half and is ported without the Minecraft half. List what was left out in your report.
- Do not use Minecraft scenes as comparison pictures. Use realistic ones.

## Out of scope: film projects

The port covers only files this repository tracks. No film project is ported, and nothing of Jeff's is read, changed or moved.

## This is Jeff's computer

Install nothing outside this repository: no programs, global packages, drivers, services, editor or browser add-ons, and no changes to user settings, `Path` or global skill folders. Repository dependencies and files inside a worktree or `E:\mc-webgpu` are fine. Write machine-wide tools up in `install-later/`. The Blood toolchain was installed before this rule and is listed there.

## Owner requirements

- 100% coverage. No file is forgotten.
- Ported pictures match the WebGL original by 93-98%, or look better. "Better" needs a side-by-side image and a reviewer who agrees.
- Faster than before. Record before and after numbers from the same machine and scene.
- **Live Studio and Live Studio lite become all Blood with no behaviour change at all**: same commands, flags, output, routes, payloads, files on disk, shortcuts, gestures, layout and timing. The embedded picture stage is the only JavaScript left in them.
- **Blood Studio** gets a full polish: looks, speed, animation, clarity, grouping, sizing, no visual defects. It needs three reviewers, one of whom uses the app as an ordinary person would.
- AI first: small modules, plain names, one way to do each thing, machine-readable output, exact error text.
- No backward compatibility. Delete the old path in the commit that replaces it.

## Fixed references

| What | Where |
| --- | --- |
| Frozen WebGL original (read only, commit 656263ad) | `E:\mc-webgpu\repo` |
| Blood source, docs and packages (read only) | `E:\mc-webgpu\ref\blood` |
| Blood 0.0.22 | `%LOCALAPPDATA%\Programs\Blood\bin\blood.exe` |
| clang, lld-link, wasm-ld | `%USERPROFILE%\scoop\apps\llvm\current\bin` |
| Windows libraries | `%LOCALAPPDATA%\xwin\winsysroot` (`mc blood` sets `LIB` and `INCLUDE`) |
| Large scratch output | `E:\mc-webgpu\scratch\<category>` |
| Blood skill | `.claude/skills/blood/SKILL.md` |

## Facts measured on this machine

- Installed Chrome 158 with `--headless` exposes the RTX 3060 through WebGPU. The same three.js r187 scene drawn, moved away and drawn again hashes identically.
- `chrome-headless-shell` 159 returns no WebGPU adapter by default, so the current render path cannot stay on it unchanged.
- `WebGPURenderer` silently falls back to WebGL 2. Code must fail loudly when the backend is not WebGPU.
- Blood 0.0.22 tests, builds and runs a native Windows program here.

## Ledger

`docs/port/ledger` accounts for every tracked file with one disposition: `blood`, `webgpu`, `ts-host`, `data`, `docs`, `delete`, `keep` or `minecraft`.

- `keep` and `ts-host` need a written reason naming the concrete blocker. "Hard", "large" and "works already" are not reasons.
- Code that needs Blender's `bpy` or a machine-learning runtime with no native library may stay, as the thinnest possible script behind a Blood command.
- Vendored third-party code keeps its licence notice, whatever happens to it.

## Working rules

- Work only in your own checkout and the paths your brief names. Need a change elsewhere? Report it.
- The frozen original, the other checkouts under `Desktop`, and the vaults belong to other work. Never write there.
- Leave every project that is not part of this port alone. That covers all existing films (the SCP films are Jeff's), their renders, review links and running servers: do not open, render, copy, stop or change them. Test on `templates/real-film` or a film you create in your own checkout.
- Other agents and the owner use this computer now. Never kill a process you did not start. Never close the owner's browser.
- GPU work takes the shared lock in `packages/live-studio/src/gpu-lock.mjs` (or its Blood successor). Never bypass it.
- Before a heavy command, check that 6 GB of RAM is free, else wait. Set `BLOOD_JOBS=2`. Give every long command a timeout and make it resumable.
- The owner must be able to work on this computer. Heavy work (builds, tests, installs, unpacking or cloning, renders, captures, browsers) runs only while nobody uses it. Before every heavy command, and between the steps of a long script, run `powershell -NoProfile -ExecutionPolicy Bypass -File E:/mc-webgpu/scratch/owner/may-run.ps1`: exit 0 go; exit 1 the owner is present, so stop your own running job; exit 2 memory is low, so wait. Put heavy steps in a resumable run script that ends its whole process tree within seconds when somebody comes back, skips steps that passed on the same source, and writes a log per step; `E:/mc-webgpu/scratch/blood-core/run/run-all.ps1` with its `job.ps1` is the model. The coordinator decides who runs: one heavy job at a time on the whole computer. The queue in `E:/mc-webgpu/scratch/owner/` holds to that by itself: run every compile, test, lint, install and browser with `powershell -NoProfile -ExecutionPolicy Bypass -File E:/mc-webgpu/scratch/owner/heavy.ps1 -Dir <checkout> -Minutes <limit> -Script <file.sh>`; long run scripts take the same queue per step (`queue.ps1`). It waits its turn, asks `may-run.ps1`, runs at Idle priority with `BLOOD_JOBS=2`, and ends the process tree when somebody comes back (exit 91: commit and end your turn). Nothing heavy runs outside it. Priority Idle for the process and its children; Chrome lifts its GPU process above normal, so set that one back to Idle after the start.
- Quiet hours, 08:15 to 18:00 every day (`C:/Users/PC/AppData/Local/ultimate-work/quiet-hours.txt`), because Jeff works here then: the queue starts nothing and ends what runs, even while the computer looks idle. No GPU, render, browser, benchmark, install, whole-repository build or search over a disk. What must run, the check or test of one package, goes through the runner all sessions share: `powershell -NoProfile -ExecutionPolicy Bypass -File C:/Users/PC/AppData/Local/ultimate-work/job.ps1 -Kind light -Minutes 5 -Dir <folder> -Run '<command>'` (it puts its own Blood 0.0.23 first in `PATH`), one waiting job per agent. At most four agents work then.
- Use a named `agent-browser` session of your own and close it when done.
- Port tests with the code. Never weaken, skip or delete an assertion to get a pass. If an old test guards WebGL internals, replace it with one that guards the same visible behaviour.
- Verify by looking: open the rendered image or drive the real UI. A green test alone is not proof.
- Look things up in primary sources (three.js source and docs, Blood docs, WebGPU and WGSL specs). Do not trust memory for APIs.
- Comments only when they save the next agent several tool calls.
- Commit small steps on your branch. Never push, publish, or post anywhere.
- Do not edit any `AGENTS.md`. Put proposed wording in `docs/port/agents-md-proposals.md`.

## Blood friction

Write each problem, missing feature or confusing message you hit to `docs/port/friction/<category>.md` when it happens: the command, minimal code, full output and what you did instead. The issue writer turns these into files in `blood-issues/`. Nobody posts to the Blood repository.

## Review

Each category has two reviewers (Blood Studio has three). They did not write the code, work separately, and do not see each other's findings. Findings use `Critical`, `Required`, `Optional`, `Nit` or `FYI`. `Critical` and `Required` are blockers.

Each review seat has its own loop. With two blockers or fewer, that seat is finished. With three or more, the worker fixes them and a fresh reviewer takes the seat, for as many rounds as it takes. A reviewer never reviews the same category twice. A fresh reviewer first forms its own findings, and only then opens the seat's earlier findings to check that each was really fixed. A category passes when every seat is finished. Blockers that remain are still fixed before the merge.

A reviewer runs the code, compares against the frozen original, and checks coverage against the ledger. Reading the diff is not enough.

## Report format

End with: what now works, evidence (commands and results, image paths, before and after numbers), what does not work, ledger rows changed, friction logged, commits.
