# Survey: tools and skills

Nine repositories, read on 2026-12-25 and corrected after three review rounds. Details, licences and commits are in `reference-repos/`; programs for the owner's computer are in `install-later/`. No product code was changed. Source sizes in those files are the files at the judged commit, without Git history.

Four long tables stand on their own: [nanolize: cards, programs, branches](refs-tools-nanolize-cards.md), [every MengTo skill](refs-tools-mengto.md), [every Humanoit folder](refs-tools-humanoit.md), and [the coverage list](refs-tools-coverage.md), which names every folder of the nine repositories down to the second level and says where its verdict is.

## Where each one belongs

| Repository | Verdict in one line | In the repository | Owner's computer |
| --- | --- | --- | --- |
| NVlabs/nanolize | Take its findings on why pictures look rendered, and the small real camera; the system cannot run here | parts | no |
| azakhary/humanoit | Take its skin (relief, creases, shadow edges, thickness), hair light, short cuts and knit pattern; its MetaHuman people carry Epic's licence, which does not allow training or testing AI with them | parts | yes, owner and AI |
| gokayfem/glsl-studies | Already used; move the pin from 547 to 653 studies, and repair the updater first | yes | no |
| anomalyco/baku | Our skill equals the newest release; a coming release breaks our recipes. Its smoke and liquids are worth playing in films | skill, already here; a player for its files | yes, AI |
| MengTo/Skills | Most is already here; take lessons on judging, hands, rooms, fire and lightning, and the frost growth code | parts | no |
| gokayfem/shader-skills | Our skill is this; add one guide and three text changes | parts | no |
| Jakubantalik/transitions.dev | A few timing rules for Blood Studio; none of the code | numbers | no |
| Bndrwe/bob | A capable small modeller, but Baku covers its jobs | no | optional, AI |
| DeepanshuMishraa/sheet | Designs web pages, which we do not make | no | skip |

**bob, Baku or Blender?** Baku alone is enough. bob is better at exact hard parts such as gears, threads and clean cuts. Baku is better at sculpting, baking light, simulation and repair. Plain Blender stays only for building MPFB and Rocketbox people. The full table is in `reference-repos/Bndrwe__bob.md`.

## Categories to build, best first

### 1. craft-notes: know why a picture looks rendered

- **Gain:** the AI builds with the right faults from the start, finds what gives a picture away, and stops repairing the wrong thing. It needs nothing from the port, so it can be done today.
- **First part, the most useful:** the list "Why a frame looks rendered" in [the nanolize table](refs-tools-nanolize-cards.md). It covers order, sameness, edges, gloss, contact, colour, size and history, with the votes that limit it. Put **the wear rules** from the same table beside it: where age shows, how big a mark is, and which light shows it. The same table says which numbers were measured by the authors and which are opinions. Keep that difference in the guide.
- **Second part:** rules for hands and poses, the walk test for rooms, frame composition, movements large enough to be seen, food, and roads. Two about movement: air, light, machines and the far distance each move with their own loop length, chosen so that they never line up; and a long take needs something new every four to five seconds.
- **Third part, judging:** a judge must first tell known photographs from known renders. Two judges who know nothing score, and the lower score counts. One picture against one picture proves little. Change one part per round and go back if it is worse. If a flaw survives two similar changes, change the experiment. Two ways to look from nanolize's `judge/`: lay the picture beside three photographs and name at most five things that give it away, and hide one render among four pictures.
- **Source:** nanolize `1eabee60`, under `nano-code2video/harness/`: `kit/cards/{real,density,frame,light,lens,lensfilm,motion,food,paving,fitout,assets,nature,wet,qc,sim}.md`, `kit/fitout/CARD_wear.md`, `CARD_panels.md`, `kit/flora/CARD_trees.md`, `CARD_under.md`, `kit/people/CARD.md`, `kit/closeup/README.md`, `kit/graphic/CARD.md`, `judge/{TELLS,LINEUP,COLDREAD}.md`, `judge/close/`, `roles/{READINGS,DP,MOTION,SHOT}.md` and `docs/{PHOTO,LIMITATIONS}.md`; MengTo `e822e1e0`, the skills marked "take" in [its table](refs-tools-mengto.md); shader-skills `6b5b79a6`, four files.
- **Target:** `skill-data/core/references/film.md` (building), `review.md` (looking) and `camera.md`; `.claude/skills/compare-video/references/qa-workflow.md` (judging); `.claude/skills/analyze-ref-video/SKILL.md` (movement sheet); four files in `.claude/skills/shader-art-coding/`.
- **New weight:** a few pages of text. No new skill. The realism list should fit on one screen, or nobody will use it.
- **Licence:** ideas in our own words. The MIT notice for the shader texts is already here.
- **Compare:** two fresh agents dress the same empty kitchen table, one with the notes and one without; judge the pictures without knowing which is which. Repeat it with a broken hand grip.
- **Needs:** nothing, except that the four shader files wait for the shader-skill merge.

