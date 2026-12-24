# maxliebscher/WateryJS

**Verdict: take parts.** Its boats and wave sampling are the best here and well tested. Its pictures are too stylised for our films.

## What it is

A three.js water library: waves, surf, waterfalls, boats, ice, glaciers and reefs, each with a demo.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/offshore/probes.js` | `packages/film-physics/src/float.ts` | Reads the exact water height at a place, on the processor. It corrects for waves that push water sideways. Ours, `sampleHeight`, uses 24 waves and skips that correction, so boats float beside the wave they should be on |
| `src/offshore/hull.js` | same file | A boat is many columns, so it heaves, pitches and rolls as one body. Ours is one point |
| `src/offshore/vessel.js` | same file | Fixed 60 steps a second, and it can start again from an earlier time. This is how to make boats repeatable |
| `src/offshore/bow-wave.js`, `src/skiff/wake.js` | `packages/film-stage/src/ocean.ts` | Bow wave and wake that follow from the path of the boat. We have none |

## What we leave out

- Materials and shading of every scene: below the Pastifact bar.
- `src/swash/`, `src/shore-memory.js`: swash does the shore better.
- `src/offshore/spectrum.js`, `sea.js`: swash has the better sea.
- `src/surf-zone.js`, a wave curling over: good movement, but the water looks like plastic. Doubtful, see the survey file.
- `src/plunge.js`, `sheet.js`, `droplets.js`, a waterfall: like a game. Also doubtful. Our `createAnalyticWater` has a waterfall mode.
- `src/ice/`: footprints cracking ice and glaciers look good, pack ice looks like a cartoon. No film asks for ice; look here first when one does.
- `src/lagoon/`: reef and light patterns; the coral is a cartoon and swash has caustics.

## Weight

Clone 66 MB. Source text of the parts: 88 KB. The boat work runs on the processor; its cost was not measured. No new dependency.

## Fit

- **Licence:** MIT. Demo stones and plants have their own notices in `demo/land`; we take none.
- **WebGPU:** both. The parts we take are plain JavaScript.
- **Picture depends only on time:** most parts, and `vessel.js` replays from a start. Bake a boat for each shot.
- **Seeds:** yes, no `Math.random` in `src`.
- **Windows:** runs. Works with three 0.185 to 0.187.
- **Alive:** 130 commits, 65 stars, release v0.8.4, last change 2026-12-24.

## Evidence

- Read commit `cd086ac6`.
- Ran its tests `ocean-probes`, `buoyancy-presets` and `bow-wave` with our three r187: **17 of 17 pass**.
- Ran the hosted demos with WebGPU at the highest setting: `wt-*.png` and `sheets\run-watery.jpg` in `E:\mc-webgpu\scratch\refs\refs-water-sky`. Bow wave plausible, its foam blotchy. Glacier and cracked ice good. Waterfall, barrel, reef and pack ice look like a game or cartoon.

## Following upstream

- Repository: https://github.com/maxliebscher/WateryJS, branch `main`
- Judged: `cd086ac66964af238492094f6928974b7ae48015`, 2026-12-24, release v0.8.4.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/offshore/probes.js`, `hull.js`, `vessel.js` | `packages/film-physics/src/float.ts` | to be adapted, proposed |
| `src/offshore/bow-wave.js`, `src/skiff/wake.js` | `packages/film-stage/src/ocean.ts` | to be adapted, proposed |

**Keep when updating:** the wave data come from our sea, not theirs, and boats are baked per shot.

**Update:** `git diff cd086ac66964af238492094f6928974b7ae48015..HEAD -- src/offshore src/skiff/wake.js`. Bring their three tests along with the parts; they must still pass.
