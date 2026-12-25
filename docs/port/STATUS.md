# Port status

The orchestrator updates this after every change. Child threads branch from `webgpu-blood` and are merged after review.

Limits: 15 agents at once, all Opus 5.6 medium. RAM is the real limit: it fell to 1 GB on 2026-12-25 with 15 agents and the airport bake. Read free RAM in one step and start agents in the next, only above 4 GB. Workers run tests one package at a time.

Review: two separate reviewers per category, three for blood-studio. Each seat loops, with a fresh reviewer every round, until a round reports two blockers or fewer.

**Account limit, 2026-12-25:** every agent was cut off between 08:20 and 09:40; all were resumed by 09:57. It can happen again after about five hours of full load: resume the same threads after the reset.

**Heavy work, 2026-12-25 14:05:** stopped again. The owner said at 13:45 to go on in spite of lag; ten workers at once made the computer unusable within 15 minutes (memory below 3 GB, a queue of 20 requests on disk E:, Chrome drawing in software above normal priority). Tightened at the owner's request after Jeff, whose computer this is, complained too: one heavy job at a time, only after 20 minutes without mouse or keyboard, with 6 GB of memory free (4 GB once nobody has been there for an hour). CPU and GPU must be below 35 % for three minutes too, unless the load is seen to come only from other AI sessions while nobody has touched the computer for an hour; then a job without GPU work may run at Idle priority (added 20:05, because other sessions compile and render all evening). It stops when somebody comes back, and nothing heavy runs in the quiet hours 08:15 to 18:00.

**Order of heavy jobs:** one after the other, each by its run script under `E:/mc-webgpu/scratch/<category>/run/`: 1 blood-core; 2 gpu-core; 3 golden `run-all.ps1`; 4 shader-skill; 5 blood-studio; 6 minecraft-removal (`all.sh`); 7 golden `baseline.ps1`, best for a night; 8 live-studio-spec; 9 blind table test (runs table-972e28 and table-077ede started, one render used by the first); 10 golden `cc0.ps1`. A failed step goes back to its worker while the next job runs. Reviews by reading go on at any time.

## Wave 0, started 2026-12-25

| Category | Worker | Review | Merged |
| --- | --- | --- | --- |
| golden | 75e8d72a: all round 1 findings written, nothing compiled since dacc7684; run scripts in `E:/mc-webgpu/scratch/golden/run/`: `run-all.ps1` (20 to 40 minutes), `baseline.ps1` (2.5 to 5 hours), `cc0.ps1` (sizes, then `-Download`); the 201 old records are out of date; port side needs gpu-core; FLIP reference pair still owed | round 1: seat A 3 (local blur and lost lines pass, no way to accept an improvement, verdict not tied to baseline or code), seat B 5 (breaks when gpu-core merges, stale pictures, silent errors, 954 scenes lack files, two empty scenes); fixes written; compile, tests, `golden check`, one 3-minute capture turn and 20 scenes captured twice wait for a free computer; then two fresh reviewers | - |
| gpu-core | f408b0bc: findings of both seats, the new warm-up and the SMAA proof written, its run script is running since 21:10; `E:/mc-webgpu/scratch/gpu-core/run/run-all.ps1` (40 to 85 minutes); heavy frames were 23 % slower than WebGL at e0b002e7 | round 1: seat A 3 (halation oval, AO at frame edges, god-ray presets), seat B 4 (warm-up loses one-time work, broken shader gives a black frame, hooks share uniforms, guide gaps); worker writing fixes, runs wait; then two fresh reviewers | - |
| blood-core | done: all 22 steps passed at 06683eb2, 179 of 179 Blood tests, 96 of 97 skills cases (one differs on purpose). `mc ci` cannot pass yet: the original has the same two faults (`render-pipeline-wave4.test.ts:101`, `scripts/real-cast.ts:162`) | passed: round 1: 7 and 12; round 2: seat A 2, seat B 4; round 3: seat B 1 | yes (d1857fae) |
| blood-studio | 6fb20395: Minecraft sounds as in the original, lint findings edited, nothing compiled since 72fc22c6 (85 of 85 tests); run `E:/mc-webgpu/scratch/blood-studio/run/run-all.ps1` (14 steps, 1 to 3 hours without speed). Then: show the Content ID warning beside a sound, which until now only `find` does; report | needs 3 seats, one an ordinary user | - |
| live-studio-spec | 79f3ec13: specification corrected for the kept Minecraft sounds, player and 39 proof cases written, nothing recorded with this version; run `E:/mc-webgpu/scratch/live-studio-spec/run/run-all.ps1` (5 to 9 hours in all, resumable); the help line of `baku` was reworded on webgpu-blood on 2026-12-25 on purpose, so that one text may differ; its two own films in scratch cover the functions that need several films | - | - |
| issue-writer | 33b4ae88 on t3/blood-windows-port-prep: 7 new drafts from blood-core, 3 withdrawn (already reported or changed on purpose), 23 in all; reproductions wait for Blood 0.0.23, then one fresh review, then merge | first 19 passed in round 3 (seat A 1 blocker, seat B 0) | first 19 |
| shader-skill | 19b31674: every pair explained; run `E:/mc-webgpu/scratch/shader-skill/run/run-all.ps1` (30 to 70 minutes); report ready in `E:/mc-webgpu/scratch/shader-skill/REPORT.md` except redraw, comparison and speed; ledger rows in `ledger-rows.tsv` there, to merge after blood-core; `scripts/shader.ts` must call the new tool | two reviewers after the run | - |
| films-survey | stopped: almost all Minecraft. Branch t3/survey-film-port-needs kept, not merged | - | - |
| minecraft-removal | plan on t3/plan-minecraft-removal (e4197641): 253 delete, 182 edit, 3 move; all Minecraft sounds stay. Proof unfinished: rerun scripts, film-stage, Live Studio tests, create a film. Clip measuring returns on a realistic body (clip-catalog category), not "gone for good". 19 Minecraft films in the owner's `films/` break `bun install` after the removal: ask before moving or deleting them | plan review round 1: seat A 2 (finished), seat B 6; fixed in 986e1616; round 2 seat B: 2, both seats finished; all fixed in 6e584dd6; then the owner decided that all Minecraft sounds stay: plan and patch changed (nothing run on that version), review of that change: 2 (new machine gets no sounds from bare `setup`, mod-pack names missing in the command panel), seat finished, all five findings fixed in e4197641; open tests wait for heavy work, then merge the plan. Sounds the owner picked by hand (Favourites, Core Kit, film files) stay visible. Before stage 2 the owner answers the question about removed names in the other 26 films | - |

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
| small-camera | refs-tools 5 | gpu-core post chain, Live Studio render pipeline | - | - | - |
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