**Left for the film-stage materials port: wear that knows its place.** `film.md` now says what our functions cannot draw. Small options would close most of it:

| Function | Today | Option |
| --- | --- | --- |
| `applySurfaceWeathering`, without options | Lays grime over the whole surface, the mistake the guide warns about | Draw nothing until a layer is named |
| `applySurfaceWeathering`, a second call on one material | Returns at once, so its layers are lost without a warning | Merge the new layers into the first call, or throw |
| Its `grime` | Its "cavity" is a cell pattern in world space, not an inner corner | Read a baked occlusion attribute or map |
| Its `edgeWear` | The mask is about 0.25 / radius in metres, cut off at 1: a 4 cm mug counts as much as a 2 mm edge and is worn all over, whatever `threshold` says. It has no width | `reach` in metres, from a distance to the nearest edge stored per vertex, so that a round body stays clean and its rim wears |
| All layers | No way to say where hands and feet go | `touch`: a short list of capsules (two points, a radius, a strength) that lowers roughness on matt and raises it on gloss, and keeps dust off |
| `wetBand`, `applyGroundGrime`, the soot in `applyWeatherStreaks` | Count from world y 0 (the streaks have `groundY`, the soot ignores it) | `groundY` in all three |
| `applyGroundGrime` | Darkens only | Dull the surface too, and move it from `film-props/farm` to `film-stage/shaders` |

### 2. studies-refresh: 106 more studies, readable as WGSL

- **Gain:** the AI finds fogged glass, carpet footprints, wet streets and more, and can use them in the new renderer.
- **Source:** glsl-studies `fbd8580b`.
- **Repair the updater first.** `scripts/setup_optics.ts` checks the pinned commit only when it has just cloned. If `vault/glsl-studies` exists, a new pin changes nothing, and `--check` counts files without comparing the commit. It has to compare the vault's commit with the pin, fetch and check out when they differ, and report a difference in `--check`. Until then a person must delete `vault/glsl-studies` before running setup.
- **Target:** `scripts/setup_optics.ts` as above; `scripts/real-asset/stock/optics.json` (pin); `packages/blood-studio/tools/pictures/plan.ts:32` (pinned previews); every text that says 547; the header reader in `.claude/skills/shader-art-coding/tool/src/`. Leaving out `showcases/` needs no change: the indexer already returns 653.
- **New weight:** a larger optional download; nothing in a film.
- **Licence:** MIT, and the notices in `THIRD_PARTY_NOTICES.md`. Which notice goes with which study is in `reference-repos/gokayfem__glsl-studies.md`.
- **Compare:** port all 653. Report how many compile, and draw at least 20 beside the upstream preview at 1.2 seconds. My trial on the 106 new ones: 0 were rewritten as they are, 105 after a header rewrite, and 96 of those compiled. None were drawn.
- **Needs:** `t3/port-shader-skill-wgsl` merged. This adds to that category and does not repeat it.

### 3. skin: furrows, creases, red shadow edges, light through ears

- **Gain:** every person on screen, in every shot closer than the waist: face, neck and bare hands. Skin stops looking like painted plastic: real furrows instead of round pits, creases when a face moves, a warm edge where a shadow falls on it. It comes before hair because it does not depend on the kind of hair.
- **Source:** humanoit `31ebd492`, MIT: `src/skin/relief-tile.js`, `src/skin/diffusion.js` (`shadowScatterGLSL`, `RE_Direct_Dermal`), `src/skin/motion.js` and `motion-glsl.js`, `src/portrait/lip-relief.js`. The verdict for every other skin file is in [the Humanoit table](refs-tools-humanoit.md).
- **Target:** `packages/real-actor/src/skin.ts`; a new `skin-creases.ts` for creases and lips; the scripts that prepare a person, `scripts/real-cast/`, for the mask and the thickness; `characters.ts` and `actor-fx.ts`, so that the weave stays off bare skin.
- **Steps, each useful alone:**

