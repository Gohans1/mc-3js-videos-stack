# Blood port: charter

Whoever works on this port reads this whole file first. The owner's words outrank it. All his messages, complete and in order, are in `E:/mc-webgpu/scratch/owner/OWNER-WORDS.md` (private: never commit or publish it; a later message outranks an earlier one). The orders of the boss thread are in `BOSS-BRIEF.md` beside it, the ones in force at its head (private too). **After each summary of the conversation, each change of model, and before a part is called done: read both files, this charter and the boards (`STATUS.md` here and on `webgpu-port`) again before going on. A new order gets a line on the board before work on it starts.**

**Owner's order, 2026-12-27 14:47 — solo mode:** one orchestrator alone owns the whole 3js project (Blood + WebGPU). No delegates, new threads or reviewers; the orchestrator does the work and checks it itself. The one exception is a single subagent (Opus 5.6, medium) that only turns faults of Blood and Bloodshot into issue drafts, see "Blood friction". Before each merge it reads the whole diff of the branch as a stranger, runs check, lint and tests, compares the results with the original and tries the real program; it writes briefly what it checked, the numbers, and what it could not check. Nothing is written as done before it was run.

**Owner's decision on Live Studio, 2026-12-27, after that order:** "everything in 3js is still Blood + WebGPU (WGSL); Live Studio is not needed, leave it as it is; Live Studio Lite is merged into Blood Studio". So the full Live Studio is **not ported**: it stays JavaScript, unchanged, and must keep working (`live-render`, `live-server`, `live-ui`, `live-checks`, `live-studio-spec` and `studio-rooms` are out of scope, their files are `keep`; what was made for them stays on its branch and is not merged). Live Studio Lite is ported into Blood Studio right after blood-studio (`live-lite`, `studio-films`). It shares code with Live Studio: nothing done for Lite may break Live Studio.

## What the owner fears

Read before each decision.

- **WebGPU looks worse, does less or breaks more than WebGL.** Light and shadow come first; the bar is as good as or better than the films on youtube.com/@gohans3d, 93 to 98% the same or better. Without pictures side by side nobody may say it passes.
- **Blood changes the finished film.** It must not, at all. Two branches, two pull requests, and Blood stays easy to merge.
- **Notes are lost when the app is dead.** Writing is blocked at once when the server is gone.
- **The app gets heavy.** Load only what is used; open fast.
- **Locked in to three.js.** Formulas in WGSL first; TSL is only a thin joint.
- **Jeff or this computer suffers.** Never touch Jeff's work, never slow the machine.
- **Something is forgotten.** No corner left out. AI first, easy to maintain.

## Goal

Everything around the picture runs on **Blood** (anomalyco/blood): CLIs, servers, build tools, media and audio code, search, checks, tests and studio UIs. Whatever can move, moves.

The owner asked for completeness over speed: time and tokens are not a reason to skip, stub, shrink or postpone work. If something truly cannot be ported, prove it (see Ledger).

## Two separate scopes

On 2026-12-26 the owner split the work in two, because Blood does not touch what viewers see on YouTube and WebGPU does.

| Scope | Branch | Ends as |
| --- | --- | --- |
| Blood, first priority | `blood-port`, from `master` | one pull request that the owner can merge without worry |
| WebGPU, new effects, picture guides | `webgpu-port`, on top of `blood-port` | its own pull request, merged when its pictures are proved at least as good |

The owner confirmed on 2026-12-26 that the goal is still the whole repository on both, with full effort and no hurry. Blood goes first only where the two want the same computer.

`webgpu-port` takes in `blood-port`. **Nothing ever goes from `webgpu-port` into `blood-port`.**

## The finished video does not change

This is the rule that makes the Blood branch safe to merge. It outranks full coverage and speed.

