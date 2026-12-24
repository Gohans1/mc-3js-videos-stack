# Survey: tools and skills

Nine repositories, read on 2026-12-25. Details, licences and commits are in `reference-repos/`; programs for the owner's computer are in `install-later/`. No product code was changed.

## Where each one belongs

| Repository | Verdict in one line | In the repository | Owner's computer |
| --- | --- | --- | --- |
| azakhary/humanoit | Take its hair light and short cuts; its people carry Epic's licence | parts | yes, owner and AI |
| gokayfem/glsl-studies | Already used; move the pin from 547 to 653 studies | yes | no |
| NVlabs/nanolize | Take the small real camera and the test against photographs; the system cannot run here | parts | no |
| anomalyco/baku | Our skill equals the newest release; the next one breaks our recipes | skill, already here | yes, AI |
| gokayfem/shader-skills | Our skill is this; add one guide and three text changes | parts | no |
| MengTo/Skills | Most is already here; adapt four texts, add no new skill | ideas | no |
| Jakubantalik/transitions.dev | A few timing rules for Blood Studio; none of the code | numbers | no |
| Bndrwe/bob | Baku covers its jobs | no | optional, AI |
| DeepanshuMishraa/sheet | Designs web pages, which we do not make | no | skip |

**bob, Baku or Blender?** Baku alone is enough. bob is better at exact hard parts such as gears, threads and clean cuts. Baku is better at everything with textures, sculpting, baking, simulation or repair. Plain Blender stays only for building MPFB and Rocketbox people. The full table is in `reference-repos/Bndrwe__bob.md`.

## Categories to build, best first

### 1. hair-light: hair that shades itself and the face

- **Gain:** believable people in close shots. Hair gets a dark inside and a soft shadow on forehead, neck and collar. Now every root is equally dark, whatever lies above it.
- **Source:** humanoit `31ebd492`, `src/hair-studio/locks/optics.js` (`densityGrid`), `strand-light.js`, `strand-shadow.js`, `short-cuts.js`.
- **Target:** new `packages/real-actor/src/hair-light.ts`; changes in `fur.ts`, `skin.ts`, `strand-hair.ts`; tests beside the existing fur tests.
- **Replaces:** the constant `uRootShade` darkening for scalp hair. Animal fur may keep it until compared.
- **New weight:** no dependency. One 3D texture per hairstyle, rebuilt when hair moves. Not measured.
- **Licence:** MIT notice of "Avetis Zakharyan and Humanoit contributors".
- **Compare:** one `growStrandHair` person, same pose and camera, in three lights: sun from above, side, behind. Add a five-second head turn. Look for the shadow under the fringe, a dark parting, and no flicker. Draw the turn forwards and in shuffled order: frames must be identical. Record frame time and memory.
- **Needs:** `real-actor` ported to TSL, with the shared lights and shadows.
- **First step:** the light at rest on one haircut. Then movement. Then the four new cuts. Sorted transparent strands only if edges still look wiry.

### 2. small-camera: pictures that look filmed by a real device

- **Gain:** phone, dash camera, action camera, security camera and news footage. Viewers know this look at once, and small faults hide in it.
- **Source:** nanolize `1eabee60`, `nano-code2video/harness/kit/camlike.py`, `kit/cards/camlike.md`.
- **Target:** new `packages/film-stage/src/small-camera.ts`; `post-meta.ts`; a panel entry in Blood Studio if effects are listed there.
- **Replaces:** the `cctv` screen effect.
- **New weight:** no dependency, one post pass. Not measured.
- **Licence:** Apache-2.0: keep the notice and say what was changed.
- **Compare:** the same shot walking from a room into sunlight, with the present look and with `phone`, beside a real phone clip the owner may use. The picture should be too bright for a moment and then settle.
- **Needs:** the ported post chain. The exposure curve is measured once per shot and stored, so a frame stays a function of time. Decide where it is stored together with whoever ports rendering.
- **Doubt:** the preset numbers are the author's estimates. Leave rolling shutter for later; it needs several poses per frame.

### 3. studies-refresh: 106 more studies, readable as WGSL

- **Gain:** the AI finds fogged glass, carpet footprints, wet streets and more, and can use them in the new renderer.
- **Source:** glsl-studies `fbd8580b`.
- **Target:** `scripts/real-asset/stock/optics.json` (pin), `scripts/setup_optics.ts` (index without `showcases/`), `packages/blood-studio/tools/pictures/plan.ts:32` (pinned previews), every text that says 547, and the header reader in `.claude/skills/shader-art-coding/tool/src/`.
- **New weight:** a larger optional download; nothing in a film.
- **Licence:** MIT, and the notices in `THIRD_PARTY_NOTICES.md`.
- **Compare:** port all 653. Report how many compile, and draw at least 20 beside the upstream preview at 1.2 seconds. My trial on the 106 new ones: 0 were rewritten as they are, 105 after a header rewrite, and 96 of those compiled. None were drawn.
- **Needs:** `t3/port-shader-skill-wgsl` merged. This adds to that category and does not repeat it.