| Step | What | What our people need for it |
| --- | --- | --- |
| 0 | **Bare-skin mask for Rocketbox bodies.** Skin goes inside it, fabric weave outside it | See "The bare-skin mask" below. Does not exist. MPFB people need none: their skin is a mesh of its own |
| 1 | Relief tile, applied in metres from three sides; when detail gets smaller than a pixel, make the skin rougher instead of smoother | The position of each point in the rest pose, which every mesh has |
| 2 | Red edge on shadows, for any light that casts one | The shadow map of the light, from the ported lights |
| 3 | Creases and lip furrows | **Face coordinates**: where eyes, mouth corners, nose and chin lie on each kind of head (one set for MPFB, one for Rocketbox), and a short list from our expression names to upstream's. Neither exists |
| 4 | Light through ears, nostrils and fingers | **A thickness for each point**, measured once by sending a line inwards through the resting mesh. Does not exist. Upstream ships only the finished numbers for its own bodies. Baku can also bake a thickness map (`ba bake.maps`, `SKILL.md:54`), but then preparing a person needs Baku; our own small bake does not |

- **A small part of step 1:** pale hairs on the cheek catch light at the edge of the face. Upstream adds one line for it (`skinFuzzWeight` in `diffusion.js`). We have nothing like it on people. Take it, weak, and compare it at the edge of a cheek against a dark wall.
- **How it stays a function of time:** steps 0, 1, 2 and 4 are fixed at rest or read the current light. Step 3 reads the expression of the frame's own time.
- **Replaces:** `raSkinPoreField`, and the guess in `raSkinBackTranslucency` once step 4 exists. The table for soft light and the oil layer stay: they equal upstream's. The mask also ends a fault of today: `castHuman` lays twill over the whole body picture, bare hands included.
- **New weight:** no dependency. One small one-channel picture per Rocketbox body for step 0, one 512 × 512 picture for step 1, eight more looks into the shadow map per skin pixel for step 2, one byte per point for step 4. Speed not measured.
- **Licence:** MIT notice of "Avetis Zakharyan and Humanoit contributors". Take nothing from its maps for Epic's body, and compare on our own people, not on a MetaHuman: Epic restricts testing AI with them, see `reference-repos/azakhary__humanoit.md`.
- **Compare:** one MPFB and one Rocketbox person: cheek and back of the hand filling the picture, half body, whole body; light from the side; neutral, smiling, frowning; an ear against the sun. Before and after each step. Pores must keep their size in millimetres on face and hand, and nothing may shimmer when the camera moves away.
- **Needs:** `real-actor` ported to TSL. Share the shadow access with `hair-light`. Step 0 needs neither and can start now.

**The bare-skin mask.** A Rocketbox body has one material for clothes and bare skin together. `isSkinMesh` in `skin.ts` therefore refuses it, and only the head gets skin. Without a mask the new skin would never reach a hand.

- **Where it comes from, most likely:** two signs together, worked out once from the untouched model. First, the bones: triangles that follow the hand, finger, neck, forearm, lower leg and foot bones may be bare. Second, the colour: of those, keep what matches the skin colour of the same person's face in the original picture. `isSkin` and `onHand` in `characters.ts` already do this by hand for a few bodies, which shows that it can work. Do it before `recolorAtlas` paints the clothes.
- **What is stored:** one black and white picture in the layout of the body picture, with a soft edge of a few pixels, beside the prepared person.
- **Check by eye:** draw the mask as one flat bright colour on the person, front, back and both hands close. Look at cuffs, collar, rings and watch. Then look at the finished skin in half body and hand close-up.
- **When it fails** (gloves, skin-coloured clothes, tattoos, very dark or painted pictures): first correct the picture by hand and store that. If that does not work either, store an empty mask and note it in `cast.json`. That body then keeps today's look, weave included; its head still gets the new skin, and it is not used for close shots of hands. **When in doubt, leave a spot out:** pores on a shirt are worse than a plain wrist.

### 4. hair-light: hair that shades itself and the face