- three.js stays pinned at 0.187.0, with `WebGLRenderer`, GLSL, `onBeforeCompile`, `postprocessing` and `n8ao` as they are. r188 changes ambient light, occlusion and reflections in WebGL too.
- The picture layer is left alone, faults included: `packages/{film-stage,film-props,film-worlds,film-kit,real-actor}/src`, the drawing part of `packages/camera-lab/src` (its interface moves to Blood), the parts of `packages/film-physics/src` that a film loads, `templates/real-film`, and the shader skill's GLSL. No faster helper, no tidier signature, no moved export. Found a fault there? Report it for the `webgpu-port` board.
- An existing film must open, play and render after the merge without an edit of its code: every module that its page or its own scripts import stays, with the same names. Only command lines that call a program by its old path (`render.mjs`, `mix.py`, `skills.mjs` and the like) change. No stand-in files are kept at the old paths, by the owner's rule against compatibility layers; instead one script, run once at the merge, rewrites those lines in the `package.json` of the films on that computer, shows what it changed and keeps the old text. It is written with the last category that removes such a program, and is tried on copies. A name that film code can import may only go when it was a tool that runs outside the page, and then it is listed in `docs/port/removed-names.md` with its replacement.
- A program that takes part in making the video (rendering, encoding, sound, voice, mixing, cues, baking) is ported only with proof on the same input: the same pixels for every compared frame, the same sound samples, the same arguments for FFmpeg. Close is not enough. Where the old program is itself not repeatable, show that the difference is no larger than between two runs of the old one.
- A Blood copy of picture maths needs a user in this branch and a test that fails when the two versions part.

## Out of scope: Minecraft

The owner decided on 2026-12-25 not to port Minecraft. This outranks every other line here, including full coverage and "no behaviour change".

