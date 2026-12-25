# voyager-so/physika

1. **Verdict:** `take parts` (three ideas for breaking things) and `install later` (`install-later/physika.md`) for whole collapses.

2. **What it is.** A simulation program for Blender and Python. It breaks buildings, drops thousands of objects, and makes dust, smoke, fire, water and cloth. The CPU does the solids; the graphics card does the gas, water and cloth through Vulkan.

3. **What we take.** Ideas only, rewritten in TypeScript for a new `packages/film-physics/src/fracture.ts` on top of Rapier.

   | Idea | Upstream | Why |
   | --- | --- | --- |
   | Broken pieces stay glued by bonds. A bond's strength grows with the area the two pieces share, and only overloaded bonds fail | The rule: `python/physika/scene.py` (strength × stress of the material × area). The shared area: `engine/solvers/fracture/cut.cpp`. Which bonds fail: `glue.cpp`, `glue.h`, `equilibrium.h` in the same folder | A wall stands until it is hit, then breaks where it was hit. Today a film can set up single joints that break (`breakAt` in `bake.ts`), but not a whole object cut into bonded pieces |
   | Break faces get rough, seeded noise taken from the object's rest position, so both halves still match | `engine/solvers/fracture/surface.cpp`, `cut.cpp`, `sites.h`, `impact.h` | Flat cut faces are what makes computer-made rubble look fake |
   | Every broken bond is an event with place, area, normal and time. Chips, dust and sound start from it | `engine/solvers/dust/event.h`, `engine/solvers/debris/chips.cpp`, `engine/solvers/dust/solids.cpp` | Dust and sound appear exactly where and when something breaks |

4. **What we leave out.** The C++ engine itself (Jolt 5.7 and Manifold 3.5.5): it would be a second physics engine next to Rapier and needs a native build. Gas, water and cloth solvers: they need Vulkan and the native build, and belong to the later install. The Blender add-on: it is GPL-3.0-or-later, so its code must not be copied into this repository. **That includes the numbers for each material:** `FRACTURE` (density and breaking stress), `SURFACE` (roughness) and `DEBRIS` are in `blender/physika/schema.py`, although the MIT code in `python/` uses them. Our numbers come from an independent source, such as a building code or a materials handbook, and `fracture.ts` names it beside each number.

5. **Weight.** Clone 18 MB. The ideas add nothing to a film except the baked tracks. The Windows package is 7.5 MB plus NumPy.

6. **Fit.** The licence is split: `engine/` and `python/` are MIT or Apache-2.0, `blender/` is GPL-3.0-or-later. Results are baked and seeded (Philox random numbers), so a frame depends only on time. Windows x64 is supported. The project was created on 2026-12-16 and has 652 stars, so expect changes.

7. **Evidence.** Read at the commit below: the files named above, `docs/standalone.md`, `docs/game-engines.md`, `docs/cloth.md`. Looked at six gallery clips. The avalanche, the brick wall and the supermarket shelf collapse look like filmed events; the dust is the weakest part. **The program was not run**: it is a downloaded binary. Speed claims (1.9 to 2.4 times faster than Blender's own gas solver, 20,175-piece building, 994,000 dominoes) are the authors'. A simpler bond idea was tested with our own Rapier script. It halved the load from piece to piece; Physika balances force and turning, so its method is still untested: see `docs/port/refs/refs-engines.md`, category 3.

## Following upstream

- `https://github.com/voyager-so/physika`, branch `main`, commit `fd5196690951ca2f7f37dbda4e9d7b92daf68116`, 2026-12-19. This commit is release v0.3.0 (PyPI 2026-12-20).
- Idea only, nothing copied: the three rows above, to `packages/film-physics/src/fracture.ts`, with sound cues in `audio.ts`. `reference-repos/upstream.json` lists every file with the headers it pulls in from `engine/`. `scene.py` also imports `cut.py` and `schema.py`; both are GPL and are not taken.
- To update: read `git diff fd519669..HEAD -- python/physika/scene.py engine/solvers/fracture engine/solvers/dust engine/solvers/debris engine/solvers/rigid engine/core engine/world/program.h`. The check is our own: the bonded wall stands still when nothing hits it, breaks near the hit, and gives the same hash twice.