- **Gain:** believable people in close shots. Hair gets a dark inside and a soft shadow on forehead, neck and collar. Now every root is equally dark, whatever lies above it.
- **Who gains:** only people whose hair is made of strands (`growStrandHair`, `hairCardsToStrands`). Hair made of cards, which most Rocketbox and MPFB people have, stays as it is unless it is turned into strands first. **One trial could change that:** the grid only needs points with some hair at them, so it can also be filled from the cards at rest, and the card material can read it. Try it on one Rocketbox head after the first step. If it looks right, most of our people gain.
- **Source:** humanoit `31ebd492`. Light: `src/hair-studio/locks/optics.js` (`densityGrid`), `strand-light.js`, `strand-detail.js`, `strand-shadow.js`, `curves.js` (only the strand layout). Cuts: `short-cuts.js`, `src/portrait/scalp.js` (`hairline`), `src/portrait/surface.js` (`smooth`, `random`).
- **Target:** new `packages/real-actor/src/hair-light.ts`; changes in `fur.ts`, `skin.ts`, `strand-hair.ts`; tests beside the fur tests.
- **How it stays a function of time:** see "The hair grid" below.
- **Replaces:** the constant `uRootShade` for scalp hair. Animal fur may keep it until compared.
- **New weight:** no dependency. One small 3D texture per hairstyle, made once when the person loads. Not measured.
- **Licence:** MIT notice of "Avetis Zakharyan and Humanoit contributors".
- **Compare:** one `growStrandHair` person, same pose and camera, in three lights: sun from above, side, behind. Add a five-second head turn. Look for the shadow under the fringe, a dark parting, and no flicker. Draw the turn forwards and in shuffled order: frames must be identical. Record frame time and memory.
- **Needs:** `real-actor` ported to TSL, with the shared lights and shadows.
- **First step:** the light on one haircut at rest. Then the head turn. Then the four new cuts. Sorted transparent strands only if edges still look wiry.
- **Two small parts for the same worker,** both compared by looking: the knit pattern (`src/clothing/shader-wool.js`) to replace the chevrons that `actor-fx.ts` draws for `knit`, and dots where beard and brow hairs leave the skin (`src/portrait/fiber-contact.js`).

**The hair grid.** Our strands are curves that the graphics card bends, but their points also exist in ordinary memory: `Groom.data` in `fur.ts` holds the root and three control points of every strand in the head's rest pose. So:

1. When the person loads, walk along each curve on the processor, add its length to a small 3D grid around the head, and store hair density and open sky per cell. No time goes in.
2. When drawing, each point of a strand already knows its rest position: root plus curve, before turning and wind. Look the grid up there. Turn the light into the head's rest pose with the inverse of the head bone. Upstream does the same, so a new light needs no new grid.
3. The skin of the head uses its own rest position. Neck, collar and shoulders belong to other bones, so their world position is turned into the head's rest pose.
4. A frame then depends only on the pose and light at that time, which depend only on time.

**Limit:** a strand blown far from its rest place keeps the shading of its rest place. For short hair this should not show. For long loose hair there is a second step: for the frame's time, repeat the same wind formula on the processor for a fixed choice of at most 768 strands and fill the grid again. Upstream does this for its shadow and never feeds one result into the next. Do it only if the comparison shows a fault.

**Not to copy:** upstream assumes a head centred at (0, 1.61, 0.01) metres, in its cuts and also in `bakeStrandLight` in `strand-light.js`, which subtracts 1.61 and 0.01 to find out how much sky a cell sees. With another head the hair would be lit wrongly without any error. Its skin shadow assumes that light 0 is the key and light 1 the fill. Ours must use the person's own head and any of our lights.

### 5. small-camera: pictures that look filmed by a real device

- **Gain:** phone, news, dash camera, action camera and security footage. Viewers know this look at once.
- **Source:** nanolize `1eabee60`, `nano-code2video/harness/kit/camlike.py`, `kit/cards/camlike.md`. All its numbers are the author's estimates.
- **Not one pass, but four parts:** lens, shutter and focus, exposure, finish.
- **Straight kinds first: `phone` and `broadcast`.** Their lines are straight, so our normal camera is the right lens. They need these hooks:

| Part | Hook in the renderer | New or there |
| --- | --- | --- |
| Shutter | `Shutter.angle` in `packages/live-studio/src/shutter.ts` = 360 × frames per second × exposure time. At 24 fps, 1/2000 s is 4.3° and 1/50 s is 173° | there |
| Focus | Everything sharp: `dof: false` in the post options | there |
| Exposure | Read the picture small, in linear light, before tone mapping, a few times per second. Compute the late reaction once, store the curve with the film, read it by time | **new** |
| Finish | Grain, vignette, sharpening, glow and colour fringes of `film-stage/post.ts`, set by the preset | there |
| Finish | Noise that grows in shadows and with gain, lifted shadows, softer corners | **new, small** |

