# maxliebscher/KonstruktJS

1. **Verdict:** `take parts`, a small set. Bridges, stone masonry and the rig that builds a structure piece by piece.
2. **What it is:** 95 generators for things built outdoors, made of separate named parts: bridges, walls, fences, stairs, gates, boardwalks, a ruin, a castle, a water wheel.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Rope bridge, stone arch bridge, timber bridge, stepping logs | `src/crossings/` (`bridges.js`, `ropes.js`, `masonry.js`, `timber-bridge.js`, `logs.js`, `geometry.js`), `src/structure.js` `buildStructure`, `spanBetween` | new `packages/film-props/src/structures/` | We have no bridge at all. |
| Dry stone and dressed walls, arches, steps | `src/stonecraft/`, `src/stone/` | same | Every stone is its own part, so `film-physics` can knock the wall down. |
| Assembly rig: parts fly in and lock, by time, forward or back | `src/assemblyRig.js`, `src/assemblyOrder.js`, `src/rigid.js` | `packages/film-props/src/structures/assembly.ts` | "How it was built" shots, on our own models too. |

Our own scanned wood and stone materials replace `src/finishes.js`. That is the difference between these shapes looking real and looking like a catalogue.

## What we leave out

- Fences: `farm/fence.ts` and `createChainFence` cover them. Take one construction from `src/fences/` only if a film asks.
- Garden furniture, play yard, pools, pergolas, roads: scans or existing props are better.
- Castle, house front, roof, plaster and Gothic parts: unpublished half-finished pages; their materials use the old WebGL hook.
- Terrain, water, plants and animals in its demos: other sources are better.

## Weight

- Clone 28 MB without history; source 36,900 lines.
- Measured: whole library 851 kB minified (329 kB gzip); the parts above are roughly a quarter (estimate).
- Measured on this CPU: arch bridge 10,500 triangles in 8 to 19 ms; rope bridge 44,600 in 14 to 21 ms; three meshes each.
- No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher; includes MIT code from Split Rail Fence Lab. Textures are computed.
- **WebGPU:** the chosen parts are plain geometry. **Pure function of time:** the assembly rig takes a position on its own timeline. **Seeds:** yes; two builds hashed the same; no `Math.random`.
- **Windows:** yes. **Alive:** very active, 0.x.

## Evidence

Read `src/crossings`, `src/stonecraft`, the README and `THIRD_PARTY.md`. Ran `kon.mjs`. Opened the hosted gorge and bench: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-k.jpg`. @@CASTLE@@

Judged by eye: shapes and joints are right, wood and stone look computer-made. Hence shape yes, material no.

## Following upstream

- Repository https://github.com/maxliebscher/KonstruktJS, branch `main`, commit `5565a78c26722b911d1abf47e116142ef3563b24`, 2026-12-24T21:57:31Z, package version 0.12.1.
- Geometry would be **copied**, materials **ours**, the assembly rig **adapted** to accept any group with named parts.
- Read updates: `git diff 5565a78c26722b911d1abf47e116142ef3563b24..HEAD -- src/crossings src/stonecraft src/stone src/structure.js src/assemblyRig.js src/assemblyOrder.js src/rigid.js`
- Check: same path and seed give the same hash; every part has a name and closed geometry that `film-physics` accepts as a convex body.
