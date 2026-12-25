# maxliebscher/WateryJS

**Verdict: take parts.** Its boats, its way of reading the height of the sea, and its streams are the best here and well tested. Its pictures are too stylised for our films.

## What it is

A three.js water library: waves, surf, waterfalls, boats, ice, glaciers and reefs, each with a demo.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/offshore/probes.js`, `src/lagoon/fft.js` | `packages/film-physics/src/float.ts` | The method for reading the water height at a place, on the processor: one grid for each time step, a correction for waves that push water sideways, vertical speed, and weaker short waves at the depth of the keel. Ours, `sampleHeight`, uses 24 waves and skips the correction. **Not its waves:** it rebuilds its own first tile, cut to a grid of 64, without the random triangles of swash's sea. On our sea that would typically be wrong by 0.3 m at 8 m/s and 2 m at 20 m/s. The waves, grid and blending must be ours |
| `src/offshore/hull.js` | same file | A ship is many columns, so it heaves, pitches and rolls as one body. Ours is one point |
| `src/skiff/{craft,hull,voyage,waves}.js` | same file | Small boats, which drive through the world and are steered. They ask the water only for its height, and jump back by starting again |
| `src/offshore/vessel.js` with `contact-field.js`, `spray.js`, `random.js` | same file | Ships. Fixed 60 steps a second, and it can start again from an earlier time. The ship stands still and the sea streams past; an adapter of ours turns that into travel. The foam and height map around the hull comes from here |
| `src/offshore/bow-wave.js`, `src/skiff/wake.js` | `packages/film-stage/src/ocean.ts` | Bow wave and wake that follow from the path of the boat. We have none at sea; `createRiverWater` draws straight wakes for calm rivers |
| `src/{reach,current,stone-head,stone-current,shedding,foam-paths,shore-field,wake-field,foam-drift}.js` | `packages/film-stage/src/river-flow.ts` | How a stream flows round real stones: the current, the rise in front of a stone, the calm behind it, foam and whirls. It feeds our `createRiverWater`, which looks better but has to be told the current by hand |

## What we leave out

- Materials and shading of every scene: below the Pastifact bar.
- The waves of its open sea, `src/offshore/{spectrum,transform,swell,ocean-shader}.js`. Good and well tested, but swash with a longer first tile does the same job and starts from the wind. Both together would count every wave below 8 m twice. Its foam knows its age and drifts, but its limits and lives are set by hand; see the comparison in the survey.
- `src/swash/`: a solver for shallow water at a beach, at most 90,000 cells, for a patch of 8 × 8 m. Swash's own is larger and looks better. **One idea stays:** fixed steps, a fixed run-in of 9 s, a stored state, and a replay from there with a limit of 16,384 steps.
- `src/contact.js`: bodies moving through a stream. It needs earlier frames.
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
| Small boats | `src/skiff/{craft,hull,voyage,wake,waves}.js`; `surface.js` shows how the wake is drawn |
| Ships | `src/offshore/{hull,vessel,bow-wave,contact-field,spray,random}.js`; `seaFieldHeight` and `seaFieldShade` in `ocean-shader.js` show how the map around the hull is drawn; `demo/offshore/form.js` is an example of a hull |
| Reader | `src/offshore/probes.js`, `oceanConjugate` and `oceanPressure` in `src/offshore/spectrum.js`, `src/lagoon/fft.js` |
| Streams, numbers | `src/{reach,current,stone-head,stone-current,shedding,foam-paths}.js`; they import only each other. `src/shore-field.js` makes the map of banks and stones that they are given |
| Streams, drawing | `src/wake-field.js` (whirls into the current map), `src/foam-drift.js` (foam trails); the vertex shader in `src/pass.js`, noise and bubbles in `src/textures.js` |
| Replaced by ours | the drawing of spray (by `createWaterSpray`), the waves in `src/offshore/{spectrum,sea}.js` and `src/wind-spectrum.js` (by swash's `WindSpectrum` and our reader), `src/contact.js` (left out, its slots stay empty) |

## Weight

Clone 66 MB. Source text of the boat parts: 88 KB. Boats and streams are worked out on the processor before drawing. Boats were not timed. The stream adds two passes for each frame, whirls and foam; not measured; the largest stream in the tests takes well under half a second. No new dependency.

## Fit

- **Licence:** MIT. Demo stones and plants have their own notices in `demo/land`; we take none.
- **WebGPU:** both. The parts we take are plain JavaScript.
- **Picture depends only on time:** sea and streams yes: whirls follow a timetable of 20, 40 or 60 s. `vessel.js` replays from a start, so bake a boat for each shot. The foam of `wake.js` steps forward on a grid of 320 × 320 (410 KB for each saved picture); bake it with the boat.
- **Seeds:** yes, no `Math.random` in `src`.
- **Windows:** runs. Works with three 0.185 to 0.187.
- **Alive:** 130 commits, 65 stars, last change 2026-12-24, 96 commits after release v0.8.4.

## Evidence

- Read commit `cd086ac6`.
- Ran its tests `ocean-probes`, `buoyancy-presets` and `bow-wave` with our three r187: **17 of 17 pass**. Then `reach`, `current`, `stone-head`, `shedding`, `rapids-grip` and `drainage`: **24 of 24 pass**. In the second review round also `foam`: **4 of 4 pass**, and `w07`, the tests of its open sea: 8 of 8.
- The heights of its sea were worked out from its formulas: 2.29 m with the default settings, as asked for.
- The error of its reader on our sea was calculated, not drawn: `meas\reader.ts` in the folder below.
- Ran the hosted demos with WebGPU at the highest setting: `wt-*.png` and `sheets\run-watery.jpg` in `E:\mc-webgpu\scratch\refs\refs-water-sky`. Bow wave plausible, its foam blotchy. Glacier and cracked ice good. Waterfall, barrel, reef and pack ice look like a game or cartoon.

## Following upstream

- Repository: https://github.com/maxliebscher/WateryJS, branch `main`
- Judged: `cd086ac66964af238492094f6928974b7ae48015`, 2026-12-24, 96 commits after v0.8.4 (commit `4f1a1e94`).

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/offshore/{probes,hull,vessel,contact-field,spray,random}.js`, two functions of `src/offshore/spectrum.js`, `src/lagoon/fft.js`, `src/skiff/{craft,hull,voyage,waves}.js` | `packages/film-physics/src/float.ts` | to be adapted, proposed |
| `src/offshore/bow-wave.js`, `src/skiff/wake.js` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |
| `src/skiff/surface.js`, `src/offshore/ocean-shader.js`, `demo/offshore/form.js` | same file | only as example, proposed |
| `src/{reach,current,stone-head,stone-current,shedding,foam-paths,shore-field,wake-field,foam-drift}.js`, the vertex shader in `src/pass.js`, `src/textures.js` | `packages/film-stage/src/river-flow.ts` | to be adapted, proposed |
| `src/swash/{solver,waves}.js` | `packages/film-stage/src/shore/` | only the idea, proposed |
| `demo/mangrove/flotsam.js` | `packages/film-physics/src/float.ts` | only the idea, proposed |

**Keep when updating:** all waves come from swash's sea, the reader uses the same tiles and triangles as the drawn sea, boats and wake foam are baked per shot, and our river material draws the stream.

**Update:** `git diff cd086ac66964af238492094f6928974b7ae48015..HEAD -- src/offshore src/skiff demo/offshore/form.js src/lagoon/fft.js src/reach.js src/current.js src/stone-head.js src/stone-current.js src/shedding.js src/foam-paths.js src/shore-field.js src/wake-field.js src/foam-drift.js src/pass.js src/textures.js src/swash/solver.js src/swash/waves.js demo/mangrove/flotsam.js`. Bring the tests named above along with the parts, without `rapids-grip` and the cases of `stone-head` that call `createRapids`, since we leave the rapids. `current` needs `bandTimes` from `pass.js`. `ocean-probes` must be rewritten for our waves.
