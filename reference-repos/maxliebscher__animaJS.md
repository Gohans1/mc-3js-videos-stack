# maxliebscher/animaJS

1. **Verdict:** `take parts`. Take the movement tables with a clean licence and a few insects. Leave the other animals.
2. **What it is:** 315 animal models in glTF files with code that moves them: walking, flying, grazing, hunting. Many movements were fitted to published measurements and named video clips.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Gait tables: when each foot lands, how the back and head move | the exports marked "take" in [the table below](#every-movement-table), from `src/stride-tracks.js`, `hoof-tracks.js`, `equine-strides.js`, `canine-strides.js`, `bear-strides.js`, `stock-strides.js`; `src/footfall.js` | `DOG_GAITS` in `packages/real-actor/src/travel/bodies.ts`, and a new `gait-tables.ts` beside it | Ready for a horse, bear, cow, goat or deer model; no bison, and no gallop for cattle. For the dog they must beat what we have: `DOG_GAITS` knows walk, trot, run and sneak, chosen by speed. Lion, elk, coyote, deer and kudu play recorded clips and do not need them. |
| Wing strokes of pigeon, small birds, chukar, martin, swift and swallow | clean branches of `src/bird-flight-tracks.js`; `src/bird-wings.js`, `src/skin.js` | `packages/film-props/src/wildlife.ts`, `packages/film-stage/src/birds.ts` | Folding at elbow and wrist. `createProceduralBird` folds the whole wing at the shoulder; the crows in `birds.ts` have flat wings. |
| Insect walking, jumping, swimming and flight | clean exports of `src/insect-{stride,flight,leap,swim}-tracks.js`; `src/field-walk.js`, `src/field-flight.js`, `src/motion.js`, `src/frame.js` | `packages/film-props/src/insects.ts` | Feet stay still on the flower. |
| Close-up insects, chosen one by one: bumblebee first | `assets/insects-*.glb`, notice `assets/credits/InsectWorld.txt` | asset shelf, loaded by `insects.ts` | `createInsectSwarm` draws small bodies with flapping wing planes for a distant swarm. Nothing we have survives a macro shot. |

## Every movement table

Read from the source comments, `docs/MOTION.md` and `THIRD_PARTY.md` at the pinned commit. **Take the named exports, never a whole file.** A table counts as clean when all its sources are CC0, CC BY, MIT, Apache-2.0, a published paper, or a plate by Muybridge (1887, public domain). Everything else is left: CC BY-SA, "all rights reserved", "viewed only", Giphy, television and standard YouTube clips. Pexels and Pixabay clips are left too; see "Possible later". The Muybridge plates were checked and are clean.

### Mammals

| Export | Animal | Source | Licence | Do |
| --- | --- | --- | --- | --- |
| **`stride-tracks.js`** `readTrack` | reads any table | animaJS | MIT | take |
| `step` | cat, walk | Muybridge plate 716 | public domain | take |
| `trot` | dog, trot | Muybridge 706 | public domain | take |
| `dogRun` | dog, gallop | Muybridge 707 | public domain | take |
| `catRun` | cat, gallop | Muybridge 720 | public domain | take |
| `catTrot` | cat, trot | Pexels 11788445; Pratt & Loeb 1991 | Pexels | leave |
| `catAngles`, `catHindStep` | cat, hind leg in walk | Brown et al. 2018, PLOS ONE | CC0 | take |
| **`hoof-tracks.js`** `trotRoll` | horse, hip roll in trot | Byström et al. 2023 | CC BY 4.0 | take |
| `horseBack`, `horseFore`, `horseHind`, `horseStepF`, `horseStepH` | horse, walk | Byström et al. 2018, S1 Video | CC BY 4.0 | take |
| `cattleCannon` | cow, walk | Tijssen et al. 2021 | CC BY | take |
| `cattleStepF`, `cattleStepH` | cow, walk | Higaki et al. 2025 | CC BY 4.0 | take |
| `roeBack`, `roeFore`, `roeHind` | roe deer, **gallop**, two flights in each stride, about 0.47 s | Moritz Kohls, "Galoppierende Rehe auf einem Feld" | CC BY 4.0 | take |
| `fallowWalk` | fallow deer, walk | Tokfo | CC0 | take |
| `caprineRun` | goat, run | Muybridge 679 | public domain | take |
| `ovineRun` | sheep, run | Pexels; a Dartmoor clip, CC BY 2.0 | Pexels in part | leave |
| `lambJump` | lamb, jump | Miles Wolstenholme | CC BY 2.0 | take |
| `deerJump` | deer, jump | a Giphy clip; Muybridge 691 | Giphy in part | leave |
| `roeGather` | roe deer, slower gathered gallop | Pexels, Jozef Papp | Pexels | leave |
| `stotProfile` | deer, stotting | a Giphy clip | Giphy | leave |
| `fallowTrot` | fallow deer, trot | Pexels, Zlatin Georgiev | Pexels | leave |
| `kidReach` | young goat, reaching | Pexels, Nicky Pe | Pexels | leave |
| **`equine-strides.js`** `horseTrot` | horse, trot | Muybridge 598 | public domain | take |
| `horseCanter` | horse, canter | Muybridge 621; Pexels 8624901 | Pexels in part | leave |
| `horseGallop` | horse, gallop | Muybridge 626 | public domain | take |
| `horseJump` | horse, jump | bamit001; Muybridge 636, 637 | CC BY 3.0 | take |
| **`canine-strides.js`** `canineStride` | dog, walk, trot and run | Catavitello et al. 2015 | CC BY 4.0 | take |
| `hurdle` | dog, jump | Huang et al., DogJumpingData | Apache-2.0 | take |
| **`bear-strides.js`** `bearSwing`, `bearLift`, `bearStride`, `bearRoll`, `makeBearFore` | brown bear, walk | Grebenkov; Shine et al. 2015, 2017 | CC BY 3.0; published papers | take |
| **`bison-strides.js`** `bisonGallop` | bison, gallop | one YouTube clip | standard YouTube, "viewed only" | leave; drop the file |
| **`stock-strides.js`** `cattleTrot` | cow, trot | Muybridge 672; Fischer et al. 2022 | public domain; CC BY 4.0 | take |
| `pigTrot` | pig, trot | Muybridge 675; Del Cerro; Mather | public domain; papers | take |
| `goatTrot` | goat, trot | Muybridge 678 | public domain | take |
| `sheepTrot` | sheep, trot | the goat's legs from Muybridge 678; stride time from Radeski; **contact clock (.023, .482, .461) without a source,** near a remark about "the lamb films", one of which is from Pexels | unknown in part | leave; play `goatTrot`, with the goat's clock, at Radeski's 0.62 s a stride |
| `kidBound` | young goat, bound | Pexels | Pexels | leave |
| `calfRun`, `cattleRun` | calf and cow, gallop | Polygoon newsreel | CC BY-SA 3.0 | leave |
| `cattleJump` | cow, jump | Tenhult | CC BY 3.0 | take |
| `pigJump` | pig, jump | an NBC clip on Giphy | none given | leave |
| `pigRun` | pig, run | one clip CC BY 3.0, one CC BY-SA 4.0 | CC BY-SA in part | leave |
| `camelJump` | camel, jump | National Geographic and CBC clips on Giphy | none given | leave |
| `camelRun` | camel, run | Pfau et al.; Muybridge 743 | paper; public domain | take |
| **`footfall.js`** `footfall`, **`frame.js`** | helpers | animaJS | MIT | take |

### Birds

Most tables in `bird-flight-tracks.js` are private and are picked inside the exports. Copying `flightGuide` or `birdFlightTrack` whole would bring the share-alike tables along, so our version keeps only the clean branches.

| Table, and the export that uses it | Bird | Source | Licence | Do |
| --- | --- | --- | --- | --- |
| `level`, in `pigeonStroke` | pigeon and dove, level flight | Lydia France, FullPigeons | MIT | take |
| `launch`, `brake`, in `pigeonStroke` | pigeon, take-off and landing | Shang et al.; folded return from a clip by Karthik Easvur | CC BY; **CC BY-SA 3.0** | leave; drop the `depart` and `arrive` arguments |
| `climb`, in `pigeonClimb` | pigeon, climbing | Shang et al. | CC BY 4.0 for the article; its data repository on GitHub names no licence | take: one small height curve. Copy nothing else from that repository |
| `launchSurplus` | faster beat after take-off | animaJS, code only | MIT | take |
| `chukar`, in `galliformStroke` | chukar, for gamebirds | Baier et al. 2013 | CC BY | take |
| `falcon`, in `flightGuide` | kestrel; reused for peregrine and sparrowhawk | a kestrel clip | **CC BY-SA 4.0** | leave |
| `broad`, in `flightGuide` | grey heron; reused for egret, stork, crane. Buzzard; reused for red kite | two clips | **CC BY-SA 3.0**; **CC BY-SA 3.0 NL** | leave |
| `buzzardGlide` | buzzard, beat and glide | the same buzzard clip | **CC BY-SA 3.0 NL** | leave |
| `compact`, in `flightGuide` | small songbirds, crow, kingfisher | Srinivasan et al. 2022; Chin & Lentink | CC BY; CC BY 4.0 | take |
| `mallard`, `swan`, `gull`, in `flightGuide` | duck, swan, gull | Pexels | Pexels | leave |
| `owlWing`, in `flightGuide` | barn owl, flapping | a clip; only the rate from papers | **CC BY-SA 3.0 NL** | leave |
| `martin`, `swift`, `swallow`, in `flightGuide` | house martin, swift, swallow | Rosén; Henningsson; Park; Hedenström | published papers | take |
| beat rates in `birdFlightTrack` | 13 birds, most from Pennycuick; mallard from Williamson; pigeon from France and Shang | papers; MIT; CC BY | published papers | take |
| beat rates in `birdFlightTrack` | kestrel, buzzard, grey heron, great egret | the clips above | **CC BY-SA** | leave |
| **`bird-wings.js`** `birdWings`, **`skin.js`** `makeSkinGroup` | wing with elbow and wrist | animaJS | MIT | take |

**What is left of folding wings:** pigeon in level flight and climbing, small songbirds, chukar, martin, swift, swallow. No bird of prey, heron, owl, duck, swan or gull. The credit to Cheney et al. that an earlier version named belongs to owl glides, which are in none of these files.

### Insects

| Table or export | Insect | Source | Licence | Do |
| --- | --- | --- | --- | --- |
| **`insect-stride-tracks.js`** `desertAnt`, private | ants | film with Wöhrl et al.; other data CC0 | **CC BY-SA** in part | leave |
| `cockroach`, private | six-legged walk | Bender et al. 2010 | CC BY | take |
| `insectStrideProfile`, `sampleInsectStrideTrack` | read the two above | animaJS | MIT | take, without the ant branch |
| **`insect-flight-tracks.js`** `white`, private | butterfly, beat | clip © Mitch Denda, Rutgers | all rights reserved | leave |
| `bee`, private | bee and wasp, beat | van Wijk & Schaap | CC BY 3.0 | take |
| `darter`, private | dragonfly, damselfly, beat | *Sympetrum risi* clip | **CC BY-SA 4.0** | leave |
| `fly`, `gnat`, private | flies, midges, beat | Le Roy et al., PLOS Biology | CC BY | take |
| `sphinx`, private; `mothAim` | hawk moth | Stöckl et al.; Goyret & Kelber | CC BY 4.0 | take |
| `blueFold` | blue butterfly, closing its wings | Thomas Bresson | CC BY 3.0 | take |
| `beeLift`, `beePitch` | bee, take-off | sequences © Mitch Denda | all rights reserved | leave |
| `flightTrace`, `wingMotion` | read the tables above | animaJS | MIT | take, without the branches for `white` and `darter` |
| **`insect-leap-tracks.js`** `insectLeap`, `pushPitch`, `cruise`, `turnOver`, `tuckLegs` | jumping insects | Mo 2020; Naniwa 2021; Ruan 2022; Burns 1973; Burrows 2013 | CC BY 4.0; published papers | take |
| **`insect-swim-tracks.js`** `skateStroke`, `skateFemur`, `skateTravel`, `dive`, `diveFemur`, `diveFold`, `diveSurge` | water strider, diving beetle | Bang 2025; Qi 2021; Lee 2025 | CC BY 4.0; published paper | take |
| **`field-walk.js`** `fieldWalk` | places the feet | animaJS | MIT | take |
| **`field-flight.js`** `localFlight` | short flights | animaJS; calls `beeLift`, `beePitch` | MIT | take, with our own take-off |
| **`motion.js`** `makeBumblebee`, `makeDragonfly` | visits a flower; hovers and darts | animaJS; the bumblebee calls `beePitch` | MIT | take, with our own take-off for the bee and our own beat for the dragonfly |
| `footprints`, `makeGroundBeetle` | beetle | animaJS | MIT | leave, not needed |

### Notices to carry

- **MIT, full text:** animaJS, © 2026 maxliebscher; [xr843/insect-world](https://github.com/xr843/insect-world), © 2026 xr843, from `assets/credits/InsectWorld.txt`, with every insect file; [LydiaFrance/morphing_birds](https://github.com/LydiaFrance/morphing_birds) for the pigeon.
- **Apache-2.0, licence text and any notice file:** [Senwei-Huang/DogJumpingData](https://github.com/Senwei-Huang/DogJumpingData), for `hurdle`.
- **CC BY, one credit line for each table really used** (name, title, link, licence, "changed: fitted to a curve"): Byström 2018 and 2023, Tijssen, Kohls, Wolstenholme, bamit001, Catavitello, Grebenkov, Tenhult, Shang, Higaki, Fischer, Baier, Srinivasan, Chin & Lentink, Bender, van Wijk & Schaap, Le Roy, Stöckl, Goyret & Kelber, Bresson, Mo, Naniwa, Ruan, Bang, Qi. Copy the lines from `docs/MOTION.md`.
- Radeski, Pfau, Shine, the swallow, swift and martin papers and the plates need no notice, but name them beside the table.

### Possible later, owner decides

The owner decided on 2026-12-25 that tables measured on Pexels clips stay out. Ten tables would come back if that changes. The check does not need to be done again:

| Table | Movement | Clip |
| --- | --- | --- |
| `catTrot` | cat, trot | [11788445](https://www.pexels.com/video/girl-running-with-cat-on-leash-11788445/) |
| `ovineRun` | sheep, run; also a CC BY 2.0 clip | [854926](https://www.pexels.com/video/sheep-running-854926/) |
| `roeGather` | roe deer, gathered gallop | [30396358](https://www.pexels.com/video/roe-deer-bounding-across-green-meadow-30396358/) |
| `fallowTrot` | fallow deer, trot | [5608093](https://www.pexels.com/video/a-deer-running-on-grassfield-5608093/) |
| `kidReach` | young goat, reaching | [7377022](https://www.pexels.com/video/little-goat-leaping-over-rocks-7377022/) |
| `horseCanter` | horse, canter; also Muybridge 621 | [8624901](https://www.pexels.com/video/a-horse-running-in-an-open-field-8624901/) |
| `kidBound` | young goat, bound | [37187951](https://www.pexels.com/video/playful-baby-goats-frolic-outdoors-37187951/) |
| `mallard` | duck, wings | [34760064](https://www.pexels.com/video/serene-ducks-in-flight-over-peaceful-water-34760064/) |
| `swan` | swan, wings | [35551390](https://www.pexels.com/video/graceful-swans-flying-over-serenity-lake-at-dusk-35551390/) |
| `gull` | gull, wings | [3062903](https://www.pexels.com/video/bird-avian-flying-soaring-sky-skyline-wings-spread-flaps-airborne-animal-long-shot-low-angle-slow-motion-3062903/) |

- **For:** the Pexels licence allows free use and changes without credit, and its terms include commercial use. They forbid passing the content on "on a Standalone basis"; a fitted curve is not the footage.
- **Against:** the terms also forbid "data mining, extraction" for "unauthorised purposes". Measuring a movement could be read that way. So it is less clear than CC0 or CC BY.
- A reviewer read archived copies of 24 December 2026, because the site blocks automated reading. I did not read the terms myself.
- `deerJump` would stay out in any case: it also uses a Giphy clip.

## What we leave out

- **The twelve sculpted animals** (`extras/sculpts`: cat, horse and others). They look best at medium distance, but start from Tripo Studio AI meshes and are licensed "to the extent of rights held". That is not clear enough for a public repository.
- **Bison gallop, wings of large birds, butterfly and dragonfly beat, bee take-off:** their tables have no clean licence, see above.
- **All other birds, mammals, fish and reptiles.** Live, the red kite, sand lizard, roach, sheep and coded horse look like toys. Use scanned or bought models with the gait tables above.
- Herding, hunting and ecology simulations: they plan a game world. A film places its actors.
- Two-metre grass, labs, harness, farm care.

## Weight

- Clone 303 MB without history, of which 261 MB is `assets`. Take single files, never the folder.
- Insect packs are 0.5 to 4.2 MB each, the light versions 0.2 to 0.5 MB. Measured code size for everything: 437 kB minified (187 kB gzip); the gait tables are 5 to 20 kB each.
- CPU cost not measured. No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher, for code and 252 models. 63 insects adapt [xr843/insect-world](https://github.com/xr843/insect-world), MIT, © 2026 xr843: keep that notice with every copy.
- **Data:** each table has its own source and licence, listed above with the notices to carry.
- **WebGPU:** standard materials in glTF, so yes. **One frame alone:** the tracks are sampled by phase, and `fieldWalk` reads absolute seconds. `makeBumblebee` gave the same pose in any order while it keeps one flower (tested); it remembers the moment a flower disappears, so that moment must come from the shot. `src/wildlife-motion.js` limits wing speed by the last frame and is left out. `src/ecology.js`, `src/herding.js` and `src/hunt.js` keep state and are left out.
- **Seeds:** no `Math.random` or clock in `src`. **Windows:** yes. **Alive:** very active, 0.x.

## Evidence

Read `src/`, `THIRD_PARTY.md`, `docs/MOTION.md`. Opened nine views of the hosted demo: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-an.jpg`.

Judged by eye: the bumblebee on a flower is convincing in close-up. The blue butterfly is acceptable for a second, its wings too smooth. Movement in the horse gallop and the sheepdog scene is much better than the models.

## Following upstream

- Repository https://github.com/maxliebscher/animaJS, branch `main`, commit `c388cbdb905eb77638b597828aee85b4e121a425`, 2026-12-24T20:56:42Z, package version 0.7.1, 13 commits after the tag v0.7.1.
- Tracks would be **copied** as data, one export at a time, with a sampler **adapted** to our bone names; insects **copied** as files.
- Read updates: `git diff c388cbdb905eb77638b597828aee85b4e121a425..HEAD -- src/stride-tracks.js src/hoof-tracks.js src/equine-strides.js src/canine-strides.js src/bear-strides.js src/stock-strides.js src/footfall.js src/bird-flight-tracks.js src/bird-wings.js src/insect-*-tracks.js src/field-walk.js src/field-flight.js src/motion.js src/frame.js src/skin.js docs/MOTION.md THIRD_PARTY.md`
- **Before taking a changed table,** read its entry in `docs/MOTION.md` again: a new source can bring a new licence.
- Check: play our horse or dog at one speed and measure that a planted foot does not slide more than our existing foot-plant test allows.
