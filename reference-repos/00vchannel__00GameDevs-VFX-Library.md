# 00vchannel/00GameDevs-VFX-Library

1. **Verdict:** `skip`.
2. **What it is:** 102 ready-made game effects for three.js (slashes, spells, portals, hits, explosions) with a small command-line tool to copy them into a project.
3. **What we take:** nothing.
4. **What we leave out, and why:**
   - All 102 effects are drawn in an anime and arcade style: flat glow shapes, hard cut edges, bright outlines. The thumbnails of the whole catalogue were viewed; none would pass in a photoreal shot.
   - The code is WebGL GLSL and ships as bundled files, so a port means rewriting from near-unreadable code.
   - For the few realistic subjects in it (arc, smoke column, steam jet, impact) `kevintngo__vfx-forge.md` and `maxliebscher__FireyJS.md` are far better.
5. **Weight:** 18 MB clone without history; 6.9 MB of effect bundles in `runtime/`. GPU cost not measured.
6. **Fit:** MIT. WebGL 2. Every effect steps forward with `update(deltaSeconds)`, so a frame cannot be opened directly. `Math.random` appears in two bundles (`legacy`, `starblade`), so those are not repeatable. Runs in any browser. Alive: 187 stars, one release a few days old.
7. **Evidence:** read `README.md`, `NOTICE.md`, `catalog.json` and `runtime/`; viewed the catalogue pictures as one sheet, `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\gamedevs.jpg`. The live demo was not run; the pictures settled it.

## Following upstream

Judged at commit `d52b8c17dced5ee41eaff437aa92368555f821f4`, 2026-12-23T20:27:24+08:00, package version 1.0.0, 8 commits after the tag `v1.0.0`. Look again only if it adds realistic effects.