## Wave 1, started 2026-12-25 21:20

Needs only blood-core. Three start now, the others as memory allows. Compiles and tests go through `E:/mc-webgpu/scratch/owner/heavy.ps1`.

| Category | Ledger | Worker | Review | Merged |
| --- | --- | --- | --- | --- |
| scripts-find | `scripts-find.tsv` | started | - | - |
| script-desk | `script-desk.tsv` | started | - | - |
| film-physics, film-kit | `film-physics.tsv` | done on t3/film-physics: 13.5 million helper values and 170 bakes equal the original; `audio.ts` is `mc physics:cues`; the bake stays TypeScript because native Rapier moves pieces by up to 1.6 m; two rows wait for `mcmotion` | round 1: seats A and B running | - |
| scripts-assets | `scripts-assets.tsv` | - | - | - |
| scripts-sound | `scripts-sound.tsv` | - | - | - |
| scripts-ops | `scripts-ops.tsv` | - | - | - |
| clip-catalog | `clip-catalog.tsv` | - | - | - |
| Blood 0.0.23 | - | blood-core's worker moves the port to it, unpacked in `E:/mc-webgpu/toolchain`, nothing installed | - | - |

## Waiting on wave 0

- gpu-core decision: our own SMAA (`060fb51d`) stays, because three.js `SMAANode` does not say when its lookup tables are loaded and the first frame could miss its smoothing. Condition: a test shows it equals `SMAANode` once those tables are loaded; without that proof the commit is reverted.
- For the film-stage and film-worlds workers, still reaching into three.js or shared globals: `nature.ts` (`_listeners`, `__gohansKtx2Loader`), `grass.ts` (`_renderer`), `bc3.ts` (backend), `assets.ts`, `bounce.ts`, `lookdev.ts` (`__gohansKtx2Loader`), and the checks for replaced methods in `shadows.ts`, `assets.ts`, `set-kit.ts`. Replace them with public interfaces; ADR 0016 lists what gpu-core keeps and why.
- Needs gpu-core and golden: film-stage (materials, nature, water / lights, shadows, sky, volumetrics / transitions, titles, grade), film-props, film-worlds, real-actor, camera-lab, templates/real-film, blood-studio viewer.
- Needs blood-core: scripts (find, search, semantic, evals / real-asset, real-cast / sound, voice, media / review / setup, vault, ci, lint), film-physics + film-kit, clip-catalog, script-desk, blood-studio tools and perf.
- Needs live-studio-spec and blood-core: Live Studio render pipeline, server and CLI, full UI, lite UI, checks.
- Last: skills and docs, third-party, sync with origin/master, minecraft-removal, `AGENTS.md` proposals.

## Scope change 2026-12-25: no Minecraft

The owner dropped Minecraft; see the charter. 61 of the 68 surveyed film entries import a Minecraft package, so films-survey was stopped. No film project is ported, `airport-world` included: the port covers what this repository tracks and nothing else. Package work from other branches arrives only through `origin/master`. The owner also dropped Jeff's film project: nothing from `jeff/main` or its films is ported or merged. Its branch and files stay untouched.

## Faults in our own picture code, for the category that ports it

