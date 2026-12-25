# lovisdotio/cloud-lab

**Verdict: take parts.** One idea: light a cloud once into a small 3D texture, then every camera ray is cheap. The rest is covered by cloud-atlas.

## What it is

A small library without dependencies that draws one beautiful cloud, from 11 shapes, in WebGL.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `engine/bake.glsl` and the two-pass layout in `engine/index.mjs` | `packages/film-stage/src/vdb.ts` | A light cache of 96 × 72 × 96 cells holds sun through the cloud, open sky, bounced light and ground light. The sun stands still during most shots, so the cache is made once; if sun or volume move, once for each frame. Good for any smoke, dust or cloud volume seen from close by |

Also read `engine/trace.glsl` for how it cuts fine edges, when writing `clouds.ts`. Its detail is the target to reach.

## What we leave out

- `engine/forms.mjs` and `cells.dat`: seeded shapes built from ellipsoids. cloud-atlas's simulated volumes and sky-wide clouds cover the need.
- `engine/trace.glsl`: hand-set light palettes, not our sun and sky, so a cloud would not match the film around it.
- The renderer: it owns its own WebGL context and returns finished 8-bit colours. It cannot sit inside a WebGPU scene.

## Weight

Clone 7.4 MB, of which `cells.dat` is 3.5 MB. The idea adds one 3D texture of about 2.7 MB per volume and no dependency.

## Fit

- **Licence:** MIT.
- **WebGPU:** no, WebGL2. The bake becomes a small WGSL compute pass.
- **Picture depends only on time:** `still()` clears its history first, so by design yes. Checked: the same picture before and after a jump in time had the same hash.
- **Seeds:** yes, in the shapes. **Windows:** runs in a browser.
- **Alive:** 5 commits in a few days, 1,000 stars.

## Evidence

- Read commit `ca81df11`: the whole engine.
- Ran the engine on the RTX 3060 at 1280 × 720, eight samples a picture: 103 to 325 ms for one finished picture, 812 ms for the first. Pictures `cl-*.png` and `sheets\cl-run.jpg` in `E:\mc-webgpu\scratch\refs\refs-water-sky`.
- By eye: the cumulus and the view over a sea of clouds are the finest cloud detail in this survey, finer than cloud-atlas. The cumulonimbus and supercell look built from blocks.

## Following upstream

- Repository: https://github.com/lovisdotio/cloud-lab, branch `main`
- Judged: `ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3`, 2026-12-14. No release; `package.json` says 1.0.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `engine/bake.glsl`, `engine/index.mjs` | `packages/film-stage/src/vdb.ts` | only the idea, proposed |

**Update:** `git diff ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3..HEAD -- engine/bake.glsl engine/index.mjs`. Check: the same volume with and without the cache looks the same, and the cached one is faster.
