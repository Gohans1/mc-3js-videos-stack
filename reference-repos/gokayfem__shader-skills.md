# gokayfem/shader-skills

**Verdict: already have, take parts.** Our `shader-art-coding` skill is this repository. Bring in one new guide and three small text changes from 13 and 14 December.

## What it is

An agent skill with a tested GLSL library, examples and tools for writing procedural shaders. It also holds two complete WebGPU worlds and a gallery.

## What we take

Our copy equals upstream commit `b57fd2695` plus our own edits. That was checked by comparing the two folders. Upstream has moved since:

| Upstream | Goes to | Why |
| --- | --- | --- |
| `references/cinematic-shots.md` | `.claude/skills/shader-art-coding/references/cinematic-shots.md` | Six motion tests for film shots, for example that a planted foot, its shadow and a highlight agree at the same shutter time. It also says what may be computed once, per frame or per view. Our skill has nothing on this. Rewrite its WebGL2 player part for WebGPU |
| `references/frame-budgets.md`, section "Compare two versions of a shader" | same file | Warm up, then time in the order original, new, new, original; report median and p95. The port needs exactly this for its speed numbers |
| `references/shader-workflow.md`, section 5 | same file | Predict one cause before changing something, then check a second view that was not tuned |
| `SKILL.md`, steps 3 and 4 | same file | Points to the three texts above. **Drop its new lines about `showcases/`** (lines 47 to 50, the catalogue and `build_showcases.py`), because we leave that folder out |

## What we leave out

- `skills/shader-art-coding/showcases/`: 347 finished shaders, 317 of them with a version from before, and a catalogue and viewer. They compare library functions that the running `shader-skill` category already ports and draws. The same shaders are in glsl-studies under `showcases/`.
- `worlds/`: two complete WebGPU worlds. **The verdict is in the survey refs-water-sky**, `docs/port/refs/refs-water-sky.md`. In short: `worlds/landscape-engine` is MIT, copyright SamG-Coder, written in Rust with about 12,400 lines of WGSL, and explains its wet ground in `docs/wetness.md`; `worlds/dive` is MIT, copyright Maksymilian Dendura.
- The upstream `scripts/glsl_tools.py`. Ours adds two things, and the port replaces it with a Blood tool.
- `adapters/`, `prompts/`, `.claude-plugin/`: the same skill packed for other agents.
- `evals/`, `tests/`: twelve tasks that test the skill, and tests of its tool. The port tests our own tool.
- `gallery/`: the website's copies of the scenes in the skill's `multipass/` and `templates/`, which we have. Its folder `native-showcases/` is different: 13 of those scenes with new light and surfaces, for example a leaf after rain and a winter ridge. Mostly only the last drawing step changed. Leave them: they are other pictures of the same techniques, in GLSL, and our WGSL scenes come from the skill. The notes in each folder are worth a look when a film uses that scene. I read the notes' openings and compared the files; none was drawn.

## Weight

A few short texts in the skill, nothing in a film. The source is 57 MB.

## Fit

MIT. The notice is already in our `LICENSE`, and sources are listed in our `CREDITS.md`. GLSL for WebGL2. Library functions depend on time and position; the feedback examples step forward. Active: last change 14 December.

**What needs WGSL:** nothing more. The branch `t3/port-shader-skill-wgsl` already has the library modules, templates and scenes in WGSL, and upstream has not changed a library function since our base.

## Evidence

Read commit `6b5b79a6`. Compared both folders file by file with `diff`, against upstream and against the base. Read the changed parts of the four files. No upstream script was run.

## Following upstream

- Repository: https://github.com/gokayfem/shader-skills, branch `main`
- Judged: `6b5b79a60355a65126fede68501b22306bfc43be`, 2026-12-14. The latest versioned release, v3.0.0 (2026-11-19), is older than both this and our base.
- Our base: `b57fd269565ac76c9a53acea7cf9fced1c74ba43`, 2026-12-11

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `skills/shader-art-coding/` | `.claude/skills/shader-art-coding/` | copied, in the repository |
| the four files in the first table | same paths | to be adapted, proposed |

**Keep:** our "mc-films / Three.js r187" section in `SKILL.md`; the unbounded cosine check and the Windows compiler lookup in `scripts/glsl_tools.py`; `CREDITS.md`, `LICENSE`, `references/mc-films-threejs-bridge.md` and `references/sota-webgl2-ecosystem-catalog.md`, which exist only here; and `wgsl/` and `tool/` once the port lands.

**Update:** `git diff 6b5b79a6..HEAD -- skills/shader-art-coding`. A changed file in `glsl/` has to be ported again with `shader port`. Then run `shader check`, which compiles the whole skill in Chrome.
