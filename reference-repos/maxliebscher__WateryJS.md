# maxliebscher/WateryJS

**Verdict: take parts.** Its boats, long sea waves and streams are the best here and well tested. Its pictures are too stylised for our films.

## What it is

A three.js water library: waves, surf, waterfalls, boats, ice, glaciers and reefs, each with a demo.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/offshore/probes.js` | `packages/film-physics/src/float.ts` | Reads the exact water height at a place, on the processor. It corrects for waves that push water sideways. Ours, `sampleHeight`, uses 24 waves and skips that correction, so boats float beside the wave they should be on |
| `src/offshore/hull.js` | same file | A boat is many columns, so it heaves, pitches and rolls as one body. Ours is one point |
| `src/offshore/vessel.js` | same file | Fixed 60 steps a second, and it can start again from an earlier time. This is how to make boats repeatable |
| `src/offshore/bow-wave.js`, `src/skiff/wake.js` | `packages/film-stage/src/ocean.ts` | Bow wave and wake that follow from the path of the boat. We have none at sea; `createRiverWater` draws straight wakes for calm rivers |
| `src/offshore/spectrum.js`, `src/lagoon/fft.js` | `packages/film-stage/src/ocean.ts` | How the waves are laid out: three tiles of 264, 31 and 5.75 m, each with its own range of wavelengths, so none is counted twice. One table feeds picture and boats. Ours counts some waves twice; swash has none longer than 8 m. Height and steepness then come from swash's `WindSpectrum`, because this one asks for a height and period instead of a wind |
| `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js` | `packages/film-stage/src/river-flow.ts` | How a stream flows round real stones: the current, the rise in front of a stone, the calm behind it, foam and whirls. It feeds our `createRiverWater`, which looks better but has to be told the current by hand |

## What we leave out

- Materials and shading of every scene: below the Pastifact bar.
- `src/swash/`, `src/shore-memory.js`: swash does the shore better.
- `src/offshore/{ocean-gpu,ocean-shader,ocean}.js`, drawing the sea: swash's foam and distance handling are better.
- `src/rapids.js`: white water that looks like a game.
- `src/buoyancy.js`: an older version of the boats with four waves.
- `src/thicket.js`, `src/drainage.js`: current through reeds, puddles in hollows. Good, tested, no film asks; on the doubtful list.
- `src/surf-zone.js`, a wave curling over: good movement, but the water looks like plastic. Doubtful, see the survey file.
- `src/plunge.js`, `sheet.js`, `droplets.js`, a waterfall: like a game. Also doubtful. Our `createAnalyticWater` has a waterfall mode.
- `src/ice/`: footprints cracking ice and glaciers look good, pack ice looks like a cartoon. No film asks for ice; look here first when one does.
- The rest of `src/lagoon/`: reef and light patterns; the coral is a cartoon and swash has caustics.

## Files that hold the behaviour

| Subject | Files |
| --- | --- |
| Boats | `src/offshore/{probes,hull,vessel,bow-wave,contact-field,random}.js`, `src/skiff/{wake,waves}.js` |
| Sea layout | `src/offshore/{spectrum,sea,random}.js`, `src/lagoon/fft.js` |
| Streams | `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js`; they import only each other |
| Replaced by ours | `src/offshore/spray.js` (by `createWaterSpray`), `src/wind-spectrum.js` (by swash's `WindSpectrum`) |

## Weight

Clone 66 MB. Source text of the boat parts: 88 KB. Boats and streams are worked out on the processor before drawing. Boats were not timed; the largest stream in the tests takes well under half a second. No new dependency.

## Fit

- **Licence:** MIT. Demo stones and plants have their own notices in `demo/land`; we take none.
- **WebGPU:** both. The parts we take are plain JavaScript.
- **Picture depends only on time:** sea and streams yes: whirls follow a timetable of 20, 40 or 60 s. `vessel.js` replays from a start, so bake a boat for each shot. The foam of `wake.js` steps forward on a grid of 320 × 320 (410 KB for each saved picture); bake it with the boat.
- **Seeds:** yes, no `Math.random` in `src`.
- **Windows:** runs. Works with three 0.185 to 0.187.
- **Alive:** 130 commits, 65 stars, last change 2026-12-24, 96 commits after release v0.8.4.

## Evidence

- Read commit `cd086ac6`.
- Ran its tests `ocean-probes`, `buoyancy-presets` and `bow-wave` with our three r187: **17 of 17 pass**. Then `reach`, `current`, `stone-head`, `shedding`, `rapids-grip` and `drainage`: **24 of 24 pass**.
- The heights of its sea were worked out from its formulas: 2.29 m with the default settings, as asked for.
- Ran the hosted demos with WebGPU at the highest setting: `wt-*.png` and `sheets\run-watery.jpg` in `E:\mc-webgpu\scratch\refs\refs-water-sky`. Bow wave plausible, its foam blotchy. Glacier and cracked ice good. Waterfall, barrel, reef and pack ice look like a game or cartoon.

## Following upstream

- Repository: https://github.com/maxliebscher/WateryJS, branch `main`
- Judged: `cd086ac66964af238492094f6928974b7ae48015`, 2026-12-24, 96 commits after v0.8.4 (commit `4f1a1e94`).

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/offshore/{probes,hull,vessel,contact-field,random}.js` | `packages/film-physics/src/float.ts` | to be adapted, proposed |
| `src/offshore/bow-wave.js`, `src/skiff/{wake,waves}.js` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |
| `src/offshore/{spectrum,sea}.js`, `src/lagoon/fft.js` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |
| `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js` | `packages/film-stage/src/river-flow.ts` | to be adapted, proposed |

**Keep when updating:** wave height comes from the wind through swash's `WindSpectrum`, boats and wake foam are baked per shot, and our river material draws the stream.

**Update:** `git diff cd086ac66964af238492094f6928974b7ae48015..HEAD -- src/offshore src/skiff/wake.js src/skiff/waves.js src/lagoon/fft.js src/reach.js src/current.js src/stone-head.js src/stone-current.js src/shedding.js src/foam-paths.js`. Bring the nine tests named above along with the parts; they must still pass.