Reported by the surveys from reading or measuring; confirm before fixing. A fix changes the picture on purpose, so show it beside the original.

- `createFftOcean`: waves about four times too high (4.6 m at 8 m/s; the published formula gives about 1.0 m).
- `sampleHeight`: follows a smaller sea than the one drawn, so boats do not sit in the visible water.
- Rain streaks have a fixed length and ignore the shutter. Rain and snow jump when the wind changes.
- `createUnderwaterGodRays` disappears behind any object in front of its back wall.
- `vdb.ts`: with 16-bit textures the fire colour depends on which frames were shown before.
- `createTreeImpostorAtlas` (`grass.ts:832`, used by `createForest`) has a fixed lamp baked in, so its distant trees ignore the sun and shadows of the scene.
- `forest.ts:422` lets light through leaves that are in shadow; line 474 stops distant trees receiving shadows.

## Decisions after blood-core

- Technique demos in `templates/film/lab` (hidden change behind a pillar, live readout on a monitor, cut caps, X-ray rim, caustics, HTML overlay and captions) are written again for `templates/real-film/lab` before the Minecraft removal. Owner: the templates/real-film category.
- Clip catalogue: scripts that measure clips on the Minecraft player go with Minecraft. The `clip-catalog` category must still be able to measure new clips, on a realistic body from `real-actor`.
- Minecraft sounds stay, searchable and usable as before (owner, 2026-12-25; replaces the earlier choice to hide them). Tell live-studio-spec (its recordings must include the Minecraft tab, edition filter and "Include Minecraft"; use the new removal patch) and blood-studio (its sound list shows them) when they are woken; ledger lines of those sound files change from `minecraft` to their real disposition.
- World files for golden: 212 of 921 world parts draw without files. The missing Poly Haven and ambientCG files (both CC0) are fetched, slowly and one at a time, as a queued job of its own after golden's first capture, into `E:/mc-webgpu/scratch/golden/`, never into another checkout's vault; list the total size first and tell the coordinator if it passes 20 GB. Sketchfab, Fab, Mixamo and film-made files are not fetched: they need a login or belong to films. Those parts use stand-in shapes where that still tests the code; the rest stays listed as a gap with its reason.
- Blood Studio's packages (`app`, `server`, `cli`, `desktop`, `catalog`, `protocol`) get a `studio_` prefix once the polish is merged, because names are unique across the workspace.
- `mc blood verify` stays red until Blood Studio's 76 lint findings are fixed by its own category.

## 3D work written in Blood, found 2026-12-25

Read only from their README files, nothing run. All were created after 21 December 2026. three.js stays for the port; look at these again when the port is done, or earlier where one solves a problem at hand.

- `juanpimg/blood.3d` (MIT, Blood 0.0.19): claims the functions of three.js r188, WebGL2 and WebGPU from WebAssembly, same pictures bit for bit. The only one that aims at three.js itself.
- `spacemandev-git/bones-games-engine` (MIT): AI-first game engine, native and WebGPU, with foliage, terrain, sky and fluid.
- `tuancookiez-hub/bloodyframes` (MIT, Windows first): videos from code with simple 3D scenes; its 3D drawing is C. Worth reading for the Live Studio render pipeline and sound.
- `Joseluk/bgpu` (MIT): port of wgpu to Blood; Vulkan, Direct3D 12, Metal, OpenGL.

## Reference: a large WebGL city

`terminum-labs/boris-bikes` (MIT code, read at `2a1f3b22` on 2026-12-25, nothing run): a cycling game of London on three.js r188 with `WebGLRenderer`. No Blood, no WebGPU. Its lighting rewrites `THREE.ShaderChunk` and uses `onBeforeCompile`, so the code cannot move to WebGPU as it is; only the ideas can, rewritten in TSL. Read for film-worlds and film-stage:

- `docs/LIGHT.md`: a town map for skylight, bounced sun and lamps; three ranges of sun shadow; mirrors of buildings in glass and wet ground.
- `docs/FILM.md`: film shot from data, 12 moments averaged per frame for motion blur and smooth edges, finished shots kept so a stopped job continues.
- `docs/MEMORY.md`: the page drops its own copies of shapes and pictures after the first draw.

Models and map data have their own licences (CC BY, CC0, OpenStreetMap ODbL): check each before taking any.

## Open points

- About 60 local films in the owner's `donkey-film` checkout are untracked and built on an older package layout.
- The running review links and Live Studio on 4377 are not ours: leave them.
- Backup made 2026-12-25 in `E:\mc-webgpu\films-legacy`: `source` is a local-only git repository with the text source of all 63 film folders, airport-world, and the uncommitted packages, scripts and templates of the film checkout. `unpushed-branches.bundle` holds donkey-film and airport-world. Assets, renders and media are not in it. No more copies: the owner said to leave unrelated projects alone.
- `films-legacy/lion_edit` also holds the scripts and text of lion_edit's projects, scripts and pipelines (that folder is not in git). Voice takes, sound and video are not copied; files named like secrets were left out.
