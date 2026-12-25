# voyager-so/physika

1. **Verdict:** `take parts` (ideas for breaking things) and `install later` (`install-later/physika.md`) for whole collapses.

2. **What it is.** A simulation program for Blender and Python. It breaks buildings, drops thousands of objects, and makes dust, smoke, fire, water and cloth. The CPU does the solids; the graphics card does the gas, water and cloth through Vulkan.

3. **What we take.** Ideas only, rewritten in TypeScript for a new `packages/film-physics/src/fracture.ts` on top of Rapier.

   | Idea | Upstream | Why |
   | --- | --- | --- |
   | **An unbroken object is one body.** All bonded pieces are welded into one rigid compound. Loads are solved on the network of bonds. When bonds fail, the body is removed and each group that still holds together becomes a new body that carries on the motion | `docs/standalone.md` (`scene.joint`); `engine/solvers/fracture/glue.cpp`, `glue.h` (`assemble`, `partition`, `build`, `load`, `release`, `rebuild`), `equilibrium.h`; called from `engine/solvers/rigid/solver.cpp`, pieces made in `bodies.cpp`. The contact forces come from changes to Jolt written in `engine/CMakeLists.txt` | A wall stands stiff until it is hit, then breaks into solid pieces. In Rapier: many colliders on one `RigidBody`. Our joints that break (`breakAt` in `bake.ts`) are a different thing and stay for hinges and ropes |
   | A bond's strength grows with the area the two pieces share | The rule: `python/physika/scene.py` (strength × stress of the material × area). The shared area: `engine/solvers/fracture/cut.cpp` | Thin places break first |
   | Break faces get rough, seeded noise taken from the object's rest position, so both halves still match | `engine/solvers/fracture/surface.cpp`, `cut.cpp`, `sites.h`, `impact.h`; cuts during the run in `engine/solvers/rigid/impact.cpp` | Flat cut faces are what makes computer-made rubble look fake |
   | Every broken bond is an event with place, time, speed and impulse. Its area is looked up from the bond. It makes chips and dust only once the two sides really come apart. Chips, dust and sound start from it | `engine/solvers/dust/event.h`; chips: `engine/solvers/debris/chips.cpp`; amount of dust: `engine/solvers/dust/powder.h`. `engine/solvers/dust/solids.cpp` holds the moving shapes that chips bump into, not dust | Dust and sound appear exactly where and when something breaks |

4. **What we leave out.** The C++ engine itself (Jolt 5.7 and Manifold 3.5.5): it would be a second physics engine next to Rapier and needs a native build. Gas, water and cloth solvers: they need Vulkan and the native build, and belong to the later install. The Blender add-on: it is GPL-3.0-or-later, so its code must not be copied into this repository. **That includes the numbers for each material:** `FRACTURE` (density and breaking stress) and `SURFACE` (roughness) are in `blender/physika/schema.py`, although the MIT code in `python/` uses them. Our numbers come from an independent source, such as a building code or a materials handbook, and `fracture.ts` names it beside each number. **Allowed, with the notice:** the numbers for chips in `engine/core/effects.h` (`debris_profiles`) and for dust in `powder.h`; both files say MIT or Apache-2.0. How dust **moves** is left out with the gas solver (`engine/solvers/smoke/module.cpp`).

5. **Weight.** Clone 18 MB. The ideas add nothing to a film except the baked tracks. The Windows package is 7.5 MB plus NumPy.

6. **Fit.** The licence is split: `engine/` and `python/` are MIT or Apache-2.0, `blender/` is GPL-3.0-or-later. Results are baked and seeded (Philox random numbers), so a frame depends only on time. Windows x64 is supported. The project was created on 2026-12-16 and has 652 stars, so expect changes.

7. **Evidence.** Read at the commit below: the files named above, `docs/standalone.md`, `docs/game-engines.md`, `docs/cloth.md`. Looked at six gallery clips. The avalanche, the brick wall and the supermarket shelf collapse look like filmed events; the dust is the weakest part. **The program was not run**: it is a downloaded binary. Speed claims (1.9 to 2.4 times faster than Blender's own gas solver, 20,175-piece building, 994,000 dominoes) are the authors'. Our own Rapier script `bonds.mjs` tested a different mechanism, 687 joints between separate bodies, so it says nothing about this method, which is untested in Rapier: see `docs/port/refs/refs-engines.md`, category 4. For round 2 also read: `docs/standalone.md` on joints, the splitting in `glue.cpp`, all of `chips.cpp`, `solids.cpp` and the headers beside them.

## Following upstream

- `https://github.com/voyager-so/physika`, branch `main`, commit `fd5196690951ca2f7f37dbda4e9d7b92daf68116`, 2026-12-19. This commit is release v0.3.0 (PyPI 2026-12-20).
- Idea only, nothing copied: the rows above, to `packages/film-physics/src/fracture.ts`, with sound cues in `audio.ts`. `reference-repos/upstream.json` lists every file with the headers it pulls in from `engine/`. `scene.py` also imports `cut.py` and `schema.py`; both are GPL and are not taken.
- To update: read `git diff fd519669..HEAD -- docs/standalone.md engine/CMakeLists.txt python/physika/scene.py engine/solvers/fracture engine/solvers/dust engine/solvers/debris engine/solvers/rigid engine/core engine/world/program.h`. The check is our own: an unbroken wall is one body and stands still, a split keeps the momentum, and two bakes give the same hash.
