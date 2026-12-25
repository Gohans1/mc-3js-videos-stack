# maxliebscher/AllWeatherJS

**Verdict: take parts.** The best lightning, and storms that can be drawn at any moment. Its sky is not to real scale, so the clouds come from cloud-atlas.

## What it is

A three.js weather library: clouds, rain, snow, fog, storm fronts, lightning and tornadoes, with example films.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `src/weather/channel.js` | `packages/film-stage/src/storm.ts` | A seeded, branching lightning channel that can be sent through chosen points |
| `strokeAt` in `src/weather/lightning.js` | same file | How bright a strike is over time: a faint leader (0.116 s), a first and two repeated strokes, and separate curves for bolt, ground and afterglow. A plain function of its age. Ours, `createStormLightning`, flashes the light but draws no leader and does not light the cloud |
| `src/weather/strikes.js` | same file | Where a strike starts and touches. **Not** its `envelope()`: that is one flash without repeats |
| `src/directed-strikes.js` | same file | The director says where and when it strikes |
| `lightDischarge` in `src/clouds/march.js` | `packages/film-stage/src/clouds.ts` | The cloud glows from inside around the strike |
| `src/storm-front.js` | `packages/film-stage/src/storm.ts` | Wind, rain and darkness arrive as a moving line; a plain function of time and place |
| `src/clouds/curtain.js` | `packages/film-stage/src/clouds.ts` | The grey veil of rain under a far cloud, with `src/weather/column.js` |
| `sunWindow` in `src/clouds/sunbeams.js` | same file | Sunbeams between clouds, also with the sun outside the picture: 20 steps through a cloud shadow map, 8 where the view passes no cloud. Nothing beyond 63° from the sun. Its lengths fit clouds at 307 m and must be set again. The winner for beams outdoors; see "Light shafts" in the survey |
| the "Primary bow" block in `src/clouds/march.js` | same file | A rainbow opposite the sun, with a faint second one, from view and sun only. About 15 lines; we have none |

## What we leave out

- Its sky and cloud shapes: cloud base at 307 m and a small planet, with many colours set by hand. Beside a real landscape the scale would be wrong.
- `src/clouds/shadows.js`: a good shadow map of the clouds, but Solstice has the same in 47 lines of WGSL. Keep two ideas: ground, trees and air all read the same map, and the rain veil is stored in its spare channels.
- Rain and snow near the camera (`src/precipitation-core.js`, at most 2,700 drops, steps forward). Ours, `createRainSheet` and `createDepthSnowField`, are functions of time and handle roofs and headlights. (Ours has two faults, listed in the survey.)
- `src/rain-skin.js`, `src/runoff.js`, wet leaves with drops running along them: nice in close-up, no film asks for it.
- `src/tornado.js`, `src/weather/vortex.js`: doubtful, see the survey file.
- Its WebGPU way: it translates GLSL while the page runs. We write WGSL or TSL.

## Files that hold the behaviour

| Subject | Files |
| --- | --- |
| Lightning | `src/weather/{lightning,channel,strikes}.js`, `src/directed-strikes.js`, `lightDischarge` in `src/clouds/march.js` |
| Storm front | `src/storm-front.js` |
| Far rain | `src/clouds/curtain.js`, `src/weather/column.js`, `stormRain` in `src/storm-front.js`. It also asks `rainCell`, `weatherUV` and `cloudGrain` in `density.js` and `showerSource` in `layers.js` where rain falls; the weather map of cloud-atlas must answer that instead |
| Sunbeams | `src/clouds/sunbeams.js` |
| Rainbow | the block in `trace()` of `src/clouds/march.js`; its strength is set in `src/sky.js` |
| Replaced by ours | `src/clouds/{density,layers,light,atmosphere,shadows}.js`, `src/weather/{atmosphere,solar-air}.js`: clouds, air and shadow map come from cloud-atlas and Solstice |

## Weight

Clone 278 MB, mostly videos. Source text of the parts: about 58 KB. Cost on the GPU was not measured. No new dependency.

## Fit

- **Licence:** MIT; its media were made by the author's code.
- **WebGPU:** yes, by translation from GLSL.
- **Picture depends only on time:** strikes and front, yes. Beams and the rain veil near the ground (`groundShower`) only if their map is drawn again for every frame: `shadows.js` keeps the old map until the clouds have moved about 0.7 m (it compares the squared distance with 0.52) or 0.185 s have passed. `showerLight` and `localShower` read no stored map. `createWeather.update(dt)` as a whole steps forward; leave it.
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
| `src/weather/channel.js`, `strikes.js`, `lightning.js`, `src/directed-strikes.js`, `src/storm-front.js` | `packages/film-stage/src/storm.ts` | to be adapted, proposed |
| `src/clouds/{curtain,sunbeams}.js`, `src/weather/column.js`, `lightDischarge` and the rainbow in `src/clouds/march.js` | `packages/film-stage/src/clouds.ts` | to be adapted, proposed |

**Keep when updating:** number and times of the repeated strokes from the seed, as in `evaluateStrikeEnvelope`; our thunder delay (`thunderDelaySec`) and recorded thunder, real distances, WGSL instead of translated GLSL.

**Update:** `git diff e93a83d03d4cf1432a5467630a65eb8650011d20..HEAD -- src/weather src/directed-strikes.js src/storm-front.js src/clouds`. Bring their tests for the parts along; they must still pass.
