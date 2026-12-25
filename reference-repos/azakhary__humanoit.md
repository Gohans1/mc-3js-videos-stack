# azakhary/humanoit

**Verdict: take parts, and install later.** Two things are better than ours and free to use: skin with real furrows, creases and red shadow edges, and hair that is lit by how much hair is in the way. Its MetaHuman people come with Epic's licence and stay out of this repository. **Epic does not allow a MetaHuman to be used to train or test AI**, and in some cases not pictures of one either (see below). Not everything in it is Epic's: the licence map below says what is free.

## What it is

An editor in the browser for making a person: face, body, hair made of real strands, clothes sewn from patterns, and movement. An AI can drive it. It exports GLB, OBJ, texture maps and hair curves.

## What we take

All of it is MIT code by Humanoit, for WebGL2, to be rewritten in TSL. **The verdict for every folder is in [the Humanoit table](../docs/port/refs/refs-tools-humanoit.md)**, with file by file verdicts for skin, face precision, body under load, clothes, lips and eyes.

**Skin**, category `skin` in `../docs/port/refs/refs-tools.md`:

| Upstream | Gives | Goes to |
| --- | --- | --- |
| `src/skin/relief-tile.js`: `reliefTile` | A seamless tile of furrows and pores, made from a seed, 55 mm wide | `packages/real-actor/src/skin.ts`, in place of `raSkinPoreField` |
| `src/skin/diffusion.js`: `shadowScatterGLSL` | Red light bleeding into the edge of a shadow | `skin.ts` |
| `src/skin/motion.js`, `motion-glsl.js` | Creases that follow the expression | new `packages/real-actor/src/skin-creases.ts` |
| `src/portrait/lip-relief.js`: `makeLipRelief`, `makeLipSurface` | Furrows and moisture on the lips | same |
| `src/skin/diffusion.js`: the line with `skinFuzzWeight` | A weak bright edge from pale face hair | `skin.ts` |
| `src/skin/diffusion.js`: `RE_Direct_Dermal` | Light through ears and fingers, from a measured thickness | `skin.ts`, and a new thickness bake |

**Hair**, category `hair-light`, which also explains how it stays a function of time:

| Upstream | Gives | Goes to |
| --- | --- | --- |
| `src/hair-studio/locks/optics.js`: `densityGrid` | A small 3D grid that says how much hair is where, filled from the strands at rest | new `packages/real-actor/src/hair-light.ts` |
| `src/hair-studio/strand-light.js`: `bakeStrandLight` | How much sky reaches each cell, so the inside of a hairstyle is dark | same |
| `src/hair-studio/strand-detail.js`: `detailGeometry`, `transmittance`, `shadeFiber` | **The hair's own shadow.** Looks the grid up at each hair's rest position, with the light turned into the rest pose | `fur.ts` |
| `src/hair-studio/strand-shadow.js`: `strandMass`, `strandCone`, `strandVisibility`; `movingGrid` | Soft shadow from the hair on skin and clothes; and the grid filled again for moved hair | `skin.ts`; the second only if needed |
| `src/hair-studio/curves.js`: `N`, `stride` | Only how strands are laid out in memory. We use our own | nothing copied |
| `src/hair-studio/short-cuts.js`: `shortCut` | Side part, crew, buzz and slicked-back cuts from up to 20,000 rooted strands with a fixed seed | `strand-hair.ts`, beside `fadeCut` and `mopCut` |
| `src/portrait/scalp.js`: `hairline`; `src/portrait/surface.js`: `smooth`, `random` | The hairline and the two helpers the cuts call | same |
| `src/clothing/shader-wool.js`: `rasterize` | A seamless knitted pattern of real loops, three plain and three purl columns, 104 lines | `actor-fx.ts`, the `knit` kind |
| `src/portrait/fiber-contact.js`: `follicleMesh` | A small dark point with a soft edge where each hair leaves the skin; spreads out when smaller than a pixel | `strand-hair.ts`, for beard and brows |
| `src/hair-studio/strand-spans.js`, idea only | Draws thin strands in depth order so they can be transparent | a second step, only if edges still look wiry |

**Compared with ours.** `fur.ts` already draws strands with suitable highlights. For depth it has only two constants, `uRootShade` and `uAmbient`: every root is equally dark, whatever hair lies above it. I drew both knit patterns side by side (`E:\mc-webgpu\scratch\refs\tools\look\knit.png`): ours is rows of smooth chevrons, theirs shows separate twisted yarns that pass under one another.

## Body, skin maps and small parts

