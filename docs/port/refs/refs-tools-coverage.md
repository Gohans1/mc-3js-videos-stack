# Coverage: every folder of the nine repositories

Made by comparing `git ls-tree` of each clone, at the commit named below, with a list of verdicts. It covers folders at the first and second level. The script stops if a folder has no row, and it passed: **627 folders, none without a verdict.**

A row here says what the verdict is, not how closely the folder was read. The linked files say that.

**What was missing before.** In the version sent to review round 2, this many folder names did not appear anywhere in the documents about their repository. Many sat inside a folder that was judged as a whole; others, such as Humanoit's `src/skin`, were a real gap.

| Repository | Folders | Not named before | Without a verdict now |
| --- | --- | --- | --- |
| NVlabs/nanolize | 29 | 16 | 0 |
| azakhary/humanoit | 123 | 65 | 0 |
| gokayfem/glsl-studies | 182 | 76 | 0 |
| gokayfem/shader-skills | 40 | 30 | 0 |
| anomalyco/baku | 75 | 58 | 0 |
| MengTo/Skills | 16 | 1 | 0 |
| Jakubantalik/transitions.dev | 109 | 90 | 0 |
| Bndrwe/bob | 35 | 26 | 0 |
| DeepanshuMishraa/sheet | 18 | 12 | 0 |
| **Together** | **627** | **374** | **0** |

## NVlabs/nanolize

