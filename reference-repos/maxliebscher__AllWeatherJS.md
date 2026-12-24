# maxliebscher/AllWeatherJS

**Verdict: take parts.** The best lightning, and storms that can be drawn at any moment. Its sky is not to real scale, so the clouds come from cloud-atlas.

## What it is

A three.js weather library: clouds, rain, snow, fog, storm fronts, lightning and tornadoes, with example films.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/weather/channel.js` | `packages/film-stage/src/storm.ts` | A seeded, branching lightning channel that can be sent through chosen points |
| `src/weather/strikes.js` | same file | The course of a strike as a plain function of time: leader, strokes, afterglow, where it touches. Ours, `createStormLightning`, flashes the light but draws no leader and does not light the cloud |
| `src/directed-strikes.js` | same file | The director says where and when it strikes |
| `lightDischarge` in `src/clouds/march.js` | `packages/film-stage/src/clouds.ts` | The cloud glows from inside around the strike |
| `src/storm-front.js` | `packages/film-stage/src/storm.ts` | Wind, rain and darkness arrive as a moving line; a plain function of time and place |
| `src/clouds/curtain.js` | `packages/film-stage/src/clouds.ts` | The grey veil of rain under a far cloud |

## What we leave out

- Its sky and cloud shapes: cloud base at 307 m and a small planet, with many colours set by hand. Beside a real landscape the scale would be wrong.
- `src/clouds/shadows.js`: a good shadow map of the clouds, but Solstice has the same in 47 lines of WGSL. Keep one idea: ground, trees and air must all read the same map.
- Rain and snow near the camera (`src/precipitation-core.js`, at most 2,700 drops, steps forward). Ours, `createRainSheet` and `createDepthSnowField`, are functions of time and handle shutter, roofs and headlights.
- `src/runoff.js`, drops running along leaves: nice in close-up, no film asks for it.
- `src/tornado.js`, `src/weather/vortex.js`: doubtful, see the survey file.
- Its WebGPU way: it translates GLSL while the page runs. We write WGSL or TSL.

## Weight

Clone 278 MB, mostly videos. Source text of the parts: about 58 KB. Cost on the GPU was not measured. No new dependency.

## Fit

- **Licence:** MIT; its media were made by the author's code.
- **WebGPU:** yes, by translation from GLSL.
- **Picture depends only on time:** the parts we take, yes. `createWeather.update(dt)` as a whole steps forward; leave it.
- **Seeds:** yes, no `Math.random` in `src`.
- **Windows:** runs. **Alive:** 16 commits, 138 stars, last change 2026-12-23.

## Evidence

- Read commit `e93a83d0`.
- Ran its tests `channel`, `storm-front`, `directed-strikes` and `lightning` with our three r187: **30 of 30 pass**.
- Ran the hosted demos: `aw-shelf.png` and `aw-strike.png` in `E:\mc-webgpu\scratch\refs\refs-water-sky\shots`. The storm shelf with its rain veil is very good. The bolt with a lit cloud is good; rain streaks look a little drawn.
- `aw-directed.png` and `aw-tornado.png` show only the paused first moment. The tornado was judged from the author's film sheet `sheets\AllWeatherJS-Skies.jpg`.

## Following upstream

- Repository: https://github.com/maxliebscher/AllWeatherJS, branch `main`
- Judged: `e93a83d03d4cf1432a5467630a65eb8650011d20`, 2026-12-23. No release; `package.json` says 0.3.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `src/weather/channel.js`, `src/weather/strikes.js`, `src/directed-strikes.js`, `src/storm-front.js` | `packages/film-stage/src/storm.ts` | to be adapted, proposed |
| `src/clouds/curtain.js`, `lightDischarge` in `src/clouds/march.js` | `packages/film-stage/src/clouds.ts` | to be adapted, proposed |

**Keep when updating:** our thunder delay (`thunderDelaySec`) and recorded thunder, real distances, WGSL instead of translated GLSL.

**Update:** `git diff e93a83d03d4cf1432a5467630a65eb8650011d20..HEAD -- src/weather src/directed-strikes.js src/storm-front.js src/clouds`. Bring their tests for the parts along; they must still pass.
