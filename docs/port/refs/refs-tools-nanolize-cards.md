# nanolize: cards, programs and branches

NVlabs/nanolize at commit `1eabee609a29f047d9212e2050ff4a72708984c3`, Apache-2.0. The 24 cards in `nano-code2video/harness/kit/cards/` and the 11 texts of the same kind in other folders of `kit/` were read in full, except the two `operate` guides, of which I read the opening. Programs were judged from their own description, and from their code where that is said. Everything we take is an idea, a number or a test, rewritten in our own words. None of the Blender code is taken.

**Measured** means the authors counted it or ran votes. It is still their measurement, on their own films in Blender, with AI judges and usually eight votes a pair. **Opinion** means the card gives it as advice without a test.

## Why a frame looks rendered

This is the list to put in our guides first. The starting point is evidence: in the authors' last film, reviewers called six of six versions of a shot "render" at first sight and gave reasons. The reasons are the reviewers'. The numbers in the "do" column are the authors' advice, not measurements, unless marked.

| # | What reviewers said | Do | 
| --- | --- | --- |
| 1 | "Everything stands too tidily and in line" | Things people move: shift by 3 to 15 % of their size, turn by 5 to 25°, vary gaps by a third, put one in eight clearly out of place. Things a builder fixed: 1 to 3 mm, 0.5 to 2°, one in twenty missing, crooked or replaced |
| 2 | "The pieces are all the same size" | 8 to 12 variants of a repeated kind; copies differ by 5 to 15 % in size. For every ten copies you would add, make one new kind instead |
| 3 | "Edges are too clean, like a carefully made miniature" | Round every edge: things held in a hand 0.3 to 1 mm, furniture 1 to 3 mm, doors and counters 2 to 5 mm, stonework 5 to 15 mm with chips |
| 4 | "The gloss is too even" | Three layers: the material, how it was used, what lies on it. Vary roughness by 0.1 to 0.2 inside one surface. Roughness 0 only for still water and clean glass. No white above 0.85, no black below 0.02 |
| 5 | Things float (the card's own check, not a quote) | The lowest 10 to 50 cm of a wall is darker and duller. Heavy things sink 1 to 3 mm. Cables sag by 2 to 5 % of their span |
| 6 | "The colours are too well matched" | Copies differ by up to 7° of hue, a family by 20°. One in ten is a replacement. Sun takes about 40 % of the saturation. Add two or three colours that do not belong. Paint stays under 0.8 saturation |
| 7 | No sense of size (own check) | Show things of 1 to 5 cm. Nearer than 3 m: 20 or more small things per m² of table, 5 to 15 per m² of ground. Joints of 2 to 4 mm |
| 8 | No history (own check) | Something mended, replaced, left behind or added later, about one per 2 m of wall |

**What does not help** (opinion, but it follows from the votes below): noise, blur, darkness, more polygons, and dirt spread evenly. Dirt needs a cause and collects where that cause puts it.

**How big is a pixel?** At distance `d` metres and focal length `f` mm (36 mm wide sensor, 3840 pixels) one pixel covers `d × 9.4 / f` mm. This is arithmetic. Detail smaller than one pixel in every shot is wasted.

**Measured results that limit the list:**

- Teams' scenes won "more things to see" 53 to 1 with only 20 % more pieces, because they had 470 materials against 130. Kinds count more than copies.
- In six films reviewers preferred the *sparser* version as the better film frame, 34 to 8, although the denser one won finer detail 42 to 0. Their words: "the frame is full edge to edge and the eye does not know where to go", "it looks like an inventory".
- A finishing look never turned a render into a photograph. "Both explorations found the judgement unchanged by any finish."
- 248 and 174 animated things covered only 3.4 % and 4.5 % of the picture. Reviewers wrote "drips almost invisible".
- Nobody took any of 126 frames for a photograph at first sight.

So the order is: composition, then kinds and history, then surfaces, then light, then the lens. More things everywhere makes a worse film.

## Votes on light and lens

All measured by the authors, on their own shots.

| Change | Won | Lost |
| --- | --- | --- |
| Heightened light instead of natural light | 9–0 as the better frame | still called a render |
| Shadows lifted | 5–1 | |
| Haze | 4–0 on the whole frame | 0–4 on crops; 1.9 to 2.5 times the render time |
| Wide aperture | better film frame 4–2 and 5–1 | "more things" 0–10; finer detail 0–10 and 1–9 |
| Aperture closed down | finer detail 6–1 and 8–0 | "like a photograph" 2–6 and 0–8 |
| Lens layer: grain 0.05, halation, colour fringes, slight barrel | "like a photograph" 8–0 and better frame 8–0, on three shots | finer detail 0–8 |
| 1.5 pixels of softness | nothing | 0–8 |
| Softer curve, saturation 0.88 | "like a photograph" 6–2, 8–0, 7–1 | better frame 0–8 |

## The 24 cards

| Card | Verdict | What, and where it goes |
| --- | --- | --- |
| `real.md` | **take** | The list above. `skill-data/core/references/film.md` for building, `review.md` for looking |
| `density.md` | **take** | Kinds before copies. By distance: under 3 m, things down to 1 cm; 3 to 10 m, from 3 cm; beyond 10 m, silhouettes, windows and signs. Measured: 95 % of 7,266 visible pieces were beyond 10 m. Its cost table is for Blender on an H100 and is left out |
| `frame.md` | **take** | One subject in five words; three weights; about a third of the frame quiet; groups of 7, 3 and 1 with gaps; one accent colour; judge the frame at 240 pixels wide. The rules are opinion, the 34 to 8 vote behind them is measured. `film.md` and `review.md` |
| `light.md` | **take the votes** | The votes above, and ratios as advice: subject 0.5 to 1 stop brighter; key to fill 2 to 3 stops at night, 1 to 2 by day; less than 10 % of the frame black; exposure across cuts within half a stop. Our `skill-data/lighting` already covers how to light |
| `lens.md` | **take the votes** | The votes above. As advice: not wider than f/2.8 in wide shots, f/2 medium, f/1.8 close. `skill-data/core/references/camera.md` |
| `motion.md` | **take** | A movement is seen when it crosses at least 1 % of the picture width or changes brightness by a fifth; faster than 20 pixels a frame at 4K it strobes without blur. Thresholds are opinion; the 3.4 % finding is measured. Its list of 20 quiet background movements is a good menu. `film.md` |
| `camlike.md` | **take** | Its own category, small-camera. All preset numbers are the author's estimates |
| `lensfilm.md` | **take three checks** | For our finishing effects: keep at least half of the finest detail; bend brightness, not colour channels, so blue does not turn violet; cap glow so small lamps do not melt together. No new effect |
| `food.md` | **take** | Why food looks plastic: thin parts let light through; wet is not the same as glossy; liquid climbs about 1 mm up the wall and around floating things; broth has eyes of oil; someone has already served it. Steam shows only against dark and lit from behind. Beside `film-props/food` and `createLiquidMeniscus`, which stay |
| `paving.md` | **take** | A road is a history: tone jumps between laying lanes, two polished wheel bands per lane, cracks with causes, a nibbled edge with soil. Its sources are real road manuals (FHWA-HRT-13-092, ASTM D6433). For `createUrbanRoad` |
| `fitout.md` | **take the counts** | Working rooms, per m²: 16 to 30 screw heads, 3 to 6 cable runs, 8 to 15 bought things, a clip every 15 to 30 cm, 3 to 10 % slack. The author counted by eye from pictures. `film.md` |
| `assets.md` | **take five lines** | Set real size first (brick 20 to 25 cm, plank 10 to 20 cm); a visible repeat is worse than no texture; one sun per picture; a 4K sky map has 11 pixels per degree, so it is not a sharp backdrop; do not enlarge a scan more than about 1.5 times. `film.md` |
| `sky.md` | **handed to refs-water-sky** | The verdict is in that survey, `docs/port/refs/refs-water-sky.md`. We have `film-stage/sky.ts`. Four questions worth passing on: where is the sun, is the horizon soft, what colour are the shadows, is the sky brighter than the subject. Measured: sky fill is about 7 % of the sun |
| `wet.md` | **take the sizes** | After two minutes of 10 mm/h rain the middle drop on a window is 1.5 mm, and nine in ten are under 3 mm. This was measured in their simulation, not on a real window. Far rain is lost contrast, near rain is streaks dark against the sky, and wet ground must break the mirror between stones. For `RainGlassEffect` and `createWetGround`; the code is left out |
| `nature.md` | **take three mistakes** | Even spread; the same tree twice; clean ground that ends. We have `forest.ts`, `grass.ts` and `nature.ts`. Its stem counts per hectare suit forest films |
| `sim.md` | **have it, take the signs** | `film-physics` already bakes. As advice: a third of things lie where no designer would put them; cloth moving less than 20 mm is invisible from 5 m |
| `qc.md` | **have most, take two checks** | `bun run framecheck` finds black frames, flashes, jumps, shimmer and freezes, and our guides use `silencedetect` for silence. A search found no check for a step that repeats at a fixed beat, nor for a sudden jump in level in the finished sound. Small additions for whoever ports review |
| `figure.md` | **leave** | `real-actor` goes further. It says itself that it has no acting face and no approved close hand |
| `medium.md` | **leave** | Smoke and liquid baked in Blender. We have `volumetric-fx.ts`, and Baku can bake |
| `course.md` | **leave** | One ground function shared by simulation, builders and sound: a good rule for a driving film, nothing to copy |
| `compose.md` | **leave** | How to join several of its Blender simulations |
| `data.md` | **leave** | Driving a scene from recorded channels. `film-physics` tracks do this |
| `proof.md` | **leave, one test idea** | Halve the simulation step once, or take the cause away, and see whether the result changes as it should. For `film-physics` tests |
| `blackhole.md` | **leave** | One film's subject |

## Eleven more texts in `kit/`

An earlier version of this file missed them.

| Text | Verdict | What, and where it goes |
| --- | --- | --- |
| `fitout/CARD_wear.md` | **take** | How things age. See the rules below. `film.md` for building, `review.md` for looking; they fit `applyGroundGrime` and the other wear functions |
| `fitout/CARD_panels.md` | **take the sizes** | Capital letters on a panel, by reading distance: 2.3 mm under 0.5 m, 4.7 mm to 1 m, 9.4 mm to 2 m, 18 mm to 4 m (from an FAA standard). Spacing: toggles 19 mm, buttons 13 mm, knobs 25 mm (MIL-STD-1472F). A read-out changes 4 to 5 times a second, not every frame. For `film-props/electronics.ts` |
| `flora/CARD_trees.md` | **take** | Through a spruce wood you still see 47, 28 and 17 % of the light behind it after 20, 40 and 60 m. So plant 60 m deep and close with two dense rows. Use eight or more different trees, one in 30 dead or leaning. For `forest.ts` |
| `flora/CARD_under.md` | **take three mistakes** | One ground surface with things sprinkled evenly; a lawn that begins behind a detailed strip; plants that end in a clean line on top of the soil. `film.md` |
| `people/CARD.md` | **take the numbers, leave the figures** | Its simple people are meant for 40 to 250 pixels of height in a 4K picture. A street with them beat an empty one 108 to 0. Feet slide in tight bends: 17 mm at 6 m radius, 33 mm at 2.5 m, 55 mm at 1.5 m. No two alike. For `crowd.ts` |
| `closeup/README.md` | **take the limits, leave the hand** | Its own judges refused the hand in 26 of 30 cases. Useful to compare with `natural-hands.ts`: middle finger 0.46 of the hand's length; index, ring and little finger 0.87, 0.94 and 0.66 of the middle one; knuckles bend −30 to 90°, middle joints 0 to 110°, end joints −5 to 80°, wrist −70 to 80°; a pad touches a flat surface over 30 mm² or more and sinks in by 1.5 mm |
| `graphic/CARD.md` | **take one finding** | Viewers liked the plain picture better, 135 to 9, but understood more with the graphics, 72 to 0. So add a graphic only where something must be explained. `film.md` |
| `archive/CARD.md` | **have** | A list of outside material with licences: `real-asset` keeps one. One thing to add: copy the sentence that grants the right |
| `onpicture/CARD.md` | **have** | Labels that follow a point: `annotations.ts` |
| `operate/README.md`, `README_compose.md` | **leave** | A seated figure with gloves that works controls, in Blender. `real-actor` has reaching and steering |

**The wear rules**, in our own words. They are the author's advice, not measurements, unless a number is plain optics:

1. Match the reach of wear to the thing: worn edges of about 3 mm and grime 1 cm deep on something held in a hand; 8 to 15 mm and 4 cm on a room.
2. Every mark has a cause. Outer edges are rubbed. Dust lies on what faces up, except where cloth and hands pass. Grime sits in inner corners, around screws and where water splashes. Runs start below a point where water gets in.
3. Hands polish: matt becomes shiny, gloss becomes dull, then paint gives way to primer and primer to metal. Say first where hands and feet go.
4. Light the wear or it does not show. Felt, suede and rubber need light from the side. Brushed metal and carbon need a long lamp that moves across them. Enamel and glass need something with an edge to mirror.
5. Glass mirrors 8 % seen straight, 17 % at 60° and 41 % at 75°.
6. Three mistakes: the same age everywhere; marks of the wrong size, since a scratch is 0.1 mm wide and from afar age is only dust and polish; and no history, such as tape, sealant or one odd screw.

## Every program in `kit/`

Most are Blender code, or run the cluster. "Leave" without a reason means one of these two.

| Program | Verdict | Why |
| --- | --- | --- |
| `camlike.py` | **take** | Category `small-camera` |
| `tremble.py` | **take the test only** | It measures whether camera shake looks machine-made. The authors measured that sums of sines written by hand put 20 to 80 % of the fast movement in one frequency. I ran its test on our nine `film-kit/handheld` recordings: eight pass and `BIKE_ON_GRAVEL_2D` misses narrowly. So we need no new shake. But `HANDYCAM_RUN` is only 65 frames long and starts again after 2.7 seconds. The test belongs in `film-kit` tests, for any shake someone writes by hand |
| `graphic/facts.py` | **take the idea** | Checks every number and name on screen against a list of facts. Goes with MengTo's `making-of-film` to `rewrite-script` |
| `animatic/` (`measure.py`, `build.py`, `draw.py`) | **idea only** | `measure.py` finds joins in a plan where two pictures are too alike: less than 30° apart and within 1.4 times the size. One line for `camera.md`. The rest draws block previews; our Studio shows the film itself |
| `photostats.py` | **doubtful** | See the survey |
| `texturecheck.py`, `texels.py` | **doubtful** | Find a repeated pattern, and count texture pixels per picture pixel. Useful in review if soft or repeating textures keep slipping through |
| `closeup/perform.py` | **doubtful** | Weight shift before a reach, follow-through, breath and small corrections, added to finished movement. `film-kit` has most of it (`reach`, `overlap`, `spring`, breath). Its small corrections of a hand near its goal are the part to compare |
| `soundgrain.py` | **leave** | Builds hail or gravel from up to a million small impacts. We use recordings. The place to look if no recording fits |
| `cammount.py` | **leave** | It measures a camera's shake against the vehicle it is fixed to. Needs tracked reference footage. Its idea is one line: compare in per cent of picture height per frame |
| `wet.py`, `paving.py`, `sky.py`, `sim.py`, `course.py`, `channels.py`, `lensing.py` (with `lensing_D.npy`, `lensing_G.npy`, `lensing_U.npy`), `craft.py`, `filmlook.py` | **leave** | Blender builders. Their ideas are in the cards above; `sky.py` belongs with `sky.md` |
| `closeup/` (`build.py`, `contact.py`, `extract.py`, `hand.py`, `look.py`, `seen.py`, `skin.py`), `operate/`, `people/` | **leave** | The hand, the seated figure and the distant people |
| `fitout/` (`panels.py`, `parts.py`, `wear.py`), `flora/` (`trees.py`, `under.py`, `scatter.py`, `wind.py`) | **leave the code** | The texts above hold what we want |
| `lensfilm/lensfilm.py` | **leave the code** | Finish on stored frames; checks taken from its card |
| `medium/` | **leave** | Baked smoke and liquid |
| `qc/` | **have most** | See `qc.md` above |
| `soundcheck.py`, `soundsheet.py`, `foley.py` | **have** | `earshot`, `real-sound` |
| `telemetry.py`, `graphic/` (`capture.py`, `fonts.py`, `gfxlib.py`, `seq.py`), `onpicture/` | **have** | `titles`, `annotations.ts`, and our renderer |
| `shutter.py`, `track.py`, `strip.py`, `burst.py`, `motionview.py`, `motiondraft.py`, `timepreview.py`, `timeaudit.py`, `reel.py`, `meshview.py`, `lookpass.py`, `pilots/` | **have or leave** | Previews and movement measures of a Blender shot. We have `render stills`, `framecheck`, `sheet` and the Studio |
| `assets.py`, `assetuse.py`, `stock.py`, `supplied.py`, `archive/` | **have** | `real-asset` |
| `shotcheck.py`, `setview.py`, `setstats.py`, `idpass.py`, `herocheck.py`, `presence.py`, `phasecheck.py`, `proofs.py`, `prooftrack.py`, `dark.py`, `samecam.py`, `samehash.py`, `closure_frames.py`, `receipt.py`, `lockqueue.py`, `build.py`, `sets/`, `compose_feasible.py`, `compose_geometry.py`, `compose_scan.py`, `compose_warn.py`, `cuda_setup.py`, `fake.py`, `timeleft`, and the agent notes `AGENTS.md`, `AGENTS_DATA.md`, `DESIGN_LANE.md` | **leave** | Steps of its own production line |

## The rest of the system

| Folder in `harness/` | Verdict | What |
| --- | --- | --- |
| `judge/` | **take four texts** | `TELLS.md`: lay the picture beside three photographs, look three times (largest surfaces, smallest things, places where things meet) and name at most five things that give it away, each with where, what and what to do instead. `close/*.json`: short lists for hand, face, body, contact, optics and text. `LINEUP.md`: at most one render among four pictures. `COLDREAD.md`: somebody who does not know the plan retells it, and lists what was never told or never paid off. To `qa-workflow.md` and `review.md`. The other judge texts belong to its own steps |
| `roles/` | **take four lines** | `READINGS.md`: clocks, counters and levels must not run backwards over a cut. `DP.md`: give a reason for the camera's height. `MOTION.md`: think in air, light, machines and distance, and give each a loop length that does not divide the others, so that they never line up. `SHOT.md`: in a long take something new every four to five seconds. To `film.md` and `camera.md`. These are the authors' opinions, not measurements. The others brief its agents; I read the first two, the parts quoted from the next two, `SOUND_FOLLOW.md` (have, `real-sound`) and the names of the rest |
| `docs/` | **take from `PHOTO.md` and `LIMITATIONS.md`** | How to judge. The others explain running the system |
| `checks`, `common`, `drivers`, `examples`, `films`, `filmwork`, `hero`, `lanework`, `node`, `pool`, `scenes`, `site`, `stages`, `tests`, `tools`, `trials` | **leave** | The production line and its examples. Judged by name and file list |

## The seven film branches

Each README links a film's code on its own branch. I read each README, compared the file lists with `kit/` in main, and read the parts named here.

| Branch, commit | Files | Holds something main lacks? |
| --- | --- | --- |
| `code2video-apollo-11`, `16d0d7ec` | 599 | **Yes, one program:** `kit/gas.py`, simulated rocket flame, smoke and steam in Blender, 1,282 lines. **Leave:** `volumetric-fx.ts` draws ours, and Baku can bake smoke. Its settings are the place to look for a rocket launch film. `kit/afteropen.py` only reloads it |
| `code2video-rally`, `ca020d34` | 120 | **No new kit file.** `post/optics.py` contains the same finish as `camlike.py`. Its own: a car simulated 480 times a second (`scene/simulate.py`), wiper and water on the windscreen from time (`water/`), and cut-open and wire views of the car in slow motion (`clay/`). **One idea** for an explainer: leave the normal shot, show the working part from outside at the same moment, and return |
| `code2video-last-bowl`, `2c96025c` | 93 | **No.** `docs/BIBLE.md` is a good example of planning a small set: one accent colour in three small doses, and steam only against something dark |
| `code2video-relay-station`, `3c743669` | 415 | **No.** Mostly stored check pictures |
| `code2video-space-elevator`, `3af3c32d` | 109 | **No** |
| `code2video-black-hole`, `009d4beb` | 64 | **No** |
| `code2video-watchmaker`, `3753f3e5` | 50 | **No** |

The scene files themselves were listed, not read: each builds one place in Blender.