### 4. baku-ready: safe now, Blood later

- **Gain:** model work does not break on the next Baku update, and setup stops changing global folders.
- **Source:** Baku v0.7.5 and development commit `6c7a8b8b`.
- **Target:** `scripts/baku.ts`, `scripts/setup_check_probes.ts`, `.claude/skills/baku-handoff/SKILL.md`, `skill-data/core/references/baku.md`.
- **Now:** pin 0.7.5, remove the global skill copies and warnings, read the card's real memory instead of assuming 6 GB.
- **Later:** the four recipes as `.blood` files, once a Windows release supports them.
- **New weight and licence:** none. Run `ba` as a program; never link it.
- **Compare:** same recipe, same model, before and after. This needs a computer with `ba`, so not this one.
- **Needs:** the port of `scripts`. It should not port the JavaScript recipes to something else first.

### 5. craft-notes: fewer wrong repairs

- **Gain:** the AI finds why a hand, foot or shadow looks wrong before changing numbers, and compares pictures more fairly.
- **Source:** MengTo `e822e1e0` (four skills), nanolize `docs/PHOTO.md` and `LIMITATIONS.md`, shader-skills `6b5b79a6` (four files).
- **Target:** `skill-data/core/references/film.md`, `.claude/skills/analyze-ref-video/SKILL.md`, `.claude/skills/compare-video/references/qa-workflow.md`, and the four files in `.claude/skills/shader-art-coding/`.
- **New weight:** a few pages of text. No new skill.
- **Licence:** the MIT notice for the shader texts is already here. The rest is written in our own words.
- **Compare:** give two fresh agents the same broken hand grip, one with the notes and one without.
- **Needs:** nothing except the shader files, which wait for the shader-skill merge. Could be done today.

### 6. studio-motion: a checklist, not a build

Give the six timing rules in `reference-repos/Jakubantalik__transitions.dev.md` to the agent polishing Blood Studio. Use Blood's own springs. No separate category is needed.

## Doubtful

| Idea | Source | Doubt |
| --- | --- | --- |
| Numbers that tell a render from photographs | nanolize `kit/photostats.py` | Its own notes say most render frames get no remark, and it needs about 20 fitting photographs per film. Try it on finished frames before building |
| Ice and crystal ray tracer | MengTo `tide-crystal.mjs`, `frost-energy.mjs` | Pretty, but only a few films need ice. Build it when a film asks |
| Transparent, sorted hair strands | humanoit `strand-spans.js` | Much code. Do it only if category 1 is not enough |
| Humanoit people imported by command | humanoit exports | Licence keeps the files out of the repository, and its hair and skin look plainer after export. Try one by hand first |
| bob as a second modeller | bob | Two ways to do one thing |

## Skills

No complete new skill is worth adding. Worth adapting, by name: `character-rig`, `animate-human-and-robot-hands`, `video-to-animations` and one rule from `aaa-realism-persistence` (MengTo), and the newer `shader-art-coding` texts (gokayfem). Not worth it: `nano-coding` and `nano-code2video` (nanolize), the four `transitions-*` skills, `sheet-design-guide`, `bob`, and the twelve `humanoit-*` skills, which need their program.

## Report

**What now works:** nothing in the product changed. The survey, nine repository files, four install notes and `upstream.json` are written.

**Evidence**

- All nine repositories were cloned to `E:\mc-webgpu\ref\repos` and read at the commits in `upstream.json`.
- `diff` shows our Baku skill equals v0.7.5, and our shader skill equals upstream `b57fd2695` plus our edits.
- The WGSL porter was built in a scratch folder and run on 106 studies: 105 rewritten after a header change, 96 compiled in Chrome's WebGPU.
- Pictures and output: `E:\mc-webgpu\scratch\refs\tools`.

**What does not work or was not done**

- No downloaded program was run: Baku, bob, Sheet and Humanoit are judged from source, documents and their own pictures.
- The ported studies were not drawn. The job waited in the graphics card queue behind other agents.
- No speed or memory of any proposed part was measured.
- The two WebGPU worlds in shader-skills and the hosted transitions.dev demos were not looked at.

**Ledger rows changed:** none.

**Friction logged:** none. The scratch build with Blood 0.0.22 worked on the first try.

**Commits:** see `git log -- docs/port/refs/refs-tools.md`.
