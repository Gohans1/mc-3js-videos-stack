# maxliebscher/KonstruktJS

1. **Verdict:** `take parts`, a small set. Bridges, stone masonry, castle walls and ruins, and the rig that builds a structure piece by piece.
2. **What it is:** 95 generators for things built outdoors, made of separate named parts: bridges, walls, fences, stairs, gates, boardwalks, a ruin, a castle, a water wheel.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Rope bridge, stone arch bridge, timber bridge, stepping logs | `src/crossings/` (`bridges.js`, `ropes.js`, `masonry.js`, `timber-bridge.js`, `logs.js`, `geometry.js`), `src/stone/path.js`, `src/paths/strip.js`, `src/terrain/site.js`, `src/outlet.js` | new `packages/film-props/src/structures/` | We have one concrete wildlife overpass with deck, columns and abutments (`film-worlds/src/savanna-highway/parts.ts`), and `createRope`. No rope, stone or timber bridge. |
| Dry stone and dressed walls, arches, steps | `src/stonecraft/`, `src/stone/`, `src/apertures.js`, `src/terrain/mesh.js` | same | Every stone is its own part, so `film-physics` can knock the wall down. |
| Castle towers, curtain walls, broken walls, rubble heaps | `src/castle/` (`stonework.js`, `parts.js`, `facing.js`), without `materials.js` and `textures.js` | same | We have no castle or ruin in code, only flat scans such as `castle_wall_slates`, which can be its material. Any wall can be cut along a broken edge, and close walls can be laid in real stones. |
| Assembly rig: parts fly in and lock, by time, forward or back | `src/assemblyRig.js`, `src/assemblyOrder.js`, `src/rigGroup.js`, `src/rigid.js` | `packages/film-props/src/structures/assembly.ts` | "How it was built" shots, on our own models too. |

`src/structure.js` is replaced by ours: it imports 121 files, nearly the whole library. Call the builders directly.

Our own scanned wood and stone materials replace `src/finishes.js`. That is the difference between these shapes looking real and looking like a catalogue.

## What we leave out

- Fences: `farm/fence.ts` and `createChainFence` cover them. Take one construction from `src/fences/` only if a film asks.
- Garden furniture, play yard, pools, pergolas, roads: scans or existing props are better.
- Gothic chapel, house front, tiled roof, plaster, log house and water wheel: good shapes in our local render, but one-off buildings. Take one when a film asks.
- Castle, house front and plaster materials: they use the old WebGL hook. Ours replace them.
- Terrain, water, plants and animals in its demos: other sources are better.

## Weight

- Clone 28 MB without history; source 36,900 lines.
- Measured: whole library 851 kB minified (329 kB gzip); the parts above are 48 files with 11,700 lines, about a third.
- Measured on this CPU: arch bridge 10,500 triangles in 8 to 19 ms; rope bridge 44,600 in 14 to 21 ms; three meshes each. A tower, a 20 m wall, a broken tower and a rubble heap together: 10,900 triangles in 20 to 39 ms.
- No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher; includes MIT code from Split Rail Fence Lab. Textures are computed.
- **WebGPU:** the chosen parts are plain geometry. **One frame alone:** yes. The assembly rig takes one progress value from 0 to 1. A falling wall is a bake of `film-physics`. **Seeds:** yes; two builds of each bridge and of the castle parts hashed the same; no `Math.random`.
- **Windows:** yes. **Alive:** very active, 0.x.

## Evidence

Read `src/crossings`, `src/stonecraft`, `src/castle`, the README and `THIRD_PARTY.md`. Ran `kon.mjs` and `castle.mjs` in `E:\mc-webgpu\scratch\refs\refs-nature-vfx`. Opened the hosted gorge and bench: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-k.jpg`. The castle, ruin, roof and water wheel pages are not on the hosted site (404), so they were run from the clone: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-k2.jpg`. The castle holds up at 50 m; its stains and stone tone repeat.

Judged by eye: shapes and joints are right, wood and stone look computer-made. Hence shape yes, material no.

## Following upstream

- Repository https://github.com/maxliebscher/KonstruktJS, branch `main`, commit `5565a78c26722b911d1abf47e116142ef3563b24`, 2026-12-24T21:57:31Z, package version 0.12.1, no release.
- Geometry would be **copied**, materials **ours**, the assembly rig **adapted** to accept any group with named parts.
- Read updates: `git diff 5565a78c26722b911d1abf47e116142ef3563b24..HEAD -- src/crossings src/stonecraft src/stone src/castle src/assemblyRig.js src/assemblyOrder.js src/rigGroup.js src/rigid.js src/paths/strip.js src/terrain/site.js src/terrain/mesh.js src/outlet.js src/apertures.js`
- Check: same path and seed give the same hash; every part has a name and closed geometry that `film-physics` accepts as a convex body.
