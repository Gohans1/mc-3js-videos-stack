# bingbing202609-cell/sdf-worlds (copy of jasonkneen/sdf-worlds)

1. **Verdict:** `skip`.
2. **What it is:** mountains, a city and a planet drawn by one WGSL shader that marches rays through formulas. A second demo splits the work between two machines.

## Is this the repository the owner meant?

Very probably. `jasonkneen/sdf-worlds` returns 404: deleted, renamed or private. What was established about this copy:

- The licence file reads "Copyright (c) 2026 Jason Kneen".
- All four commits were made by the GitHub login `jasonkneen` on 2026-12-22 between 04:48 and 12:49 UTC. No commit was added by the copy's owner.
- The copy was created the same day at 18:23 UTC, is not marked as a fork, and sits in an account with about 120 repositories, nearly all forks.

So it is an unchanged copy of the original as it stood on 2026-12-22. Whether the original changed later is unknown. The licence is MIT, so the copy is lawful.

3. **What we take:** nothing. One formula is worth remembering, fbm noise with exact slopes in WGSL (`scene.wgsl`, from Inigo Quilez), but `shader-art-coding` already has it as `erodedFbm`.
4. **What we leave out, and why:**
   - Mountains: live, the grass is a blur and rock is noisy; clearly a game look.
   - City: blocks with window grids. `film-worlds/office-tower` is far ahead.
   - Planet (`twin/planet/`): the orbit picture is decent, but clouds and air belong to the water and sky survey.
   - Splitting frames between two machines needs Linux and Python.
5. **Weight:** 12 MB, mostly a video; about 1,000 lines of WGSL for the browser and 1,060 for the planet. The demo's own counter showed 57 fps at 960 × 540 on the RTX 3060, so a full film frame costs several times more.
6. **Fit:** MIT; WebGPU; time and camera are inputs; no random calls; the browser demo runs on Windows. Not alive: the original is gone.
7. **Evidence:** read every file; ran the browser demo in WebGPU: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\shots\sdf.png`. The two-machine demo was not run.

## Following upstream

Judged at commit `c63a65e21bdb4e73835482347a047da0e909c6ab`, 2026-12-22T12:49:23Z, no release. Nothing to follow unless the original returns.