- **Bent kinds second: `action`, `dash` and `security`.** The author warns that the lens is "a real bent projection, not a distortion of a straight picture". A normal camera cannot draw it. The film would be drawn wider and larger with a straight lens, then bent. To keep the centre as sharp as 4K:

| Kind | Width of view | Picture to draw first | Pixels, against 4K |
| --- | --- | --- | --- |
| `action` | 110° | 5175 × 2911 | 1.8 times |
| `dash` | 113° | 6067 × 3413 | 2.5 times |
| `security` | 127° | 7697 × 4330 | 4.0 times |

  I calculated these from its lens formula; they are not measured times. One layer of the last one takes about 267 MB in half-float colour, and four times that with 4× smoothing. A security picture is soft anyway, so a smaller source is worth trying first. The hooks: a drawing camera separate from the film camera, a remap step after scene light, focus and motion blur but before noise and sharpening, and one function that says where a 3D point lands, because labels, titles and clicks in Studio would otherwise miss.
- **Leave for later:** rolling shutter. It needs several poses inside one frame.
- **Target:** new `packages/film-stage/src/small-camera.ts` (presets and exposure curve); `post.ts` and `post-meta.ts`; the exposure data beside the film's other baked data; a panel entry in Blood Studio if effects are listed there.
- **Replaces:** the `cctv` screen effect, once `security` exists. Not before.
- **New weight:** no dependency. For the straight kinds, one small reading per metered moment, once per shot. Not measured.
- **Licence:** Apache-2.0: keep the notice and say what was changed.
- **Compare:** the same shot walking from a room into sunlight, with the present look and with `phone`, beside a real phone clip the owner may use. The picture should be too bright for a moment and then settle. Drawing frames in shuffled order must give identical pictures.
- **Needs:** the ported post chain and render pipeline. Decide where the curve is stored together with whoever ports rendering.

### 6. baku-ready: safe now, Blood later

- **Gain:** model work does not break on the next Baku update, and setup stops changing the owner's computer without asking.
- **Source:** Baku v0.7.5 and development commit `6c7a8b8b`.
- **Every path that installs or copies outside the repository today:**

| Command | What runs | What it changes outside |
| --- | --- | --- |
| `bun run setup --profile real-film` (`README.md:11`, `INSTALL.md`, `skill-data/core/references/setup.md`) | `scripts/setup.mjs`, `attemptBakuSetup` | everything in the next row |
| `bun run setup --profile full` | same | same |
| `bun run setup:baku`, `bun run baku setup` | `scripts/baku.ts`, `runBakuSetup` | installs the **newest** stable Baku if `ba` is missing (line 696) and adds it to `Path`; sets the user variable `BAKU_RUNTIME_DIR`; writes `%APPDATA%\baku\config.json`; copies the skill to `~/.claude/skills/baku` and `~/.gemini/config/skills/baku` |
| `bun run baku init-config` | `runBakuInitConfig` | writes `%APPDATA%\baku\config.json` |

- **Target:** `scripts/baku.ts`, `scripts/setup.mjs`, `scripts/setup_check_probes.ts`, `INSTALL.md`, `README.md`, `.claude/skills/baku-handoff/SKILL.md`, `skill-data/core/references/{baku,setup}.md`.
- **Now:** ordinary setup no longer installs Baku; it only says whether `ba` is there. `setup:baku` installs exactly 0.7.5. Remove the global skill copies and the two warnings about them. Read the card's real memory instead of assuming 6 GB.
- **Later:** the four recipes as `.blood` files, once a Windows release supports them.
- **New weight and licence:** none. Run `ba` as a program; never link it.
- **Compare:** same recipe, same model, before and after. This needs a computer with `ba`, so not this one. A dry run must list no path outside the repository except the program itself and its own settings.
- **Needs:** the port of `scripts`. It should not port the JavaScript recipes to something else first.

### 7. baku-sims: smoke and liquid worked out before the film

- **Gain:** smoke that curls round things, and liquid that splashes, clings and runs down a wall. Our own fire, smoke and splashes are formulas; they do not react to the set.
- **Separate from `baku-ready`**, which only makes setup safe. This one adds something to films.
- **Source:** Baku v0.7.5, run as a program on the owner's own computer: `ba fluid solve`, `ba.cloth.solve`, `ba.softbody.solve`. The guide is `.claude/skills/baku/SKILL.md`, lines 115 to 170.