Commit `1eabee60`, 29 folders. Details: [refs-tools-nanolize-cards.md](refs-tools-nanolize-cards.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `nano-code2video` with `harness` | **take parts** | The table lists every folder and program inside |
| `nano-code2video/skill` | **leave** | One guide per renderer; `mc-films` and `cinetic` go further |
| `nano-skill` | **leave** | Asks for shorter code |
| `nanolize` with `assets`, `compiled`, `job_tools`, `prompts`, `runners`, `skills`, `strategies`, `tokenizer` | **leave** | The tool that shrinks Python repositories. Judged by its README and file list |
| `.agents` with `plugins`; `.antigravity-plugin`; `.claude-plugin`; `.codex-plugin`; `.pi` with `extensions` | **leave** | The same skills packed for five AI programs |
| `docs` with `assets`, `data`, `design`, `examples`; `scripts`; `tests` | **leave** | Guides, pictures, examples and tests of the shrinking tool |
| `.github` with `workflows` | **leave** | Its own build, release and issue settings |

## azakhary/humanoit

Commit `31ebd492`, 123 folders. Details: [refs-tools-humanoit.md](refs-tools-humanoit.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `src` | **take parts** | See the next rows |
| `src/skin` | **take** | Category `skin` |
| `src/hair-studio` | **take parts** | Category `hair-light` |
| `src/portrait` | **take parts** | Lip relief, hairline, hair roots; iris and eye veins doubtful |
| `src/clothing` | **take one** | `shader-wool.js`; two files never, the rest leave |
| `src/extremities`, `src/motion` | **doubtful** | Hand veins, pale knuckles and tendons; face movement from video. Speech to face movement: leave, Epic's models |
| `src/dynamics` | **idea only** | Finger pads, soles, carried load |
| `src/body`, `src/head`, `src/lips`, `src/precision`, `src/studio` | **leave** | Reasons in the table |
| `src/app`, `src/assembly`, `src/automation`, `src/character`, `src/conform`, `src/content`, `src/dna`, `src/epic`, `src/math`, `src/platform`, `src/posing`, `src/presets`, `src/rig`, `src/skirt`, `src/state`, `src/survey`, `src/wardrobe`, `src/wizard` | **leave** | Editor, Epic's data, or tied to its own body |
| `public` with `body`, `hair-bust`, `hair-solver`, `licenses`, `studio`, `thumbs`, `wizard` | **leave** | Packed data: `body` Meta's body (Apache-2.0), `hair-solver` AnyHair (Apache-2.0) with a noncommercial model beside it, `hair-bust`, `studio` maps, `thumbs` not free, `wizard`; `licenses` was read |
| `community` with `accessories`, `characters`, `feet`, `hands` | **leave** | Presets by users for its own characters |
| `companion` with `macos`, `windows`; `deploy`; `mcp`; `services` with `character-body`, `character-dna`, `character-head`, `character-maps`, `character-rig`, `character-tools`, `character`, `hair-python` | **leave** | The helper program, its services (among them `speech.mjs`, see `scripts/speech`), its MCP server and the website's setup |
| `scripts/speech` | **leave** | Turns recorded speech into face movement and blinks. The models are Epic's and the file `face.bin` it needs is not supplied |
| `scripts` with `body`, `character-runtime`, `cloth-bake`, `clothing-cards`, `conform`, `eyes`, `face-proof`, `fit`, `hair-studio`, `head`, `lip-scan`, `portrait`, `posing`, `precision`, `qa`, `rig`, `skin`, `skirt`, `wardrobe` | **leave** | Tools that prepare its own data. `scripts/skin` and `scripts/eyes` only take test pictures; there is no thickness bake we could use |
| `skills` with `humanoit-anime`, `humanoit-body`, `humanoit-clothing`, `humanoit-face`, `humanoit-feet`, `humanoit-fitting`, `humanoit-hair`, `humanoit-hands`, `humanoit-smoothing`, `humanoit-stylization`, `humanoit-tripo`, `humanoit-wizard` | **leave** | Twelve guides that need the editor |
| `docs` with `images` | **leave** | Guides of the program; the ones on licence, use, hair, Companion and MCP were read |
| `tests` with `app`, `body`, `character-runtime`, `clothing`, `companion`, `conform`, `dna`, `dynamics`, `epic`, `extremities`, `fixtures`, `hair-studio`, `head`, `lips`, `motion`, `platform`, `portrait`, `posing`, `rig`, `skirt`, `state`, `studio`, `survey`, `wardrobe`, `wizard` | **leave** | Tests of the parts above. Bring over the matching test when a part is taken |
| `.github` with `ISSUE_TEMPLATE`, `workflows` | **leave** | Its own build, release and issue settings |

## gokayfem/glsl-studies

Commit `fbd8580b`, 182 folders. Details: [gokayfem__glsl-studies.md](../../../reference-repos/gokayfem__glsl-studies.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `astronomy`; `collective`; `coupled`; `everyday`; `fluids`; `growth`; `locomotion`; `memory`; `microscopic`; `resonance` | **use** | The ten new groups |
| `animal`; `ceramics`; `construction`; `deformation`; `electronics`; `fibres`; `foams`; `food`; `fungi_marine`; `fur`; `granular`; `ice`; `interfaces`; `leaves`; `liquids`; `materials`; `mechanical`; `metals`; `minerals`; `optics`; `plants`; `print`; `sculpt`; `skin`; `terrain`; `textiles`; `thermal`; `urban`; `vfx_animated`; `vfx_palette`; `vfx_realistic`; `vfx_stylized`; `volumes`; `wear` | **have** | Already in our index; not changed upstream |
| `lib/` inside: animal, astronomy, ceramics, collective, construction, coupled, deformation, electronics, everyday, fibres, fluids, foams, food, fungi_marine, fur, granular, growth, ice, leaves, liquids, locomotion, mechanical, memory, metals, microscopic, minerals, optics, plants, print, resonance, skin, terrain, textiles, thermal, urban, vfx_animated, vfx_palette, vfx_realistic, vfx_stylized, wear; `interfaces/animated`, `interfaces/lib`; `materials/animated`, `materials/lib`; `sculpt/animated`, `sculpt/lib`; `volumes/animated`, `volumes/lib` | **use** | The studies themselves |
| `common` with `checks`, `examples`; `fibres/review`; `fur/review`; `interfaces/checks`, `interfaces/examples`; `review` with `studies-101-150`; `sculpt/examples`, `sculpt/operators`; `showcases/examples`; `volumes/checks`, `volumes/examples` | **leave** | Shared pieces, tests, examples and review notes. Each finished study carries its own copy of the shared code |
| `showcases` with `architecture`, `atmosphere`, `camera`, `color`, `common`, `debug`, `domain`, `foliage`, `hash`, `intersect`, `multipass`, `noise`, `operators`, `pattern`, `post`, `raymarch`, `relativity`, `sdf2d`, `sdf3d`, `shading`, `splat`, `temporal`, `tonemap`, `transfer`, `volume`, `water`, `world` | **leave** | 348 comparison shaders of shader-skills' library |
| `previews` with `animal`, `astronomy`, `ceramics`, `collective`, `construction`, `coupled`, `deformation`, `electronics`, `everyday`, `fibres`, `fluids`, `foams`, `food`, `fungi_marine`, `fur`, `granular`, `growth`, `ice`, `interfaces`, `leaves`, `liquids`, `locomotion`, `materials`, `mechanical`, `memory`, `metals`, `microscopic`, `minerals`, `optics`, `plants`, `print`, `resonance`, `sculpt`, `skin`, `terrain`, `textiles`, `thermal`, `urban`, `vfx_animated`, `vfx_palette`, `vfx_realistic`, `vfx_stylized`, `volumes`, `wear` | **leave** | Pictures, one folder per group. Studio loads them from the web |
| `tools` | **leave** | Its Python viewer |
| `.github` with `workflows` | **leave** | Its own build, release and issue settings |

## gokayfem/shader-skills

Commit `6b5b79a6`, 40 folders. Details: [gokayfem__shader-skills.md](../../../reference-repos/gokayfem__shader-skills.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `skills` with `shader-art-coding` | **have, take four texts** | Our skill |
| `worlds` with `dive`, `landscape-engine` | **handed to refs-water-sky** | `docs/port/refs/refs-water-sky.md` |
| `gallery/native-showcases` | **leave** | Thirteen of the skill's scenes with new light and surfaces; reasons in the repository file |
| `gallery` with `alpine-cache`, `curled-leaf-transfer`, `duct-smoke`, `grass-contact`, `jfa-2d-slice`, `mesh-sdf-volume`, `reaction-diffusion`, `room-radiosity`, `sparse-volume-grid`, `temporal-slate-reed`, `tidal-inlet` | **have** | The website's copies of scenes in the skill's `multipass/` and `templates/` |
| `evals` with `backlit-cypress-lod`, `cloud-layer`, `fix-twist-holes`, `leaking-reservoir`, `neg-css-gradient`, `neg-hlsl-compute`, `neg-matplotlib-noise`, `port-webgl1`, `poster-2d`, `relightable-husk`, `sdf-still-life`, `terrain-flyover` | **leave** | Tasks that test the skill |
| `.claude-plugin`; `adapters` with `copilot`, `cursor`; `prompts` | **leave** | The same skill for other AI programs |
| `tests` | **leave** | Tests of its own tool |
| `.github` with `ISSUE_TEMPLATE`, `workflows` | **leave** | Its own build, release and issue settings |

## anomalyco/baku

Commit `6c7a8b8b`, 75 folders. Details: [anomalyco__baku.md](../../../reference-repos/anomalyco__baku.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `.opencode` with `skills` | **have** | Our copied skill, v0.7.5. The other skills in it: leave |
| `crates/ba-fluid-gpu` | **use through the program** | Smoke and liquids, category `baku-sims`. Only its file formats are read, no code is copied |
| `crates/ba-cloth-gpu` | **later, through the program** | Cloth and soft bodies, category `baku-sims` |
| `crates` with `ba-anim`, `ba-bake-gpu`, `ba-bench`, `ba-bl-ops`, `ba-blend`, `ba-chaos`, `ba-cli`, `ba-commands`, `ba-core`, `ba-daemon`, `ba-edit`, `ba-eval-gpu`, `ba-ext`, `ba-farm`, `ba-ffi`, `ba-frames`, `ba-geonodes-gpu`, `ba-hair-gpu`, `ba-imaging`, `ba-mcp`, `ba-protocol`, `ba-remesh-gpu`, `ba-remote-edit`, `ba-rigid-gpu`, `ba-scene-graph`, `ba-shape`, `ba-snow-gpu`, `ba-spec`, `ba-supervisor`, `ba-test-support`, `ba-ui-rpc`, `ufbx-write` | **leave** | The rest of the program's source, GPL. We run `ba` and never link it. Judged by name |
| `bindings` with `blood` | **leave** | Its Blood link. Linking brings the GPL with it |
| `.cargo`; `native` with `ba-cycles-worker`; `patches`; `third_party` with `iroh-blobs-0.105.0`; `tools` with `bvh`, `fbx`, `gltf` | **leave** | Parts for building the program and reading model files. Judged by name |
| `changelog`; `docs` | **leave** | Release notes, to read before each update, and a guide to its cloud farm |
| `extensions` | **leave** | Its add-ons. Judged by name |
| `tear` with `.cargo`, `src`, `tests` | **leave** | Tests of Baku itself |
| `assets` with `icons`, `logo`; `benchmarks` with `tasks`; `docker` with `baku-worker`; `site` with `assets`, `brand`, `fallback`, `fonts`, `src`, `tools`, `vendor` | **leave** | Speed tests, cloud farm, website, logos |
| `.github` with `release`, `site`, `workflows` | **leave** | Its own build, release and issue settings |

## MengTo/Skills

Commit `e822e1e0`, 16 folders. Details: [refs-tools-mengto.md](refs-tools-mengto.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `agent-skills` with `3d`, `codex`, `game-combat`, `game-development`, `illustration`, `mac-development`, `media`, `procedural-film`, `ui`, `video-editing`, `web-design`, `workflow` | **take parts** | A row for every skill in `3d`, `procedural-film`, `game-development`, `game-combat`, `media` and `video-editing`; a reason per group for `web-design`, `codex`, `illustration`, `ui`, `workflow` and `mac-development` |
| `assets` with `runtime` | **leave** | Pictures and page scripts of its catalogue |
| `scripts` | **leave** | One script that fills the catalogue |

## Jakubantalik/transitions.dev

Commit `fbd2aee2`, 109 folders. Details: [Jakubantalik__transitions.dev.md](../../../reference-repos/Jakubantalik__transitions.dev.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `skills` with `transitions-dev`, `transitions-polish` | **take numbers** | Category `studio-motion` |
| `skills/transitions-ds`, `skills/transitions-ui-generation` | **leave** | Write CSS |
| `transitions` with `3d-tilt`, `accordion`, `avatar-group-hover`, `banner-stacking`, `button-loading`, `button-press-and-hover`, `card-resize`, `card-stack-hover`, `carousel`, `checkbox-check`, `chip-add-and-remove`, `confetti-burst`, `copy-to-clipboard`, `date-picker`, `delete-with-smoky-dissolve`, `drag-drop-with-physics`, `drawer-sheet`, `dropdown-menu-morph`, `error-state-shake`, `file-dropzone`, `floating-label`, `focus-ring`, `get-pro-button`, `gooey-plus-menu`, `icon-morph`, `icon-swap`, `image-generation-placeholder`, `image-open-tilt`, `input-clear-with-dissolve`, `learn-more-hover`, `like-button`, `list-row-enter-and-exit`, `magnetic-slider`, `matrix-dot-loader`, `menu-dropdown`, `modal-open-close`, `notification-badge`, `number-pop-in`, `number-subtle-change`, `organic-shimmer`, `page-side-by-side`, `pagination`, `panel-reveal`, `pro-gradient-text`, `progress-bar`, `radio`, `rating-stars`, `reasoning-stream`, `shimmer-text`, `sidebar-collapse`, `skeleton-loader-and-reveal`, `spinner-to-check-morph`, `spinner`, `spinning-counter`, `stepper-progress`, `streaming-text`, `success-check`, `table-sort-reorder`, `tabs-sliding`, `text-states-swap`, `texts-reveal`, `thinking-states`, `to-do-reorder`, `toast-open-close`, `toggle`, `tooltip-open-close` | **leave** | The animations themselves, one page each: CSS that may not be passed on. Judged by name; the rules come from the skills |
| `agent` with `action`, `bin`, `lib`, `scripts`, `skill`, `templates`, `test`, `worker`; `build` with `ds`, `snippets`, `templates`; `cli-legacy` with `bin`; `cli` with `bin`, `free`; `refine` with `.agents`, `bin`, `scripts`, `server`; `scripts` | **leave** | Its command line, an agent that scans a code base for missing animations, and its build. All write CSS |
| `assets` with `agent`, `avatars`, `community`, `customers`, `fonts`, `proto-images`, `testimonials`, `tokens`, `ui-generation` | **leave** | Pictures and fonts of the website |
| `.githooks`; `.github` with `workflows` | **leave** | Its own build, release and issue settings |

## Bndrwe/bob

Commit `f899abce`, 35 folders. Details: [Bndrwe__bob.md](../../../reference-repos/Bndrwe__bob.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `kernel` with `proofs`, `specs`, `src`; `src`; `tools` with `blender`, `fbx`, `gpu`, `live`, `macos`, `mcp`, `metal`, `native`, `optix`, `reel`, `strip`, `text` | **leave** | The program and its exporters. Baku covers its jobs |
| `skills` with `bob` | **leave** | Useless without the program |
| `docs` with `render_compare`; `examples` with `textures` | **read in part, nothing to copy** | Guides and sample models |
| `bench` with `cases`, `fixtures`, `photoreal`, `results`, `steps`, `tasks`; `dist`; `proofs` | **leave** | Its own speed tests, proofs of its kernel and built files |
| `.github` with `workflows` | **leave** | Its own build, release and issue settings |

## DeepanshuMishraa/sheet

Commit `545069a8`, 18 folders. Details: [DeepanshuMishraa__sheet.md](../../../reference-repos/DeepanshuMishraa__sheet.md).

| Folder | Verdict | Why |
| --- | --- | --- |
| `apps` with `native`, `site`, `web` | **skip** | The program, its website and web version |
| `skills` with `sheet-design-guide` | **skip** | Only works with the program |
| `extensions` with `browser-capture` | **skip** | Copies a web page into the program |
| `benchmark` with `scripts`, `test`; `docs` with `images`, `legal` | **skip** | Speed tests and guides; installation and privacy were read |
| `.github` with `ISSUE_TEMPLATE`, `actions`, `workflows` | **leave** | Its own build, release and issue settings |
