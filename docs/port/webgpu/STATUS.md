# WebGPU board

Split off from the Blood port on 2026-12-26, see `CHARTER.md` beside this file. Full effort, no hurry (owner, 2026-12-26): heavy jobs fill each gap in which no Blood job is ready.

**2026-12-27 14:47, solo mode (owner's order):** one orchestrator alone does everything here too: no reviewers, and one subagent only for Blood and Bloodshot issue drafts. Every place below that asks for workers, seats or reviewers now means the self-check in `docs/port/CHARTER.md` (whole diff read as a stranger, check, lint, tests, comparison with the original, the real program tried).

**2026-12-27, the owner on Live Studio:** it stays as it is (JavaScript, WebGL stage) and nobody ports it. If rendering films with WebGPU cannot work without a change in Live Studio, the change is not made: this board gets the place, the reason and the smallest fix, and the owner is told in the thread. Formulas are written in WGSL; light, shadow, material and post in TSL; no GLSL stays on this branch.

**2026-12-28, why 265 golden scenes failed:** not the pictures but the tool. 77 parts that do not move were asked to move (an empty list of times counted as times); 168 waited for free files that nobody had fetched, and for textures the fetcher took the sample ball instead of the maps; 6 film looks had no LUT files in the vault; 18 said only `[object Event]` because a picture did not load; four had a bad eye or moment. All fixed on `t3/build-golden-visual-comparison-tool`, the 434 MB of CC0 files are fetched. Every saved picture was looked at: they show what they should, except the apartment and the corridor, whose eye stood behind a wall. Those pictures had passed, so a saved picture alone proves nothing; look at the sheets after each capture.

**2026-12-28, where things stand:**

- golden: 241 of the 265 failed scenes now have a picture, all looked at. 42 scenes of the three film worlds miss files that this computer does not have (paid or made models, Mixamo): they cannot be drawn here. The storm and house scenes got a better light and eye (a1e48433). To do after 18:00: `E:/mc-webgpu/scratch/solo/gold2.sh` draws everything again (the page changed), then look at the sheets and commit `manifest.json`.
- gpu-core: `webgpu-port` (with all of Blood) is merged into it (3dc522eb). The three failures of the last run are explained: SMAA smoothed pixels without an edge, because a linear sampler lets in a trace of the neighbour, and turned at ties; it now reads texels and equals the CPU at every pixel. The warm-up test drew its quad with `QuadMesh.render`, which has another vertex shader than `drawScene`. The memory test counted a target that is now shared. To do after 18:00: the 28 steps again. The whole diff is read as a stranger (08:00): no fault in the picture code. Two findings, both fixed in c6c0b7a1: the decision paper had number 0016, which Blood Studio's already has, now 0017; and the branch had changed two Live Studio files, which are now as they were (its GPU test takes what it needs through `scripts/kill-process.ts`).
- shader-skill: `webgpu-port` is being merged into it. Blood had meanwhile ported the old GLSL tools (`blood/cmd/shader`); one program is left, `bun run shader`, which works on the WGSL library and keeps `studies`, `salt-marsh` and `bake-leaf`. The Live Studio list of commands (`cli-catalog.ts`, `help.mjs`) describes the new ones; nothing else of it changes.
- light-truth: its harness is read against the renderer as it is now and fits. One scene was wrong and is fixed: the window of `room-window` stood in front of a second wall, with gaps beside it.

**2026-12-28 08:50, room on E: (order from the boss thread):** the Blood build cache in `E:/mc-webgpu/toolchain/cache` had grown to 31 GB. The caches of 128 workspaces that no longer exist or were tests are removed: 22.5 GB freed, 8.8 GB left, 28 GB free on E:. From now on `E:/mc-webgpu/scratch/solo/trim-cache.py` runs before every queued job and keeps it at 15 GB or less.

**2026-12-29, the state at the move to the owner's own computer:** every branch is on GitHub (`Gohans1/mc-3js-videos-stack`). The run scripts and the original golden pictures are in the owner's private handover repository; paths with `E:/` or `C:/Users/PC` below are those of the old computer.

- golden (`t3/build-golden-visual-comparison-tool`, 9cb21ff3): `manifest.json` holds 288 scenes, 241 of them captured. That is a work state: a full capture with its self-check is still to run.
- shader-skill (`t3/port-shader-skill-wgsl`, 77b8dcf4): `webgpu-port` is merged into it. Its check passes, 32 tests pass, 232 of 238 picture pairs score 93 or more. Still to do: read the rest of the diff, lint, types, the command list test, the setup tests, and `references/mc-films-threejs-bridge.md` with the new names of film-stage.
- film-stage light and materials (`t3/webgpu-film-stage-light`, fde9e4b6, on top of gpu-core): written, but never compiled on a graphics card and never drawn. Done: hook stages and `WgslMaterial`, sky, day and night, clouds from files, volumetrics, procedural PBR, decals, vehicles, birds, forest, grass, impostors, particles, lights, shadows, bounce, gobo. Half done: `surfaces.ts` (its commit message says what is missing). Not started: `water-fft.ts`, `nature.ts`, transitions, the GLSL list in `shaders.ts`, and all callers and tests.
- Decided there: bakes and `createForest` are asynchronous and need the renderer; `createTreeImpostorAtlas` is removed, `createForest` uses the octahedral pictures, which take the sun and shadows of the scene; the two faults of `forest.ts` in the list below are fixed with that. `material.clippingPlanes` does nothing in WebGPU, so `clip-planes.ts` cuts in the material; mirrors go through `reflection.ts`.

**Next steps:** 1 golden full capture; 2 gpu-core 28 steps, then merge; 3 `light-truth` (charter) before any other picture category; 4 shader-skill: run, then the self-check; 5 the rest below.

**Still missing (owner's list, 2026-12-27):**

- `webgpu-port` is still on three.js 0.187.0; 0.188.0 is only on the unmerged gpu-core branch.
- `light-truth`, the comparison of old and new light, has not run: do it as soon as gpu-core is merged and send the pictures to the owner. Without them nobody says WebGPU passes.
- About 124 files on `webgpu-port` still hold old GLSL.
- The reference repositories are surveyed, but most of the items found are not done (they wait for gpu-core). The owner's list ended in "Load more" and may be incomplete: ask this in the final report.

## Wave 0, started 2026-12-25

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| golden | 75e8d72a: all round 1 findings written, nothing compiled since dacc7684; run scripts in `E:/mc-webgpu/scratch/golden/run/`: `run-all.ps1` (20 to 40 minutes), `baseline.ps1` (2.5 to 5 hours), `cc0.ps1` (sizes, then `-Download`); the 201 old records are out of date; port side needs gpu-core; FLIP reference pair still owed | round 1: seat A 3 (local blur and lost lines pass, no way to accept an improvement, verdict not tied to baseline or code), seat B 5 (breaks when gpu-core merges, stale pictures, silent errors, 954 scenes lack files, two empty scenes); fixes written; compile, tests, `golden check`, one 3-minute capture turn and 20 scenes captured twice wait for a free computer; then two fresh reviewers | - |
| gpu-core | 11b8be65: every failure of the run of 2026-12-25 has a fix or a named cause, nothing run since. That run compared 93 cases with WebGL: mean difference 0.1 to 0.5 of 255 levels, 2 to 3 in the three with grain or everything on. Open: `clay` flips 1 to 5 values by one level when drawn again (never without multisampling), `everything` is over its limit, probably the random grain; SMAA is now judged against the formulas worked out on the CPU, one wrong pixel of ours and 060fb51d is reverted. Next: `run-all.ps1` again, all 28 steps, 40 to 80 minutes, when no Blood job waits; first frame and speed not measured, earlier 23 % slower on heavy frames | round 1: seat A 3 (halation oval, AO at frame edges, god-ray presets), seat B 4 (warm-up loses one-time work, broken shader gives a black frame, hooks share uniforms, guide gaps); worker writing fixes, runs wait; then two fresh reviewers | - |
| shader-skill | **Decided 2026-12-27, replaces the two earlier notes of that day: formulas (noise, water, clouds, distance fields) stay WGSL, the open standard, and enter three.js through `wgslFn`; whatever touches light, shadow, materials or the post chain is TSL. One source for each formula, never both. Before the reviews: `shader port` checks the licence first.** 19b31674: every pair explained; run `E:/mc-webgpu/scratch/shader-skill/run/run-all.ps1` (30 to 70 minutes); report ready in `E:/mc-webgpu/scratch/shader-skill/REPORT.md` except redraw, comparison and speed; ledger rows in `ledger-rows.tsv` there, to merge after blood-core; `scripts/shader.ts` must call the new tool | two reviewers after the run | - |

## Reference repositories, asked for on 2026-12-25

The owner listed 25 entries to study. Each gets a file in `reference-repos/`; machine-wide tools go to `install-later/`. Four surveys run first. Their categories then get a worker and two reviewers each, like the rest of the port.

| Survey | Repositories | State |
| --- | --- | --- |
| refs-water-sky | Zicore/swash, karanganesan/ocean-live, apekshik/anywater, lovisdotio/cloud-lab, Michalogene/cloud-atlas, maxliebscher WateryJS and AllWeatherJS | **passed and merged** (987185bd; seat A 5, 3, 4, 1 blockers, seat B 5, 0). Categories in the table below. Nothing in it has been drawn yet: heights, swell and cloud rules are calculated |
| refs-nature-vfx | SamG-Coder/ProcThreeTree, the other maxliebscher repositories, 00vchannel/00GameDevs-VFX-Library, kevintngo/vfx-forge, sdf-worlds | **passed and merged** (57319891; seat A 2 blockers, seat B 3, 2). Categories in the table below. Data measured from Pexels clips stays out; the ten tables are recorded for the owner to decide later |
| refs-engines | dimforge/rapier, voyager-so/physika, ycwdjb599-hub/ThreadFit, IanCadle/Gelatin, Simon8425/Bacuch-1565, meshy-dev/ThreeRT | **passed and merged** (97e73473; seat A 5, 2 blockers, seat B 2). Categories in the table below. Path tracing is for reference stills only |
| refs-tools | MengTo/Skills, Jakubantalik/transitions.dev, DeepanshuMishraa/sheet, azakhary/humanoit, Bndrwe/bob, NVlabs/nanolize, Baku, gokayfem/shader-skills, gokayfem/glsl-studies | **passed and merged** (d29c2d89; seat A 6, 3, 2 blockers, seat B 6, 1). Categories, best first: craft-notes, studies-refresh, skin, hair-light, small-camera, baku-ready, baku-sims, effects-lessons; studio-motion belongs to blood-studio |

jasonkneen/sdf-worlds returns 404. The top of the list is confirmed; the bottom of the screenshots shows "Load more", so there may be a few more.

### Categories from passed surveys

| Category | From | Waits for | Worker | Review | Merged |
| --- | --- | --- | --- | --- | --- |
| craft-notes | refs-tools 1 | its four shader files wait for shader-skill | done (cb1bdaf9) | passed: seat A 4, 2; seat B 5, 2. Blind table test still to run when heavy work is allowed: E:/mc-webgpu/scratch/craft-notes/COORDINATOR.md, 6 builders one at a time, then 3 judges; do not read the briefs. A harmful result reopens the category | yes |
| studies-refresh | refs-tools 2 | shader-skill | - | - | - |
| skin | refs-tools 3 | real-actor port; step 0, the bare-skin mask, can start with it | - | - | - |
| hair-light | refs-tools 4 | real-actor port | - | - | - |
| small-camera | refs-tools 5 | gpu-core post chain | - | - | - |
| baku-ready | refs-tools 6; also measures one detailed prop built both ways, in Blender and in Three.js code (tokens, time, look), because the owner made Blender the default for detailed models on 2026-12-25 | scripts port (setup) | - | - | - |
| baku-sims | refs-tools 7 | film-stage volumetrics; whoever ports `vdb.ts` must also fix its fire colour, which depends on earlier frames | - | - | - |
| effects-lessons | refs-tools 8 | film-stage surfaces and volumetrics | - | - | - |
| studio-motion | refs-tools, transitions.dev | part of blood-studio, already sent to its worker | - | - | - |
| wind | refs-water-sky 1 | gpu-core; must be ready before grass, trees and rain | - | - | - |
| sea | refs-water-sky 2 | gpu-core, wind; a photographed sky until sky-air is done | - | - | - |
| sky-air | refs-water-sky 3 | gpu-core, film-stage lights and shadows, an agreed brightness scale | - | - | - |
| sky-clouds | refs-water-sky 4 | sky-air, wind, a film renderer that gives colour and depth for each of its pictures | - | - | - |
| underwater | refs-water-sky 5 and 6 | sea, shadows, a post chain with two depths; at the shore also shore | - | - | - |
| shore | refs-water-sky 6 | sea, shadows, a store for saved states agreed with film-physics | - | - | - |
| storm | refs-water-sky 7 | sky-clouds; the bolt and its timing can start earlier | - | - | - |
| float | refs-water-sky 8 | sea, blood-core, film-physics | - | - | - |
| river | refs-water-sky 9 | film-stage water (`createRiverWater`) | - | - | - |
| cloud-light-cache | refs-water-sky 10 | film-stage volumetrics, and only if found slow | - | - | - |
| path-trace | refs-engines 1 | film materials moved to standard, physical or node materials; reference stills only | - | - | - |
| baked-cloth | refs-engines 2 | film-physics, `cloth.ts` | - | - | - |
| forest-light | refs-engines 3 | film-stage nature and shadows; built together with tree-distance | - | - | - |
| break-solids | refs-engines 4 | film-physics | - | - | - |
| waterfall | refs-engines 5 | one picture of the upstream fall (GPU), river | - | - | - |
| three-parts | refs-engines 6 | comes with the port of `bounce.ts` and `post.ts` (for example `GTAONode` for `n8ao`) | - | - | - |
| fire | refs-nature-vfx 1 | gpu-core, wind, scene depth and bloom | - | - | - |
| tree-tool | refs-nature-vfx 2a | scripts port; one oak first | - | - | - |
| tree-look | refs-nature-vfx 2b | tree-tool, gpu-core, wind, `createFoliageMaterial`, shadows; the bark and leaf light of ProcThreeTree exist only for WebGL and are written again in TSL | - | - | - |
| tree-distance | refs-nature-vfx 2c | tree-look; built together with forest-light | - | - | - |
| rock | refs-nature-vfx 3 | gpu-core, the asset script | - | - | - |
| ground-plants | refs-nature-vfx 4 | gpu-core; all but moss also wind and the ported grass | - | - | - |
| food | refs-nature-vfx 5 | gpu-core with 3D noise, film-props | - | - | - |
| blast-surroundings | refs-nature-vfx 6 | film-stage volumetrics and particles; dust agreed with break-solids | - | - | - |
| water-column | refs-nature-vfx 7 | sea, particles | - | - | - |
| bridges-walls | refs-nature-vfx 8 | film-props materials; film-physics for falling walls | - | - | - |
| gaits | refs-nature-vfx 9 | film-props; real-actor for steps | - | - | - |

**Tree pictures, decided 2026-12-25:** the port keeps one kind, the octahedral one (`impostor-octahedral.ts`). It takes the new trees as they are and already has a shadow caster. `buildImpostorForest` (turntable) and `createTreeImpostorAtlas` (`grass.ts`) are removed once the octahedral kind has several tree kinds in one forest, 260 m pieces and a fade for each tree. Until those three work and the pictures are at least as good, nothing is removed.

## Waiting on wave 0

- gpu-core decision: our own SMAA (`060fb51d`) stays, because three.js `SMAANode` does not say when its lookup tables are loaded and the first frame could miss its smoothing. Condition: a test shows it equals `SMAANode` once those tables are loaded; without that proof the commit is reverted.
- For the film-stage and film-worlds workers, still reaching into three.js or shared globals: `nature.ts` (`_listeners`, `__gohansKtx2Loader`), `grass.ts` (`_renderer`), `bc3.ts` (backend), `assets.ts`, `bounce.ts`, `lookdev.ts` (`__gohansKtx2Loader`), and the checks for replaced methods in `shadows.ts`, `assets.ts`, `set-kit.ts`. Replace them with public interfaces; ADR 0016 lists what gpu-core keeps and why.
- Needs gpu-core and golden: film-stage (materials, nature, water / lights, shadows, sky, volumetrics / transitions, titles, grade), film-props, film-worlds, real-actor, camera-lab, templates/real-film, blood-studio viewer.
- The 3D views of Blood Studio draw with WebGPU: after its Blood version is merged. How films reach Live Studio's renderer with WebGPU: see the owner's rule at the top.
- Last: skills and docs.

## Faults in our own picture code, for the category that ports it

Reported by the surveys from reading or measuring; confirm before fixing. A fix changes the picture on purpose, so show it beside the original.

- `createFftOcean`: waves about four times too high (4.6 m at 8 m/s; the published formula gives about 1.0 m).
- `sampleHeight`: follows a smaller sea than the one drawn, so boats do not sit in the visible water.
- Rain streaks have a fixed length and ignore the shutter. Rain and snow jump when the wind changes.
- `createUnderwaterGodRays` disappears behind any object in front of its back wall.
- `vdb.ts`: with 16-bit textures the fire colour depends on which frames were shown before.
- `createTreeImpostorAtlas` (`grass.ts:832`, used by `createForest`) has a fixed lamp baked in, so its distant trees ignore the sun and shadows of the scene.
- `forest.ts:422` lets light through leaves that are in shadow; line 474 stops distant trees receiving shadows.

## Decisions

- World files for golden: 212 of 921 world parts draw without files. The missing Poly Haven and ambientCG files (both CC0) are fetched, slowly and one at a time, as a queued job of its own after golden's first capture, into `E:/mc-webgpu/scratch/golden/`, never into another checkout's vault; list the total size first and tell the coordinator if it passes 20 GB. Sketchfab, Fab, Mixamo and film-made files are not fetched: they need a login or belong to films. Those parts use stand-in shapes where that still tests the code; the rest stays listed as a gap with its reason.

## 3D work written in Blood, found 2026-12-25

Read only from their README files, nothing run. All were created after 21 December 2026. three.js stays for the port; look at these again when the port is done, or earlier where one solves a problem at hand.

- `juanpimg/blood.3d` (MIT, Blood 0.0.19): claims the functions of three.js r188, WebGL2 and WebGPU from WebAssembly, same pictures bit for bit. The only one that aims at three.js itself.
- `spacemandev-git/bones-games-engine` (MIT): AI-first game engine, native and WebGPU, with foliage, terrain, sky and fluid.
- `tuancookiez-hub/bloodyframes` (MIT, Windows first): videos from code with simple 3D scenes; its 3D drawing is C. Worth reading for sound.
- `Joseluk/bgpu` (MIT): port of wgpu to Blood; Vulkan, Direct3D 12, Metal, OpenGL.

## Reference: a large WebGL city

`terminum-labs/boris-bikes` (MIT code, read at `2a1f3b22` on 2026-12-25, nothing run): a cycling game of London on three.js r188 with `WebGLRenderer`. No Blood, no WebGPU. Its lighting rewrites `THREE.ShaderChunk` and uses `onBeforeCompile`, so the code cannot move to WebGPU as it is; only the ideas can, rewritten in TSL. Read for film-worlds and film-stage:

- `docs/LIGHT.md`: a town map for skylight, bounced sun and lamps; three ranges of sun shadow; mirrors of buildings in glass and wet ground.
- `docs/FILM.md`: film shot from data, 12 moments averaged per frame for motion blur and smooth edges, finished shots kept so a stopped job continues.
- `docs/MEMORY.md`: the page drops its own copies of shapes and pictures after the first draw.

Models and map data have their own licences (CC BY, CC0, OpenStreetMap ODbL): check each before taking any.