| Part | What Baku gives | Verdict |
| --- | --- | --- |
| Smoke and fire | One `.vdb` file per frame, with `density`, `temperature`, `flame` and, unless switched off, `velocity` | **take, first.** `packages/film-stage/src/vdb.ts` already plays such files |
| Liquids: water, blood, slime, honey, oil, milk and more, with foam, spray and mixing | One mesh per frame, `.bfluid`, `.ply` or `.obj` | **take, second, one liquid only.** The number of points changes in every frame, and nothing here can play that |
| Wet walls, thin films, a puddle on a plate | A moving mesh cache of its own, `.ba_mseq` | **later**, after the first liquid is in a film |
| Cloth | Moved points on a mesh that keeps its points | **later.** `bakeModalWindTrack` and `createWovenDrape` make cloth from time alone. Only when a film needs cloth that falls over something or folds heavily |
| Soft bodies: flesh, foam, rubber, jelly | The same kind of result as cloth | **later**, by the same road as cloth |
| Rigid bodies | Moved objects | **have**: `film-physics` |

**Can `vdb.ts` take Baku's files? Yes, by reading both programs; not tried.** Baku's writer (`crates/ba-fluid-gpu/src/vdb_writer.rs`) is the same in v0.7.5 and in the development commit. The reader is `three-vdb-loader` 0.7.0.

| Question | Answer |
| --- | --- |
| File version and compression | Fits. Version 224; empty cells are left out and there is no other compression. The loader reads both |
| Precision | Fits. Baku writes 32-bit numbers, we keep 16-bit ones. The hottest value, 8,000 kelvin, is far below their limit |
| Size and place | Fits. The loader knows the kind of transform Baku writes |
| Grid names | `density` is found. For fire our code picks **`temperature`** before `flame`, and multiplies brightness by it. That is a number in the thousands, so fire would be far too bright. Ask for `flame` (0 to 4) with `emissionGrid` |
| Up direction | Baku's up is Z, ours is Y, and nothing turns it. Turn the parent object, **and** repair the sky light in the shader, which takes the box's own Y for up |
| Box of the whole take | Without `bbox` in the list file, the loader reads every frame before it shows the first. Baku writes the box of each frame, uncompressed, at the head of each grid (`file_bbox_min`, `file_bbox_max`), so the script that prepares a take can write the joint box |
| Speed grid | We do not use it. Set `include_velocity: false`, or name only the grids we want |

**One fault in our player, with any sequence:** in 16-bit mode the loader widens the range of values with each frame it has shown, and `vdb.ts` colours fire by that range. The same frame can therefore look different when frames are drawn in another order. Fix it in the port: take the range from the list file, for the whole take.

**First step, smoke.** Port `vdb.ts` to TSL with the three repairs above (grid and range for fire, up direction, box). Thickness is counted per box and not per metre, so a bigger take looks thinner; count it in metres. A script then takes a folder of `.vdb` files and writes the list file. In v0.7.5 `ba fluid solve --scene smoke_plume` and `--scene fireball` write `.vdb` without any script. Smoke round our own set needs a short script in Baku's language, and that language changes with the next release.

**Second step, one liquid.** How changing meshes reach a film, decided:

1. A script in this repository reads `.bfluid` once, when the asset is prepared, and writes our own take: a list file and one small file per frame. `.bfluid` is the right input because it alone also holds spray. Its layout is short and written down in `crates/ba-fluid-gpu/src/export.rs`: points, normals, speeds, triangles, spray. It has a version number, 1; refuse any other. Write the reader from that description and copy no code.
2. A new player picks the frame by its number, `at(t)`, and waits for it before drawing, `seekAsync(t)`, the way `vdb.ts` does. It never needs the frame before. Between two frames each point moves on by its own speed, which gives motion blur.
3. Spray is drawn as many copies of one drop.
4. The liquid gets our own water or blood material. Baku's look works only in Blender.

Not chosen: one GLB with all frames, because its shapes must share the same points; reading `.bfluid` while the film plays, because a film would then depend on another program's file format.

**Weight to expect:** a surface of 100,000 points and 200,000 triangles is about 6 MB per frame in `.bfluid`, so four seconds at 24 frames are about 580 MB. This is calculated, not measured. The player must keep only a few frames in memory, and the prepared files must be packed smaller. Measure one take before making a second.

