# apekshik/anywater

**Verdict: take parts.** One method and three real recordings. Its pictures of water are behind swash.

## What it is

The same ocean and beach made for three programs: Blender, Unreal and three.js, with a film of an orca. It shows how one set of baked water data can drive all three.

## What we take

| Upstream | Goes to | Why |
| --- | --- | --- |
| `shoreline/bake.py`, `shoreline/retention.js` and the channel table in `shoreline/README.md` | method for `packages/film-stage/src/shore/` | Proof that a beach can be baked: 192 × 320 cells of 5 cm, solved at 128 steps a second, stored as an 8-second loop of 128 frames, then drawn at any moment without history. This is the way to make swash's water usable in films |
| the 91-point virtual hull for the camera, described in `README.md` | `packages/film-physics/src/float.ts` | A camera on a boat moves as a boat does: small waves average out, long waves lift and tilt it. Ours bobs with a sine |
| `breakwater.flac`, `surge.flac`, `bubbles.flac` | sound shelf, through `real-sound` | Real recordings, CC0: Freesound 384360 by Ali_6868, 705058 and 705057 by Félix Blume. Fetch the originals from Freesound; these copies were made from MP3 previews |

## What we leave out

- The ocean surface (`web/crests.js`, `web/vendor/sea.js`): WebGL and three r180, and it has no shore or drifting foam. Part of it derives from Ultra Water (MIT).
- `interactions/physics.mjs`: the same idea as WateryJS `hull.js`, which is more complete and tested.
- `dive/`: the orca film. The mesh is CC0, 3.3 MB, if a film ever needs an orca; it is in the release, not the repository.
- Blender and Unreal scenes: see `../install-later/anywater-scenes.md`.
- Brand logos in the media: not free to use.

## Weight

- Clone 136 MB. The method adds nothing by itself; a baked beach loop needs video memory for its frames, and the size depends on our grid.
- `bake.py` needs Python with numba. We would bake with our own GPU solver instead, so no Python is added.

## Fit

- **Licence:** code MIT; see `NOTICES.md`. Recordings and orca CC0.
- **WebGPU:** no, WebGL.
- **Picture depends only on time:** the baked beach yes, by design.
- **Seeds:** not needed for the bake. **Windows:** yes, by reading; scripts for PowerShell are included.
- **Alive:** 20 commits, 238 stars, release v0.2.0 a few days old.

## Evidence

- Read commit `071bc067`: README, `NOTICES.md`, the files above.
- Watched the author's films: `sheets\anywater-film.jpg`, `anywater-v2.jpg`, `mixed.jpg` in `E:\mc-webgpu\scratch\refs\refs-water-sky`. The dark open sea and the orca under water convince. The three.js version is flatter.
- Ran its two three.js pages on the RTX 3060: `any-index.png`, `any-dive.png`. The dark sea against the light is convincing. From below, the surface looks like flat blue cut-outs.
- The beach was not run: it needs its Python build.

## Following upstream

- Repository: https://github.com/apekshik/anywater, branch `main`
- Judged: `071bc0677d5ba1b7ea256d70b07f2433492bf678`, 2026-12-21. Release v0.2.0; `package.json` says 0.1.0.

| Upstream path | Our path | Kind |
| --- | --- | --- |
| `shoreline/bake.py`, `shoreline/retention.js`, `shoreline/README.md` | `packages/film-stage/src/shore/` | only the idea, proposed |
| `README.md`, virtual hull section | `packages/film-physics/src/float.ts` | only the idea, proposed |
| three recordings | sound shelf | copied from Freesound, proposed |

**Update:** `git diff 071bc0677d5ba1b7ea256d70b07f2433492bf678..HEAD -- shoreline README.md NOTICES.md`. The shore check in `Zicore__swash.md` covers our version.
