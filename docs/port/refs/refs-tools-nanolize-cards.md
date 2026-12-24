# nanolize: every card

All 24 cards in `nano-code2video/harness/kit/cards/` of NVlabs/nanolize at commit `1eabee609a29f047d9212e2050ff4a72708984c3`, read in full. (The review counted 23; `ls` gives 24.) Apache-2.0. Everything we take is an idea, a number or a test, rewritten in our own words. None of the Blender code is taken.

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

## Every card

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
| `sky.md` | **leave to refs-water-sky** | We have `film-stage/sky.ts`. Four questions worth passing on: where is the sun, is the horizon soft, what colour are the shadows, is the sky brighter than the subject. Measured: sky fill is about 7 % of the sun |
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

## Programs beside the cards

| Program | Verdict | Why |
| --- | --- | --- |
| `kit/tremble.py` | **take the test only** | It measures whether camera shake looks machine-made. The authors measured that sums of sines written by hand put 20 to 80 % of the fast movement in one frequency. I ran its test on our nine `film-kit/handheld` recordings: eight pass and `BIKE_ON_GRAVEL_2D` misses narrowly. So we need no new shake. But `HANDYCAM_RUN` is only 65 frames long and starts again after 2.7 seconds. The test belongs in `film-kit` tests, for any shake someone writes by hand |
| `kit/cammount.py` | **leave** | It measures a camera's shake against the vehicle it is fixed to. Useful only with tracked reference footage, and its idea is one line: compare in per cent of picture height per frame |
| `kit/wet.py` | **leave** | Blender builders for wet ground and drops. The sizes above are the useful part |
| `kit/photostats.py` | **doubtful** | See the survey |

## Branches that were not cloned

The README links the code of seven films, each on its own branch: `code2video-apollo-11`, `code2video-rally`, `code2video-space-elevator`, `code2video-black-hole`, `code2video-last-bowl`, `code2video-relay-station`, `code2video-watchmaker`. **I did not read them.** They are finished Blender scenes for a cluster, so they would teach at most how one scene was built. `code2video-rally` (rain, dirt road) and `code2video-last-bowl` (food, steam) are the two to open if a film needs that subject.
