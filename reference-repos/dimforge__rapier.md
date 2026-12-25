# dimforge/rapier

1. **Verdict:** `use in repo`. It is already our physics engine, at the newest JavaScript release. We use about half of it: the soft-body half is untouched.

2. **What it is.** A physics engine written in Rust, with a WebAssembly build for JavaScript. It moves rigid bodies and, since 0.36.0 (JavaScript 0.21.0), cloth, ropes and soft solids that push rigid bodies and are pushed back.

3. **What we take.** No new package and no copied code, only parts of the installed `@dimforge/rapier3d-compat` 0.21.0 that `packages/film-physics` never calls.

   | Part of the API | Upstream source | Goes to | Gives |
   | --- | --- | --- | --- |
   | `World.createSoftBody`, `SoftBodyDesc.cloth`, `clothTube`, `clothAnisotropic`, `trimesh`, `rope`, `volumetric` | `bindings/typescript/src.ts/dynamics/soft_body.ts` | `packages/film-physics/src/bake.ts` | Cloth, ropes and soft props that rest on real shapes |
   | `setParticleKinematicTarget`, `attachParticle`, `addParticleForce` | same file | same | Clothes held by a moving body, cloth carried by a prop, wind |
   | `SoftBodyMaterial.tearStrain`, `EventQueue.drainSoftBodyTearEvents`, `cutSoftBody` | same file, `bindings/typescript/src.ts/pipeline/` | same | Cloth that rips. **Not in version one:** a tear changes the points, see category 2 of the survey |
   | `SoftBodyDesc.setDominanceGroup` | same file | same | For cloth against rigid things only. Between two cloths it probably does nothing: `soft_contact_assembly_vertex_contacts.rs` and `soft_contact_assembly_edge_contacts.rs` never ask for it (read, not run). For layers, bake the inner one first and play it back as a moving shape |
   | `SoftMeshBinding`, mode `Skinned` | same file | same | Perhaps: a fine garment that follows a coarse simulated net. Untested |
   | Many colliders on one `RigidBody`; `World.contactPair` with `contactImpulse` and `contactTangentImpulseX`, `Y` | `bindings/typescript/src.ts/pipeline/world.ts`, `geometry/narrow_phase.ts` | same, and `fracture.ts` | An unbroken object as one body, and the push on each of its pieces, which decides which bonds fail. Untested |
   | `ActiveEvents.CONTACT_FORCE_EVENTS`, `drainContactForceEvents` | `bindings/typescript/src.ts/pipeline/event_queue.ts` | same | How loud a hit is |

   The demos `bindings/typescript/testbed3d/src/demos/softBodies.ts` and `softTearing.ts` show working settings.

4. **What we leave out.** The Rust crates and the native build: the WebAssembly build is fast enough offline and needs no toolchain. The SIMD package: not faster in our tests and it gives different numbers. Voxel colliders, the character controller and the PID controller: no film need found. The FEM solver option: not tested.

5. **Weight.** Nothing new on disk or in a film. The package is 15 MB unpacked and is used only while baking. A baked cloth needs vertex tracks: 1,600 points at 30 frames a second in 16-bit numbers is 288 KB for each second.

   CPU time to bake one second of film, 120 steps a second, on this computer (i5-14600KF) while other agents worked:

   | Scene | 1,600 to 1,800 points | 3,136 points | 6,400 points |
   | --- | --- | --- | --- |
   | Cloth falling on a round table | 1.8 to 2.4 s | not run | 11.5 s |
   | Same, cloth also collides with itself | 3.7 s | 16.6 s | not run |
   | Flag in wind | 0.4 s | 0.9 s | 2.5 s |
   | Sheet ripped by a flying box | 0.6 s | 29.9 s | 63 s |
   | Skirt over walking legs | 2.6 s | not run | not run |
   | Skirt over running legs, 240 steps a second | 9.0 s | not run | not run |
   | Skirt over walking legs, collides with itself | 24.6 s | not run | not run |

6. **Fit.** Apache-2.0: keep the licence notice, monetised videos are fine. It steps forward in time, so everything must be baked, as `film-physics` already does. Baked results are exact: three scenes gave the same hash on every run, the cloth fall and the bonded wall gave the same hash in Bun and Node, and the normal and deterministic packages agreed. Very active: 6,494 stars, last push 2026-11-01.

7. **Evidence.** Read at the commit below. Run from `E:\mc-webgpu\scratch\refs\refs-engines\rapier`: `soft.mjs` (cloth, flag, tear), `skirt.mjs` (skirt over legs), `wall.mjs` (breaking wall) and `bonds.mjs` (a wall of separate bodies held by joints, which is not how category 4 will do it). In the skirt test, no sampled point went more than 2 mm into the walking legs. The test looked at points only, 30 times a second, below the top 12 cm, against capsule legs; triangles were not checked. The flag was pushed by a force equal on every point, which is not real wind. A reviewer later ran the cloth fall, the skirt and a smaller wall twice each and got equal hashes. At running speed 0.008% did, by up to 12 mm; 240 steps a second reduced that to 0.7 mm. Not tested: a real Rocketbox actor, or an existing garment turned into cloth.

## Following upstream

- `https://github.com/dimforge/rapier`, branch `master`, commit `475caa3ff4646fd9a796b67d14116256f4962bc7`, 2026-10-10. This is what was read: 2 commits after v0.36.1.
- What we use is npm `@dimforge/rapier3d-compat` 0.21.0, built from commit `b716d375efc0201003f0cd9ef7168eee0b62c177`, 2026-09-25, which is release v0.36.0.
- Taken as an npm package, nothing copied. Our paths: `packages/film-physics/src/bake.ts` and `play.ts`. The behaviour sits in `src/dynamics/soft_body/` upstream.
- Nothing changed on purpose.
- To update: read `git diff b716d375..HEAD -- CHANGELOG.md bindings/typescript/CHANGELOG.md bindings/typescript/src.ts/dynamics bindings/typescript/src.ts/pipeline src/dynamics/soft_body`, raise the catalog version, then run `bun test` in `packages/film-physics`. A new version may move every baked track, so films keep the tracks they were made with.