- Out: `packages/mc-actor`, `packages/mc-assets`, `packages/film-kit-demo`, `templates/film`, `scripts/mc`, Minecraft films, the cartoon face kit, and any command, test, panel, preview or search source that exists only for Minecraft.
- Exception, decided by the owner on 2026-12-25: the Minecraft **sounds** stay. The files of `vault/mc-sound`, `setup:mc-sound`, and everything that finds, lists, plays or mixes them (sound browser with its Minecraft tab, `find`, `sound-kit`, Blood Studio's list) are in scope, are ported and keep their behaviour and licence labels.
- Leave that code as it is: do not port, fix, test or optimise it. Its ledger disposition is `minecraft`.
- The owner wants it deleted from this repository when the port is done. The orchestrator does that at the end, on a branch of its own, after Blood. Nobody deletes it earlier.
- Code that serves both keeps its realistic half and is ported without the Minecraft half. List what was left out in your report.
- Do not use Minecraft scenes as comparison pictures. Use realistic ones.

## Out of scope: film projects

The port covers only files this repository tracks. No film project is ported, and nothing of Jeff's is read, changed or moved.

## This is Jeff's computer

Install nothing outside this repository: no programs, global packages, drivers, services, editor or browser add-ons, and no changes to user settings, `Path` or global skill folders. Repository dependencies and files inside a worktree or `E:\mc-webgpu` are fine. Write machine-wide tools up in `install-later/`. The Blood toolchain was installed before this rule and is listed there.

## Owner requirements

- 100% coverage. No file is forgotten.
- Faster than before. Record before and after numbers from the same machine and scene.
- **The full Live Studio stays as it is** (owner, 2026-12-27) and keeps working: same commands, pages and files. A program it calls may move to Blood; then only the call changes, and Live Studio is started and tried afterwards.
- **Blood Studio is the one app** (owner, 2026-12-27): everything of this project that can be used again is in it and nowhere else: pictures, sounds, people, things, animals, actions, houses, cities, camera moves, light. No other app is built; before an old page is ported, look whether Blood Studio already does it, and add only what is missing. It works on the phone and on the computer. Everything in it is Blood; something else is borrowed only where Blood truly cannot do it yet (the 3D view with three.js), behind one small border of messages, so that it can be exchanged there alone once Blood can.
- **Live Studio Lite becomes a part of Blood Studio** (owner, 2026-12-26), not an app of its own: one program, one server, one address, one look. Every function, shortcut, gesture, note format and file of Lite stays and is proved against recordings of it (`lite-*` and `ui-lite-*` on `t3/live-studio-spec-tests`; record what is missing, for Lite only), while the frame around it is Blood Studio's.
  - **Films**: Blood Studio's Films place lists every film and opens it: video, notes, drawing on the picture, scrubbing, sound, states. The assets are one click away, and something found there can be put into a note for the AI.
  - **Three faces, one Blood code**: a native Windows window, the page in a PC browser, the page on a phone (installable on the home screen; no store app). All work here and over Tailscale from another device, with the address found and shown as `tailscale-route.mjs` does today, and changes shared live between them.
  - **Every film**: by default it finds all films inside one folder by itself, the `films/` of its own repository, and notices films that are added or removed there while it runs. The owner can point it at another folder, or add more, in the app or with a flag; every film below appears without being named one by one, and a folder that is itself a film works too. A film is a folder with a `package.json` and `src/scene.ts`, the test Lite uses today; the search skips `node_modules`, `renders`, `vault` and hidden folders and must not make the disk busy. The newest work comes first. Several windows or devices may have different films open at once. Notes, position and state stay in each film's own files; a film is only read until somebody writes a note in it. Folders come from the owner's list, never from an address in the page, so a device on Tailscale cannot open any other part of the disk.
  - **As light as Lite**: opening a film loads neither the asset catalogue nor three.js, starts no file watcher on the film, and is ready at least as fast as Lite today, on the phone too.
  - `bun run studio:lite` stays, with its flags: inside a film it opens Blood Studio on that film; `--status` and `--stop` speak about the one server.
  - Lite plays rendered MP4 files. How the native window shows them (Blood's own picture path fed by a decoder, or the system's web view for that one area, as its 3D viewer does) is decided by a small trial that must hold sound and picture together, jump to an exact frame and draw notes over it.
- **Blood Studio is extremely light** (owner, 2026-12-26). No function is dropped as "bloat" without asking him: what is rarely used goes out of sight, not out of the app.
  - **Rooms.** Blood Studio is a small core (frame, search, theme, connection, sound player) and rooms: assets, sounds, Films, camera-lab, renders. The core knows a room only by its name, icon and address. A room's code, data, fonts, workers and connections load when it is opened, never before, and never "in advance to be quick later" unless the person points at it.
  - **Nobody waits for something else** (owner: "whatever I use must be quick; do not make me carry or wait for things I am not using"). This holds for each single function, inside a room too: it loads only what it needs itself, and is usable as soon as that is there, never after "everything has loaded". Hearing a sound does not wait for the rest of the catalogue, for pictures, waveforms or other sounds; writing a note does not wait for the video. There is no loading screen for the whole app. A slow or broken part shows that in its own place only. The self-check slows down and breaks one part at a time and uses the others meanwhile.
  - **A film opens light**: the rendered video and the notes, as Lite does.
  - **What is heavy lives outside**: page builds, file watchers, catalogue reading, waveforms, thumbnails and rendering run in processes of their own below normal priority, started on demand and ended when no longer used. A 3D view has a page of its own, so that a crash there costs neither the app nor a note.
  - **Leaving gives it back**: closing a room frees its graphics memory, sound, workers and processes; a short grace period for coming back is allowed. A hidden or minimised app draws nothing. A still picture is not drawn again.
  - **Budgets**, on this PC, warm start, median of 15 runs, checked by `perf` on every merge that touches the app. First values, to be tightened after the first quiet measurement and loosened only with a reason written here: first usable screen 300 ms in the browser and 500 ms for the native window; another room, search results or an opened item 100 ms; every press answered in the next frame, 50 ms at worst; a sound is heard 100 ms after the press; no block of the main thread over 50 ms outside a 3D view; at rest 0% processor and graphics card.
  - **Guards that need no clock** and therefore always run: opening the app and playing a sound fetches no file of another room, starts no process and no watcher, and creates no WebGL context; the bytes of the start do not grow when a room is added; after leaving a 3D view its processes and its WebGL context are gone.
- **Nobody writes into a dead app** (owner, 2026-12-26: "an hour of notes, and only then you see that nothing was saved"). Wherever a person writes or draws something that a server keeps (notes and drawings on films, notes and stars in Blood Studio), on PC, phone, native window and web alike:
  - The page knows within about 3 seconds that the server is dead, hung or out of reach, also while nobody types, and checks before the first letter after a phone wakes up or a tab comes back. An open connection alone is no proof: the server must answer that it can write.
  - From then on writing is **blocked**: field, pen, buttons and shortcuts are locked, and a message that cannot be missed stands where the person is looking: not connected, nothing can be written now, and since when. No small toast, no colour alone.
  - What was already typed or drawn is not lost: it stays visible and can be copied, is kept on the device through a reload or crash of the page, and is sent once when the server is back. If the note was changed elsewhere meanwhile, both versions are kept and shown.
  - "Saved" appears only after the server has the text on the disk. While somebody types, it is saved every few seconds, not only at the end. A save that fails (disk full, file locked) blocks in the same way.
  - When the server is back, writing opens by itself. The native window starts a dead server again by itself.
  - One shared piece of code does this for all of them. Tests kill the server, freeze it, cut the network, fill the disk and put the phone to sleep in the middle of a sentence; the orchestrator tries each by hand.
- **Blood Studio** gets a full polish: looks, speed, animation, clarity, grouping, sizing, no visual defects. The orchestrator checks it itself, including using the app as an ordinary person would.
- **Every `better-*` skill of Jakub Krehel is applied to the whole interface of Blood Studio** (owner, 2026-12-26), Films and the "dead app" message included: `better-ui`, `better-motion`, `better-typography`, `better-colors`, `better-accessibility`, `better-layout`, `better-writing`, and `better-interface`, which joins the seven into one ranked report.
  - Read them from `E:\mc-webgpu\ref\jakub-skills\skills\<name>` (commit 2c72762d, MIT). They are a reading copy, **not installed**: the owner does not want skills installed unasked, and nothing of them goes into this repo.
  - The orchestrator reads each `SKILL.md` and the files it points to, goes through every screen and state (empty, loading, error, dead, narrow, phone, light and dark, native window) once per skill, and fixes what fails. The report names the skill, the rule, the place, before and after; a rule left out on purpose gets one sentence saying why.
  - Their values become named tokens and shared parts of the interface, not numbers scattered over pages. Where a recipe is written in CSS or React, web and native window get the same result in Blood.
  - The self-check uses `better-interface` as its form, with our own severity words. Order when two things disagree: the owner's words, nothing lost or broken, speed and no lag, then the skills.
- **Look of Blood Studio: Flexoki, dark, blue accent, by default** (owner, 2026-12-26), as in the owner's ultimate app. It starts dark on every device, also where the system is set to light; the light side (Flexoki on paper) stays as a choice that is remembered. Grounds, lines and text use the Flexoki base steps, the accent Flexoki blue, states its other colours; steps between come from the extended palette, not from new colours. Contrast is measured (`better-colors`), and where blue-400 or blue-600 is too weak for text, another step of the same blue is taken. One set of tokens serves web, phone, native window, 3D viewer and the "dead app" message; `theme-color` and the installed app's start screen too. The ground behind pictures and films stays neutral enough not to tint them. Flexoki is MIT: credit it in the third-party notices. Source: https://stephango.com/flexoki and github.com/kepano/flexoki.
- AI first: small modules, plain names, one way to do each thing, machine-readable output, exact error text.
- No backward compatibility. Delete the old path in the commit that replaces it.

## Fixed references

| What | Where |
| --- | --- |
| Frozen original (read only, commit 656263ad) | `E:\mc-webgpu\repo` |
| Blood source, docs and packages (read only) | `E:\mc-webgpu\ref\blood` |
| Blood 0.0.23 (version pinned in `workspace.blood`) | `E:\mc-webgpu\toolchain\blood-0.0.23\bin\blood.exe`; `mc blood` finds it. The `blood` in `Path` is 0.0.22: do not use it here |
| Build cache of Blood | `E:\mc-webgpu\toolchain\cache` |
| clang, lld-link, wasm-ld | `%USERPROFILE%\scoop\apps\llvm\current\bin` |
| Windows libraries | `%LOCALAPPDATA%\xwin\winsysroot` (`mc blood` sets `LIB` and `INCLUDE`) |
| Large scratch output | `E:\mc-webgpu\scratch\<category>` |
| Blood skill | `.claude/skills/blood/SKILL.md` |

## Facts measured on this machine

- Blood 0.0.23 tests, builds and runs a native Windows program here.

## Ledger

`docs/port/ledger` accounts for every tracked file with one disposition: `blood`, `picture`, `ts-host`, `data`, `docs`, `delete`, `keep` or `minecraft`.

- `picture` is the picture layer: left as it is in this branch, never counted as work to do. The `webgpu-port` branch owns it.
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
- Quiet hours, 08:15 to 18:00 every day (`C:/Users/PC/AppData/Local/ultimate-work/quiet-hours.txt`), because Jeff works here then: the queue starts nothing and ends what runs, even while the computer looks idle. No GPU, render, browser, benchmark, install, whole-repository build or search over a disk. What must run, the check or test of one package, goes through the runner all sessions share: `powershell -NoProfile -ExecutionPolicy Bypass -File C:/Users/PC/AppData/Local/ultimate-work/job.ps1 -Kind light -Minutes 5 -Dir <folder> -Run '<command>'` (it puts its own Blood 0.0.23 first in `PATH`), one waiting job per agent. The orchestrator works alone.
- Whole films and stills that only somebody looks at go through the shared render tool `rc`: read `C:/Users/PC/AppData/Local/render-cloud/README.md` first. It decides between this computer and a rented machine; never create one or read its key. Pictures that are compared with others (proofs, golden, speed) stay on this computer in our own queue, because fine grain differs on another graphics card. Look at `--show-files` before the first job of a film.
- Use a named `agent-browser` session of your own and close it when done.
- Port tests with the code. Never weaken, skip or delete an assertion to get a pass.
- Verify by looking: open the rendered image or drive the real UI. A green test alone is not proof.
- Look things up in primary sources (Blood source and docs, FFmpeg docs, three.js source). Do not trust memory for APIs.
- Comments only when they save the next agent several tool calls.
- Commit small steps on your branch. Never push, publish, or post anywhere.
- Do not edit any `AGENTS.md`. Put proposed wording in `docs/port/agents-md-proposals.md`.

## Blood friction

Write each problem, missing feature or confusing message you hit to `docs/port/friction/<category>.md` when it happens: the command, minimal code, full output and what you did instead. After each finished category the one issue subagent reads that file, the code and the diff and decides what deserves an issue. It is reused, called only when there is a real problem, does nothing else and opens no agent of its own. Its rules, from the owner: read all issues, pull requests, docs, rules and the roadmap of the Blood repository first; reproduce on the newest version; no duplicates, nothing wrong, nothing superfluous; generous but reasonable, so the maintainer is glad of it; one `.md` per issue in `blood-issues/`, with credit; read again as a stranger until it passes. The owner allowed posting without reading each draft (2026-12-27 15:00: "cứ thoải mái mà đăng, miễn đã check và triển kĩ, ko cần chờ t duyệt nữa"). Right before each post: reproduce it again on the newest version, search duplicates again (open and closed issues and pull requests, `filed.md`, the folder of the ultimate app, and `C:/Users/PC/AppData/Local/chem-game/blood-issues/`, read only), check the repository's template and rules, credit, and that no private path, name, key or project detail is in it. Post only as Gohans1 through `C:/Users/PC/AppData/Local/ultimate-work/as-gohans.sh gh ...`, never plain `gh` or `git`; one at a time, about 5 minutes apart, the best first; read it again on GitHub and write the link into the draft. When a maintainer asks or complains, stop posting and answer that first. This covers issues and their comments only: pull requests and pushes still wait for the owner. Security problems are never filed in public; tell the owner.

## Review (solo mode, owner's order 2026-12-27 14:47)

There are no reviewers. Before each merge the orchestrator checks the branch itself:

- Reads the whole diff of the branch as a stranger, against the frozen original.
- Runs check, lint and tests; compares the results with the original; tries the real program (open the picture, drive the UI).
- Checks "The finished video does not change" with `git diff master` on the picture layer, and coverage against the ledger.
- Writes briefly what was checked, the numbers, and what could not be checked. Nothing is written as done before it was run.
- Findings use `Critical`, `Required`, `Optional`, `Nit` or `FYI`; `Critical` and `Required` are fixed before the merge.

Reading the diff is not enough.

## Report format

End with: what now works, evidence (commands and results, image paths, before and after numbers), what does not work, ledger rows changed, friction logged, commits.
