# azakhary/humanoit

**Verdict: take parts, and install later.** It lights hair by how much hair is in the way, which ours does not, and that code is free to use. Its MetaHuman people come with Epic's licence and stay out of this repository. Not everything in it is Epic's: the licence map below says what is free.

## What it is

An editor in the browser for making a person: face, body, hair made of real strands, clothes sewn from patterns, and movement. An AI can drive it. It exports GLB, OBJ, texture maps and hair curves.

## What we take

All of it is MIT code by Humanoit, for WebGL2, to be rewritten in TSL. How the hair light stays a function of time is explained in `../docs/port/refs/refs-tools.md`, category 3.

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
| Soft Porcelain skin maps, 2048 × 2048, 16.9 MB | MIT | **colour and grey: leave. Relief: try first** | The colour map is one pale torso; our people have their own skin. The relief map shows the fine crossing lines of real skin, where `raSkinPoreField` in `skin.ts` draws round pits. It has a faint seam. Worth a test on a close hand or neck |
| Brow and beard strands (`src/portrait/brow-fibers.js`, `facial-fibers.js`) | MIT | **leave** | `growStrandHair` already grows both. Theirs are tied to the MetaHuman face |
| Lashes (`lash-fibers.js`) | MIT | **one idea** | Neighbouring lashes lean and curl together in small groups. Ours (`buildUpperLashCards` in `eyes.ts`) vary only by place |
| Eyelid shadow and tear line (`lid-surface.js`) | MIT | **leave** | `eyes.ts` has both |
| Teeth shading (`dentition.js`, `crown-shadows.js`) | MIT | **leave** | It needs its own 28 generated teeth |
| Hand veins (`src/extremities/hand-veins.js`) | MIT | **doubtful** | We have none. It needs a map of the hand for each body |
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
| BSD-style, credit required, Separable SSS | Skin scattering | `src/precision/` |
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
- §19(b): no paid seat is needed if you earned under 10 million US dollars in the last 12 months, or while you use it only to make finished videos.
- The 1 million dollar limit concerns royalties on products such as games. It does not concern videos.

Whether a MetaHuman may be used outside Unreal is decided by its own licence page, https://www.metahuman.com/license. Humanoit links it and says Epic permits use in other engines. **I could not read the page**: it asks for an Epic sign-in. Read it before using an exported person.

## What we leave out

- **Character models, rigs, textures and presets**, because of the licence above. Do not commit an exported Humanoit character here.
- **Hair from a photo.** Never use it for these videos.
- `dynamics.js`, hair physics: steps forward in time, so it needs a bake. Our wind already works from time alone.
- The rest of `src/clothing/`: large and tied to its own body. Use the tool and export instead.
- Its server and its twelve `humanoit-*` skills: they only make sense with the tool installed.

## Weight

The light files are about 840 lines upstream. The grid has up to about 100 cells on its long side, so its texture should stay in the low megabytes; memory and speed here are not measured. No dependency. The source is 35 MB, and the character download is 83 MB more.

## Fit

Only people with strand hair gain from the light. Hair made of cards (`hair.ts`) stays as it is, unless `hairCardsToStrands` turns it into strands. The cuts assume a head centred at (0, 1.61, 0.01) metres, and the skin shadow assumes light 0 is the key and light 1 the fill; both have to become our own. Strands and grid are fixed at rest, so a frame depends only on the pose at its time. Supports Windows. Very active: 7,600 stars, last change 24 December.

**Privacy.** The website humanoit.dev counts visitors with a random number kept in the browser. According to `docs/usage.md` an editor on your own computer is not counted.

## Evidence

Read commit `31ebd492`: `LICENSES.md` in full, the files named above, sections 17 and 19 of Epic's terms, and the setup, usage, hair, Companion and MCP guides. Looked at its documentation pictures, the three skin maps, and sample pictures from Meta, Rocketbox and MPFB in `E:\mc-webgpu\scratch\refs\tools\look`, and a frame sheet of the official video, `E:\mc-webgpu\scratch\refs\tools\humanoit-sheet.jpg`. Hair, lashes, wet eyes and knit look more real than typical Rocketbox and MPFB people. Skin is somewhat glossy, and most presets are young women.

**The editor was not run.** It first asks the user to accept Epic's licence, and that is the owner's decision.

## Following upstream

- Repository: https://github.com/azakhary/humanoit, branch `main`
- Judged: `31ebd492d41543327421d4ff33850549b15a675b`, 2026-12-24, package version 1.2.0

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/hair-studio/locks/optics.js`, `strand-light.js`, `strand-detail.js`, `strand-shadow.js`, `curves.js` | `packages/real-actor/src/hair-light.ts`, `fur.ts`, `skin.ts` | to be adapted, proposed |
| `src/hair-studio/short-cuts.js`, `src/portrait/scalp.js`, `src/portrait/surface.js`, `src/portrait/fiber-contact.js` | `packages/real-actor/src/strand-hair.ts` | to be adapted, proposed |
| `src/clothing/shader-wool.js` | `packages/real-actor/src/actor-fx.ts` | to be adapted, proposed |

**Keep:** our own head measurements instead of its fixed skull; any of our lights instead of its first two; TSL; no grid that depends on an earlier frame.

**Update:** `git diff 31ebd492..HEAD -- src/hair-studio/locks/optics.js src/hair-studio/strand-light.js src/hair-studio/strand-detail.js src/hair-studio/strand-shadow.js src/hair-studio/curves.js src/hair-studio/short-cuts.js src/portrait/scalp.js src/portrait/surface.js src/portrait/fiber-contact.js src/clothing/shader-wool.js LICENSES.md`. Check with the before and after pictures in `../docs/port/refs/refs-tools.md`, category 3.