| Part | Licence | Verdict | Compared with ours |
| --- | --- | --- | --- |
| Momentum Human Rig, Meta's body (`src/body/`, data packed separately) | Apache-2.0 | **leave** | Meta's own picture shows believable weight and folds in a strong pose, over a wide range of bodies. But it is a grey body: no clothes, no hair, and Humanoit's copy has none either. MPFB already gives an adjustable body with skins, hair and clothes, and Rocketbox gives 115 dressed people. A second adjustable body would mean fitting everything again. Look again if a film needs a bare or very heavy body in close view |
| Soft Porcelain skin maps, 2048 × 2048, 16.9 MB | MIT | **leave** | The colour map is one pale torso; our people have their own skin. The relief map shows fine crossing lines, but with a faint seam. `relief-tile.js` makes such lines without a seam or a download |
| Brow and beard strands (`src/portrait/brow-fibers.js`, `facial-fibers.js`) | MIT | **leave** | `growStrandHair` already grows both. Theirs are tied to the MetaHuman face |
| Lashes (`lash-fibers.js`) | MIT | **one idea** | Neighbouring lashes lean and curl together in small groups. Ours (`buildUpperLashCards` in `eyes.ts`) vary only by place |
| Eyelid shadow and tear line (`lid-surface.js`) | MIT | **leave** | `eyes.ts` has both |
| Teeth shading (`dentition.js`, `crown-shadows.js`) | MIT | **leave** | It needs its own 28 generated teeth |
| Hand veins (`src/extremities/hand-veins.js`) | MIT | **doubtful** | We have none. It needs a map of the hand for each body |
| Pale knuckles and tendons (`src/extremities/hand-detail.js`) | MIT | **doubtful** | We have none. Tied to the points of its own hand |
| Speech to face movement (`src/motion/voice.js`, `scripts/speech`, `services/speech.mjs`) | code MIT, models Epic's | **leave** | It moves the whole face and blinks; our `voice:lips` only shapes the mouth. But the models are Epic's, and a file it needs, `face.bin`, is not supplied |
| Fingernails (`finger-nail-plate.js`, `finger-nails.js`) | MIT | **leave** | Runs only on the MetaHuman body |
| Face landmarks to movement (`src/motion/face-performance.js`) | MIT, and MediaPipe's own licence | **doubtful** | We have nothing like it. Only if a film copies a real performance |

These verdicts come from the code, the maps and the pictures of each library. No part was drawn on one of our people.

## Licence map

Read from `LICENSES.md` and `public/licenses/` at the judged commit.

| Licence | What | Paths |
| --- | --- | --- |
| MIT, Humanoit | Original code and guides, editor and Companion | everything not named below |
| MIT, Humanoit | Three Soft Porcelain maps | `Addons/skin/porcelain/{color,gray,normal}.png`, downloaded separately. The photograph behind them is not covered |
| MIT, NixieFX | Interface controls | `src/app/nixie/` |
| MIT, Epic | OpenRigLogic, code only | `public/licenses/OpenRigLogic.txt` |
| Apache-2.0, Meta | Momentum Human Rig v1.2.2, poses, studio maps | notice in `public/body/`, code in `src/body/` |
| Apache-2.0, GroomLab | Curl mathematics | `src/hair-studio/lock-curl.js` |
| Apache-2.0, AnyHair v1.3.0 | Hair from a photo, file format | `public/hair-solver/`, `src/hair-studio/alembicExport.ts`, `src/hair-studio/types.ts` |
| BSD-style, credit required, Separable SSS | Skin scattering | `src/precision/kernel.js`, used by `scatter.js` |
| Own notices | MediaPipe, packages, fonts | `public/licenses/{MediaPipe,Native-Web,Dependencies}.txt`, `mcp/Dependencies.txt` |
| **Epic's Unreal Engine licence** | Character models, rig, textures, DNA, speech models | downloaded separately; loaded through `src/epic/` |
| **Unclear, treat as Epic's** | Pose solver | `src/posing/solver-data.js` decodes tables that come through `src/epic/tables.js`. **Keep it out** until somebody with authority says otherwise |
| CC BY 4.0 | BodyParts3D anatomy | face and lower leg data |
| Noncommercial research only | SAFE-Hair model and data | downloaded separately |
| No clearance | Stockings; After Hours fabrics | `Addons/stockings`, `Addons/textiles` |
| Own content terms | Lexi, Sora 05, Shadow Blonde, Footsie 2 | `public/licenses/index.html` |
| Not free | Thumbnails and artwork | `public/thumbs/` |
| GPL-3.0-or-later | NeDO cloth baking for Blender, installed separately | not in the repository |

**Epic's terms**, `public/licenses/Unreal-Engine.txt`, last updated **10 December 2026**. For a film-maker:

- §17(a): finished video files owe **no royalty**, whatever they earn.
- §19(b): no paid Unreal seat is needed if you earned under 10 million US dollars in the last 12 months, or while you use it only to make finished videos.

**Using a MetaHuman outside Unreal**, from Epic's page https://www.metahuman.com/license, read on 25 December 2026:

- MetaHumans may be used in any engine or creative program, under the terms that apply. No royalty outside Unreal, and the page names film and video output.
- Earning over **1 million** US dollars a year and drawing MetaHumans outside Unreal needs an Unreal seat licence. Below that, it is free.
- **AI:** a MetaHuman may appear in work made with AI tools. But neither the character nor its animation curves may be used to build or improve a database, or to train or test AI. That includes finished pictures of it, if they are made to copy what MetaHuman does.
- For other terms Epic asks people to contact them.

