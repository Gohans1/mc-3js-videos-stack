# ycwdjb599-hub/ThreadFit

1. **Verdict:** `take parts` (the fabric table and two ideas). Its cloth engine is not needed.

2. **What it is.** A clothing simulator for Windows games, for layered Chinese dresses, plus a small browser demo that cuts hanging fabric with a blade.

3. **What we take.**

   | Part | Upstream | Goes to | How |
   | --- | --- | --- | --- |
   | Fabric table: gauze, silk, cotton, hemp, denim, wool, sheet and quilts, each with weight in g/m², stretch along and across, shear, bend, air drag, friction, sheen and weave size | `ThreadFit/threadfit_materials/materials.json` | the cloth presets in `packages/film-physics/src/`, with looks matched in `packages/film-props/src/materials.ts` | Adapted. The numbers are game values for its own solver, so tune each against video of the real fabric |
   | Inner layers push outer layers, never the reverse | `ThreadFit/docs/` (LAYERS, ORDERED, CONTACT) | the garment bake | Idea only |
   | Cut the mesh along the blade's path so the edge is clean instead of jagged | `ThreadFit/cut/Cut.cpp`, `Blade.inl` | a later cutting shot | Idea only. Try Rapier's `cutSoftBody` first |

4. **What we leave out.** The garment runtime: C++ for Windows with a Visual Studio build, and every outfit needs hand-made panels, layers and pin maps that our actors do not have. `Cut.wasm`: a second cloth engine beside Rapier. **The sample outfit and motion in `examples/ac03`**: its `SAMPLE.md` allows local study only.

5. **Weight.** Clone 344 MB, almost all of it sample data. What we take is a few kilobytes and no dependency.

6. **Fit.** Code is MIT. The browser part steps forward 1/60 s at a time and would need a bake. The project was created on 2026-12-20 and has 361 stars.

7. **Evidence.** Read at the commit below. Both hosted demos opened in our own browser session. The cut demo is convincing: one slash, two clean pieces, the lower one drops and crumples, 4.4 ms a step for 1,513 points. The dress demo hangs and layers well at rest, 2.6 ms of CPU a step; it was not driven through a run. Screenshots: `E:\mc-webgpu\scratch\refs\refs-engines\threadfit-cut2.png` and `threadfit-run.png`. The native runtime was not built. Our Rapier skirt test covers the basic case without it.

## Following upstream

- `https://github.com/ycwdjb599-hub/ThreadFit`, branch `main`, commit `ac950bb2507a61a7285b34988dc88287b870fdaa`, 2026-12-24, version 0.4.0-rc.6.
- Adapted: `ThreadFit/threadfit_materials/materials.json`. Keep our own tuned values when it changes.
- To update: read `git diff ac950bb2..HEAD -- ThreadFit/threadfit_materials ThreadFit/cut ThreadFit/docs`. The check is one hanging sample of each fabric, side by side.
