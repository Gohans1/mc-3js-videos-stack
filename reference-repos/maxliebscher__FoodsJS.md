# maxliebscher/FoodsJS

1. **Verdict:** `take parts`. Breads, pastry, sushi and cheese, and above all the way food cooks and spoils.
2. **What it is:** 335 generated dishes that share one material. Each has absolute states for raw, browned, burnt, mouldy, wilted and wet.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| The food material with cook, char, mould, wilt and crumb | `src/grain.js`, `src/skins.js`, `src/pantry.js` `createPantry`, `src/kitchen.js` `cook`, `age`, `src/math.js` | new `packages/film-stage/src/food-material.ts` | A steak can brown and bread can mould over a shot. No food of ours changes with time (searched for cook, brown, toast, mould). |
| Shape builder and dish parts | `src/mesher.js`, `src/parts.js`, `src/index.js` `buildFood`, `src/plan.js`, `src/ware.js` | `packages/film-props/src/food/` | A bitten or sliced piece has a proper inside. |
| About 30 dishes that pass a close look | entries of `src/dishes.js`: sourdough, kaiser roll, pretzel, loaves, nigiri, cheese, pies, ribs, fruit; `src/world/{bakery,larder,kit}.js` | `packages/film-props/src/food/dishes.ts` | Better than our egg sandwich and raw steak. The buffet has scans of croissant, bread basket, cheese and sushi; those stay. |

**After a side-by-side picture** it replaces the shapes of `createEggSandwich` and `createEatenSandwich` (`film-props/src/food.ts`) and the made-up steak of `createRawSteak` (`film-props/src/outdoor-kit.ts`). Keep the bite states and the option to use a scanned steak. The buffet pieces in `film-worlds/src/grand-buffet`, which use scans, stay.

## What we leave out

- Whole roast pig, goose, whole fish, diner plates, drinks: they look like plastic.
- Steam (`src/steam.js`): we have `steamOver` in the buffet and the `steam-jet` particles.
- Tables, historical menus and the rest of `src/world/`: scene dressing for the demo.
- The WebGL path in the demo.

## Weight

- Clone 49 MB without history, mostly media. Source 4,800 lines and **no picture files**.
- Measured: 499 kB minified (175 kB gzip) with every dish; a 30-dish version should be well below half (estimate).
- Measured on this CPU: sourdough 34,600 triangles in 300 to 470 ms; nigiri 60,000; burger 28,000; pretzel 10,000. One draw call per dish.
- GPU cost not measured. No dependency except three.js.

## Fit

- **Licence:** MIT, "Copyright (c) 2026 Max Liebscher and FoodsJS contributors".
- **WebGPU:** native, TSL. **One frame alone:** yes. `cook` takes minutes and `age` takes days; both answer for any moment. **Seeds:** yes; the same dish hashed the same twice; no `Math.random`.
- **Windows:** yes. **Alive:** a few days old, very active, API will move.

## Evidence

Read `src/`, `docs/api.md`. Ran `cpu.mjs` and `det.mjs`. Opened seven views of the hosted demo with the WebGPU option: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-fo.jpg`.

Judged by eye: a cut sourdough loaf, pretzel and overbaked roll hold up in close-up. Nigiri is good. Mould on the royal feast is convincing at table distance. The pig and the diner are not.

## Following upstream

- Repository https://github.com/maxliebscher/FoodsJS, branch `main`, commit `2deacca0172c927bef855d106f38a1cf7d832b15`, 2026-12-24T19:38:23+01:00, package version 0.3.0, 3 commits after the tag v0.3.0.
- Material and builder would be **adapted**, dishes **copied** and reduced on purpose.
- Read updates: `git diff 2deacca0172c927bef855d106f38a1cf7d832b15..HEAD -- src/grain.js src/skins.js src/pantry.js src/kitchen.js src/mesher.js src/parts.js src/plan.js src/index.js src/dishes.js src/math.js src/ware.js src/world`
- Check: sourdough, seed 7, must hash the same twice; render `cook` at 0, 30 and 120 minutes in any order and compare with upstream's Prepare slider.