**The two Epic texts do not agree.** The page sets the limit at 1 million dollars for drawing outside Unreal, which is what we would do. Section 19(b) of the licence sets it at 10 million and excuses people who only make finished videos. I do not decide which one holds. If the 1 million dollar case applies, ask Epic.

## What we leave out

- **Character models, rigs, textures and presets**, because of the licence above. Do not commit an exported Humanoit character here.
- **Hair from a photo.** Never use it for these videos.
- `dynamics.js`, hair physics: steps forward in time, so it needs a bake. Our wind already works from time alone.
- The rest of `src/clothing/`, all of `src/dynamics/`, `src/precision/` and `src/lips/`: tied to its own body, stepping forward in time, or parts of the editor. Reasons in the Humanoit table.
- Its server and its twelve `humanoit-*` skills: they only make sense with the tool installed.

## Weight

The skin and lip files we want are about 760 lines upstream, and the hair light files about 840. The relief tile is one 512 × 512 picture, made when a film loads. The grid has up to about 100 cells on its long side, so its texture should stay in the low megabytes; memory and speed here are not measured. No dependency. The source is 35 MB, and the character download is 83 MB more.

## Fit

Only people with strand hair gain from the light. Hair made of cards (`hair.ts`) stays as it is, unless `hairCardsToStrands` turns it into strands, or a trial shows that a grid filled from the cards lights them well too. Skin reaches Rocketbox hands only with a bare-skin mask, which we have to make. The cuts assume a head centred at (0, 1.61, 0.01) metres, and so does `bakeStrandLight` in `strand-light.js`, which subtracts 1.61 and 0.01 when it asks how much sky a cell sees. The creases assume its own face, with the middle at 1.6 metres. The shadow edge is written for the first shadow light only, and the skin shadow from hair assumes light 0 is the key and light 1 the fill; both have to become our own. Strands and grid are fixed at rest, so a frame depends only on the pose at its time. Supports Windows. Very active: 7,600 stars, last change 24 December.

**Privacy.** The website humanoit.dev counts visitors with a random number kept in the browser. According to `docs/usage.md` an editor on your own computer is not counted.

## Evidence

Read commit `31ebd492`: `LICENSES.md` in full, the files marked as read in the Humanoit table, only the file list and first comments of the rest, Epic's MetaHuman licence page, sections 17 and 19 of Epic's terms, and the setup, usage, hair, Companion and MCP guides. Looked at its documentation pictures, the three skin maps, and sample pictures from Meta, Rocketbox and MPFB in `E:\mc-webgpu\scratch\refs\tools\look`, and a frame sheet of the official video, `E:\mc-webgpu\scratch\refs\tools\humanoit-sheet.jpg`. Hair, lashes, wet eyes and knit look more real than typical Rocketbox and MPFB people. Skin is somewhat glossy, and most presets are young women.

**The editor was not run.** It first asks the user to accept Epic's licence, and that is the owner's decision.

## Following upstream

- Repository: https://github.com/azakhary/humanoit, branch `main`
- Judged: `31ebd492d41543327421d4ff33850549b15a675b`, 2026-12-24, package version 1.2.0

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/skin/relief-tile.js`, `src/skin/diffusion.js` | `packages/real-actor/src/skin.ts` | to be adapted, proposed |
| `src/skin/motion.js`, `src/skin/motion-glsl.js`, `src/portrait/lip-relief.js` | `packages/real-actor/src/skin-creases.ts` | to be adapted, proposed |
| `src/hair-studio/locks/optics.js`, `strand-light.js`, `strand-detail.js`, `strand-shadow.js`, `curves.js` | `packages/real-actor/src/hair-light.ts`, `fur.ts`, `skin.ts` | to be adapted, proposed |
| `src/hair-studio/short-cuts.js`, `src/portrait/scalp.js`, `src/portrait/surface.js`, `src/portrait/fiber-contact.js` | `packages/real-actor/src/strand-hair.ts` | to be adapted, proposed |
| `src/clothing/shader-wool.js` | `packages/real-actor/src/actor-fx.ts` | to be adapted, proposed |

**Keep:** our own head measurements instead of its fixed skull at (0, 1.61, 0.01), in the cuts, in `bakeStrandLight` and in the creases; any of our lights instead of its first two; TSL; no grid that depends on an earlier frame.

**Update:** `git diff 31ebd492..HEAD -- src/skin src/portrait/lip-relief.js src/hair-studio/locks/optics.js src/hair-studio/strand-light.js src/hair-studio/strand-detail.js src/hair-studio/strand-shadow.js src/hair-studio/curves.js src/hair-studio/short-cuts.js src/portrait/scalp.js src/portrait/surface.js src/portrait/fiber-contact.js src/clothing/shader-wool.js LICENSES.md`. Check with the before and after pictures in `../docs/port/refs/refs-tools.md`, categories `skin` and `hair-light`. Read the MetaHuman page again before each use of a character: its terms can change.