- **Target:** `packages/film-stage/src/vdb.ts`; a new `packages/film-stage/src/mesh-sequence.ts`; `scripts/baku.ts` for preparing a take; `skill-data/core/references/baku.md`, where line 15 is all we say about simulation today.
- **Replaces:** nothing. `createVolumetricFire` and `createWaterSplashes` stay for everything that needs no simulation.
- **Licence:** Baku is GPL-3.0-or-later. Run it as a program and never link it; the files it makes are the owner's.
- **Limits:** it needs Baku on the owner's own computer. Its makers do not certify graphics drivers on Windows, the size on disk is not known, and it must not run beside a render. **On this computer only the player can be built and tested**, with sample files: small smoke files with Baku's grid names, made with `writeVDB` of `three-vdb-loader` (`compression: 'none'`), and small `.bfluid` files written from the described layout. Whether a real Baku file plays is known only after the owner's first run.
- **Compare:** `smoke_plume` beside our own smoke, same camera and light. Then one splash beside `createWaterSplashes`. Draw the frames forwards and in shuffled order: they must be identical.
- **Needs:** `film-stage` ported, `baku-ready` first, and one short run by the owner.

### 8. effects-lessons: frost, and better fire and lightning

- **Gain:** frost that grows over a window, which we do not have, and known faults to check in our fire and lightning.
- **Source:** MengTo `e822e1e0`, `agent-skills/game-combat/`: `ice-frost-skill-vfx/assets/frost-growth.mjs` (213 lines), and the texts of `fire-smoke-skill-vfx` and `lightning-energy-skill-vfx`.
- **Target:** a new frost function beside `createInteriorWindowMaterial` in `film-stage/src/surfaces.ts`; changes to `createVolumetricFire`, `createElectricalArc` and `createStormLightning` only where a comparison shows a gain.
- **Look to compare with:** `materials/animated/09_frost.glsl` in glsl-studies, which we already download, is a detailed picture of one frost crystal. It does not grow. Use its detail as the goal and MengTo's code for the growth.
- **Frost fits our time rule:** every branch has an arrival time, worked out once from a seed. A frame asks which branches have arrived.
- **New weight:** no dependency. **Licence:** MIT notice for the frost code; the lessons are in our own words.
- **Compare:** our fire and lightning now against the list in [the MengTo table](refs-tools-mengto.md), one change at a time.
- **Needs:** the ported materials. **Doubt:** frost serves few films. Do the fire and lightning checks during their port and frost when somebody asks.

### 9. studio-motion: a checklist, not a build

Give the six timing rules in `reference-repos/Jakubantalik__transitions.dev.md` to the agent polishing Blood Studio. Use Blood's own springs. No separate category is needed.

## Handed to refs-water-sky

That survey judges these and writes their `upstream.json` entries. The verdicts are in `docs/port/refs/refs-water-sky.md`, on its own branch until it is merged.

| Repository and commit | Upstream path | Note |
| --- | --- | --- |
| MengTo/Skills `e822e1e038c94172ed35ecf986c81249795bb7a8` | `agent-skills/3d/3d-ultra-realistic-water/`, with `assets/creek-optics.mjs` | A creek. The likely target is `createRiverWater` in `packages/film-stage/src/nature.ts` |
| same | `agent-skills/3d/3d-harbour-water/` | Reflections, a boat on waves, a wake |
| same | `agent-skills/game-combat/water-crystal-skill-vfx/` | Splashes; compare with `createWaterSplashes` |
| NVlabs/nanolize `1eabee609a29f047d9212e2050ff4a72708984c3` | `nano-code2video/harness/kit/cards/sky.md` | Four questions about a sky, and a measured share of sky light |
| gokayfem/shader-skills `6b5b79a60355a65126fede68501b22306bfc43be` | `worlds/landscape-engine/`, `worlds/dive/` | Two WebGPU worlds |

## Doubtful

