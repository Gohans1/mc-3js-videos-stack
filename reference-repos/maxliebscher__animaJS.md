# maxliebscher/animaJS

1. **Verdict:** `take parts`. Take the measured movement data and a few insects. Leave the other animals.
2. **What it is:** 315 animal models in glTF files with code that moves them: walking, flying, grazing, hunting. Many movements were fitted to published measurements and named video clips.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Gait tables: when each foot lands, how the back and head move | `src/stride-tracks.js` `readTrack`, `src/hoof-tracks.js`, `src/equine-strides.js`, `src/canine-strides.js`, `src/bear-strides.js`, `src/bison-strides.js`, `src/stock-strides.js`, `src/footfall.js`; sources in `docs/MOTION.md` | `DOG_GAITS` in `packages/real-actor/src/travel/bodies.ts`, and a new `gait-tables.ts` beside it | Ready for a horse, bear, bison or cow model. For the dog they must beat what we have: `DOG_GAITS` knows walk, trot, run and sneak, chosen by speed. The first version of this file said our dog has one walk only; that was wrong. Lion, deer and kudu play recorded clips and do not need them. |
| Bird wing strokes and glides | `src/bird-flight-tracks.js`, `src/bird-wings.js`, `src/skin.js` | `packages/film-props/src/wildlife.ts`, `packages/film-stage/src/birds.ts` | Elbow and wrist folding instead of a flat flap. |
| Insect walking and flight tracks | `src/insect-{stride,flight,leap,swim}-tracks.js`, `src/field-walk.js`, `src/field-flight.js`, `src/motion.js`, `src/frame.js` | `packages/film-props/src/insects.ts` | Feet stay still on the flower. |
| Close-up insects, chosen one by one: bumblebee first | `assets/insects-*.glb`, notice `assets/credits/InsectWorld.txt` | asset shelf, loaded by `insects.ts` | We have a swarm of dots and nothing for a macro shot. |

## What we leave out

- **The twelve sculpted animals** (`extras/sculpts`: cat, horse and others). They look best at medium distance, but start from Tripo Studio AI meshes and are licensed "to the extent of rights held". That is not clear enough for a public repository.
- **All other birds, mammals, fish and reptiles.** Live, the red kite, sand lizard, roach, sheep and coded horse look like toys. Use scanned or bought models with the gait tables above.
- Herding, hunting and ecology simulations: they plan a game world. A film places its actors.
- Two-metre grass, labs, harness, farm care.

## Weight

- Clone 303 MB without history, of which 261 MB is `assets`. Take single files, never the folder.
- Insect packs are 0.5 to 4.2 MB each, the light versions 0.2 to 0.5 MB. Measured code size for everything: 437 kB minified (187 kB gzip); the gait tables are 5 to 20 kB each.
- CPU cost not measured. No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher, for code and 252 models. 63 insects adapt [xr843/insect-world](https://github.com/xr843/insect-world), MIT, © 2026 xr843: keep that notice with every copy.
- **Data credits:** several gait tables come from CC BY 4.0 or CC BY 3.0 data, so the credit lines in `docs/MOTION.md` must travel with them (for example Byström et al. for the horse, Catavitello et al. for the dog, Cheney et al. for owls). **Leave out any table whose only source is a CC BY-SA clip** (wild boar, adult goat, one cattle gallop, lynx) until someone decides whether the fitted numbers count as a derived work.
- **WebGPU:** standard materials in glTF, so yes. **One frame alone:** the tracks are sampled by phase, and `fieldWalk` reads absolute seconds. `makeBumblebee` gave the same pose in any order while it keeps one flower (tested); it remembers the moment a flower disappears, so that moment must come from the shot. `src/wildlife-motion.js` limits wing speed by the last frame and is left out. `src/ecology.js`, `src/herding.js` and `src/hunt.js` keep state and are left out.
- **Seeds:** no `Math.random` or clock in `src`. **Windows:** yes. **Alive:** very active, 0.x.

## Evidence

Read `src/`, `THIRD_PARTY.md`, `docs/MOTION.md`. Opened nine views of the hosted demo: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-an.jpg`.

Judged by eye: the bumblebee on a flower is convincing in close-up. The blue butterfly is acceptable for a second, its wings too smooth. Movement in the horse gallop and the sheepdog scene is much better than the models.

## Following upstream

- Repository https://github.com/maxliebscher/animaJS, branch `main`, commit `c388cbdb905eb77638b597828aee85b4e121a425`, 2026-12-24T20:56:42Z, package version 0.7.1, 13 commits after the tag v0.7.1.
- Tracks would be **copied** as data with a sampler **adapted** to our bone names; insects **copied** as files.
- Read updates: `git diff c388cbdb905eb77638b597828aee85b4e121a425..HEAD -- src/stride-tracks.js src/hoof-tracks.js src/*-strides.js src/footfall.js src/bird-flight-tracks.js src/bird-wings.js src/insect-*-tracks.js src/field-walk.js src/field-flight.js src/motion.js src/frame.js src/skin.js docs/MOTION.md THIRD_PARTY.md`
- Check: play our horse or dog at one speed and measure that a planted foot does not slide more than our existing foot-plant test allows.
