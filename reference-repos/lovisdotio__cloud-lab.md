# lovisdotio/cloud-lab

**Verdict: take parts.** One idea: light a cloud once into a small 3D texture, then every camera ray is cheap. The rest is covered by cloud-atlas.

## What it is

A small library without dependencies that draws one beautiful cloud, from 11 shapes, in WebGL.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `engine/bake.glsl` and the two-pass layout in `engine/index.mjs` | `packages/film-stage/src/vdb.ts` | A light cache of 96 × 72 × 96 cells holds sun through the cloud, open sky, bounced light and ground light. The sun stands still during most shots, so the cache is made once. Good for any smoke, dust or cloud volume seen from close by |

## What we leave out

- `engine/forms.mjs` and `cells.dat`: seeded shapes built from ellipsoids. cloud-atlas's simulated volumes and sky-wide clouds cover the need.
- `engine/trace.glsl`: hand-set light palettes, not our sun and sky, so a cloud would not match the film around it.
- The renderer: it owns its own WebGL context and returns finished 8-bit colours. It cannot sit inside a WebGPU scene.

## Weight

Clone 7.4 MB, of which `cells.dat` is 3.5 MB. The idea adds one 3D texture of about 2.7 MB per volume and no dependency.

## Fit

- **Licence:** MIT.
- **WebGPU:** no, WebGL2. The bake becomes a small WGSL compute pass.
- **Picture depends only on time:** `still()` clears its history first, so by design yes. Check pending.
- **Seeds:** yes, in the shapes. **Windows:** runs in a browser.
- **Alive:** 5 commits in a few days, 1,000 stars.

## Evidence

- Read commit `ca81df11`: the whole engine.
- Run on our card: pending. Until then the picture is judged from the author's preview, which is excellent.

## Following upstream

- Repository: https://github.com/lovisdotio/cloud-lab, branch `main`
- Judged: `ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3`, 2026-12-14. No release; `package.json` says 1.0.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `engine/bake.glsl`, `engine/index.mjs` | `packages/film-stage/src/vdb.ts` | only the idea, proposed |

**Update:** `git diff ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3..HEAD -- engine/bake.glsl engine/index.mjs`. Check: the same volume with and without the cache looks the same, and the cached one is faster.
