# maxliebscher/GeoloJS

1. **Verdict:** `take parts`. The best generated rock in this survey; good enough for a hero cliff.
2. **What it is:** a seeded generator of geological formations. It builds one closed rock surface from layers, joints and weathering, and adds fallen blocks, cobbles and gravel that fit it.

## What we take

| Part | Upstream paths | Goes to | Why |
| --- | --- | --- | --- |
| Outcrops and cliffs in sandstone, Elbe sandstone, limestone, granite | `src/index.js` `compile`, `src/geology.js`, `src/banks.js`, `src/gohrisch.js`, `src/landscaping-field.js` | new `packages/film-props/src/rocks/` | Layers, overhangs and joints that a displaced sphere cannot give. The shelf has three scanned cliffs of fixed shape (`namaqualand_cliff_01`, `_02`, `coastal_cliff_01`). |
| Basalt columns, hoodoos, tsingy, concretions | `src/formations/` | same | Recognisable places. Nothing of ours, in code or among the scans, has these shapes. |
| Loose blocks that match the scar they fell from | `src/detach.js`, `src/fragment.js` | same | A rockfall whose pieces fit; feeds `film-physics`. |
| Cobbles, gravel map, burying stones in the ground | `src/gravel.js`, `src/contact.js` `settle`, `src/buried.js` | same | Rocks sit in the soil, not on it. |
| Rock material | `src/webgpu.js` (TSL), `src/weather.js`, `src/laminae.js`, `src/sandstone-pores.js` | `packages/film-stage/src/rock-material.ts` | Triplanar detail with random tiling, layer colours, pores, moss on top faces. |

`compile` needs 31 files. With the material (`webgpu.js`, `weather.js`) it is 33 files, 7,100 lines; `upstream.json` lists them all.

**After a side-by-side picture** it replaces the stone shape made by the private `createProceduralStone` in `film-props/src/outdoor-kit.ts`, a dented ball, and the fallback `makeProceduralBoulder` in two sets. (`film-stage/src/procedural-pbr.ts` has a material with the same name; that one stays, for walls and slabs.) It does not replace scanned rocks from Poly Haven or Megascans: a scan is still the first choice for one boulder in close-up. This is for shapes no scan has: a cliff of a chosen size, a broken layer, a formation that must fall apart.

## What we leave out

- `src/client.js`, `worker.js`, `refinement-worker.js` (background workers): a film can build its rocks during load. `landscaping-compiler.js`, `-planner`, `-terrain`, `-transfer` and `-materials` serve only those and the WebGL version.
- `src/three.js`: vertex colour version for WebGL.
- **The nine sandstone, limestone and granite WebP maps:** made with an image model. Use CC0 scans from the asset script. The demo's two scans, Rock Face and Rock Pitted Mossy, are Poly Haven CC0 and can be fetched from there.
- The demo's scenery, UI and 25 MB launch film.

## Weight

- Clone 36 MB without history; source 8,900 lines.
- Measured: 162 kB minified (69 kB gzip) for the generator, 26 kB (10 kB) for the material.
- Build time on this CPU, measured: basalt columns 165 to 363 ms for 28,000 triangles; hoodoo about 120 ms for 25,000. The live demo's own counter showed 0.7 to 2.4 s for whole scenes of 13,000 to 32,000 triangles in one draw call.
- Two CC0 scan sets at 1K add about 2 MB each.
- GPU time not measured. No dependency except three.js.

## Fit

- **Licence:** MIT, © 2026 Max Liebscher. `THIRD_PARTY.md` keeps the sources apart.
- **WebGPU:** yes, TSL material.
- **One frame alone:** yes, nothing moves. A rockfall is a bake of `film-physics`. **Seeds:** yes; two builds gave the same hash. No `Math.random` in `src`.
- **Windows:** yes. **Alive:** very active, 0.x. It continues `threejs-procedural-rocks-cliffs`, so that older repository is not needed.

## Evidence

Read `src/`, `THIRD_PARTY.md`. Ran `cpu.mjs`. Opened four views of the hosted demo in WebGPU on the RTX 3060: `E:\mc-webgpu\scratch\refs\refs-nature-vfx\sheets\live-g.jpg`.

Judged by eye: the sandstone wall with moss by a creek is near photoreal at medium distance, though its blue-grey stains are strong. Basalt is good; the column tops are a little too clean. Tsingy is too smooth for a close shot.

## Following upstream

- Repository https://github.com/maxliebscher/GeoloJS, branch `main`, commit `89d491bcf6de8132fab78803b053ee27c8c75a93`, 2026-12-24T20:24:44+01:00, package version 0.5.0, no release.
- Geometry would be **copied** with type annotations, the material **adapted** (scan inputs, our fog and wetness).
- Read updates: `git diff 89d491bcf6de8132fab78803b053ee27c8c75a93..HEAD -- src THIRD_PARTY.md`
- Check: `compile` with the same seed twice must give equal hashes; compare a render of `sandstone, wall, near, seed 42` with upstream's Outcrop view.
