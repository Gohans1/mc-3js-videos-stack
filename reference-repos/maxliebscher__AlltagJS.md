# maxliebscher/AlltagJS

1. **Verdict:** `take parts`, item by item, only when a film needs one.
2. **What it is:** 435 everyday objects with working joints and handles: wheelbarrow, bicycle, watering can, secateurs, phone box, post box, bus stop, carts, boats and tools.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Wheelbarrow, watering can, secateurs and similar tools | `src/garden/wheelbarrow.js`, `can.js`, `tools.js`, `src/garden/plans.js`, `src/geometry.js`, `src/skin.js` | `packages/film-props/src/garden-tools.ts` | Joints with limits and grip points, so an actor can really use them. The shelf has a scanned watering can (`watering_can_metal_01`) without joints or grips; we have no wheelbarrow and no secateurs. |
| The idea of one description per object: size, grips, contacts, joint range | `src/plan.js` `describeObject`, `src/use.js` | idea for `packages/film-props/src/shared.ts` | An AI can ask where the hand goes instead of guessing. |

## What we leave out

- The bulk import of 435 models. In the street view, boxes, signs and houses look like a clean toy town. `street.ts`, `urban.ts` and scanned models cover streets.
- German street signs and shop fronts, demo sites, plain WebGL finishes in `src/materials.js`.

## Weight

- Clone 19 MB without history; source 32,400 lines. Measured: 1.53 MB minified (541 kB gzip) for everything, so never import the whole. Single items load on their own.
- Upstream measured one object at 43,000 triangles near and 12,300 mid; that is their claim.
- No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 maxliebscher; textures are computed.
- **WebGPU:** standard materials, so yes. **One frame alone:** yes; joints are set by values from 0 to 1. **Seeds:** yes; no `Math.random` in `src`.
- **Windows:** yes. **Alive:** very active, 0.x.

## Evidence

Read `src/garden`, `src/materials.js`, `docs/measurements.md`. Opened four views of the hosted demo: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-k.jpg` (lower half).

Judged by eye: the wheelbarrow wheel with rust and worn paint holds up in close-up. Watering can and secateurs are good at medium distance.

## Following upstream

- Repository https://github.com/maxliebscher/AlltagJS, branch `main`, commit `01276ff5699edccc8305d7a605db037f935dee22`, 2026-12-24T22:43:58+01:00, package version 0.3.0, 104 commits after the tag v0.3.0.
- Items would be **copied** with our materials; the description is an **idea**.
- Read updates: `git diff 01276ff5699edccc8305d7a605db037f935dee22..HEAD -- src/garden src/geometry.js src/skin.js src/plan.js src/use.js`
- Check: move every joint through its range and confirm the parts do not cross; compare the wheel with upstream's `?site=yard&view=wheel`.