| Idea | Source | Doubt |
| --- | --- | --- |
| Iris and eye veins drawn from a seed | humanoit `iris-fibres.js`, `sclera.js` | `eyes.ts` has veins and a good iris effect on the model's own picture. Only if that picture is soft in an extreme close shot |
| Finding soft or repeating textures by measuring | nanolize `texels.py`, `texturecheck.py` | Only if they keep slipping through review |
| Small corrections of a hand near its goal | nanolize `closeup/perform.py` | `film-kit` has most of this. Compare on one grip |
| Veins, pale knuckles and tendons on hands | humanoit `src/extremities/hand-veins.js`, `hand-detail.js` | We have none. They need a map of the hand drawn for each body. Only for very close hands, and after the bare-skin mask |
| Faces copied from a filmed performance | humanoit `src/motion/face-performance.js` | We have nothing like it. It turns face landmarks from a video into movement, and needs MediaPipe and a model. Only if a film wants it |
| Numbers that tell a render from photographs | nanolize `kit/photostats.py` | Its own notes say most render frames get no remark, and it needs about 20 fitting photographs per film |
| Ice with light traced through it | MengTo `frost-energy.mjs`, `tide-crystal.mjs` | Few films need ice. Build it when a film asks |
| Transparent, sorted hair strands | humanoit `strand-spans.js` | Much code. Only if category `hair-light` is not enough |
| Humanoit people imported by command | humanoit exports | Licence keeps the files out of the repository, and hair and skin look plainer after export. Try one by hand first |
| bob as a second modeller | bob | Two ways to do one thing |

## Skills

No complete new skill is worth adding. Every skill has its verdict in the MengTo table. Not worth it elsewhere: `nano-coding` and `nano-code2video` (nanolize), the four `transitions-*` skills, `sheet-design-guide`, `bob`, and the twelve `humanoit-*` skills, which need their program.

## Report

**What now works:** nothing in the product changed. The survey, three tables, nine repository files, four install notes, a coverage list and `upstream.json` are written.

**Evidence**

- All nine repositories were cloned to `E:\mc-webgpu\ref\repos` and read at the commits in `upstream.json`.
- **Coverage:** a script compared the first and second folder level of all nine repositories with the documents. 627 folders, none without a verdict now. In the version before, 374 of these names appeared nowhere. Most were inside a folder judged as a whole, but some were real gaps: Humanoit's skin, body and clothing folders, 11 nanolize texts, nanolize's judge folder, and the 13 restyled scenes in shader-skills. Folders below the second level are covered only where a table says so.
- All 24 nanolize cards, 11 more texts like them, and the 140 MengTo skills in the six named groups were read (of two texts only the opening). A script checked that every program in nanolize's `kit/`, every file in Humanoit's `skin`, `precision`, `dynamics` and `clothing`, and every MengTo skill of the six groups has a row.
- Epic's MetaHuman page was read on 25 December 2026.
- Baku's writer for smoke files, its liquid file format and its command line were read at v0.7.5 and compared with `vdb.ts` and the source of `three-vdb-loader` 0.7.0.
- `diff` shows our Baku skill equals v0.7.5, and our shader skill equals upstream `b57fd2695` plus our edits.
- The WGSL porter was built in a scratch folder and run on 106 studies: 105 rewritten after a header change, 96 compiled in Chrome's WebGPU.
- Humanoit's three free skin maps, Meta's body picture, Rocketbox's and MPFB's sample pictures, and both knit patterns were looked at: `E:\mc-webgpu\scratch\refs\tools\look`.
- nanolize's shake test was run on our nine recorded camera shakes: eight pass.

**What does not work or was not done**

- **No smoke or liquid file from Baku was played.** There is none on this computer. The answer that `vdb.ts` can read them comes from reading.
- The bare-skin mask is a plan. It was not tried on any body.
- No downloaded program was run: Baku, bob, Sheet and Humanoit are judged from source, documents and their own pictures.
- The ported studies were compiled but not drawn. The job waited in the graphics card queue behind other agents.
- Our people were compared through the libraries' sample pictures, not through a new render.
- No speed or memory of any proposed part was measured.
- The scene files in nanolize's seven film branches, and the hosted transitions.dev demos, were not read. Of the branches I read the README files, the file lists and four files.
- A verdict marked "headers" or "judged by name" in the tables means I did not read the code. That is so for most of Humanoit outside skin, hair and eyes, for nanolize's production line, and for Baku's, bob's and Sheet's source folders.
- Epic's two texts disagree on the income limit for MetaHumans. The numbers are in `install-later/humanoit.md`; only Epic can settle it.
- The Baku steps were checked against its installer and our scripts, not carried out.

**Ledger rows changed:** none.

**Friction logged:** none. The scratch build with Blood 0.0.22 worked on the first try.

**Commits:** see `git log -- docs/port/refs/`.
