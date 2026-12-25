# Baku headless Blender 5.3 bridge (optional, AI-first)

Baku (`ba` CLI) is an optional headless Blender 5.3 bridge (`anomalyco/baku`, GPL-3.0-or-later) used for pre-production asset sculpting, architectural set assembly, Cycles GPU UV2 indirect lightmap baking, and texture delighting. The upstream Baku skill (+ `LICENSE`) ships in `.claude/skills/baku/` and syncs to `~/.claude/skills/baku` and `~/.gemini/config/skills/baku` via `bun run setup:baku`; `bun run baku` is the clean-room monorepo wrapper.

## Three-Engine Decision Tree

Reach for the right engine automatically without waiting for a manual prompt:

| Need | Engine | Why and entry point |
| --- | --- | --- |
| Detailed props the shelves lack: machinery, tools, furniture, vehicles, weapons, sculpts (`mesh.sculpt_strokes`), custom architectural sets | Baku (`ba`) | `bun run baku recipe hero-prop --write` -> `bun run real-asset compress` -> `loadRealModel("props/<slug>.glb", ...)` |
| Multi-bounce Cycles GPU UV2 indirect lightmaps for interiors/sets | Baku (`ba`) | `bun run baku recipe lightmap-bake --write` -> `loadBakedLightmap("lightmaps/<slug>-indirect.exr")` + `attachBakedLightmap` |
| Photo-to-PBR texture delighting, tileable extraction, or camera projection | Baku (`ba`) | `bun run baku recipe delight-pbr --write` (`ba texture delight\|extract\|project`) -> rename flat PNGs (`<slug>_{Color,NormalGL,Roughness,AmbientOcclusion,Displacement}.png`) -> `bun run real-asset pack-surface` -> `loadRealSurface("surfaces/<slug>/")` |
| GLB topology/gap pre-check (`scene.lint`) + export budget check | Baku (`ba`) | `bun run baku recipe lint-glb --write`, paired with `bun run real-asset check` |
| Fluid, cloth, or rigid-body pre-bakes beyond Rapier (`film-physics`) | Baku (`ba`) | `ba fluid` / `bake.physics` offline, then import baked assets into `assets/public/` |
| Human cast generation (`MPFB2`, Rocketbox) | Stock Blender 4.2+ | `bun run real-cast` requires Blender Python; Baku ships no Python runtime |
| Scene staging, camera rails, dynamic lights/post, audio, final render | Three.js + `live-studio` | `templates/real-film`, `film-stage/lookdev`, `earshot`/`real-sound`, `bun run render` |

## Host Setup & `bun run baku` CLI

Run from the repo root or any `films/<name>/` directory:

```bash
bun run setup:baku                     # fresh-machine 1-command install (alias: bun run baku setup)
bun run baku doctor --json             # verify ba binary, 17-key config, runtime path, skills & GPU lock
bun run baku status                    # ba version, session.list, bare `ba gpu status`, gohans-gpu-render.lock
bun run baku init-config               # write safe 17-key RTX 2060 6GB %APPDATA%\baku\config.json
bun run baku recipe lightmap-bake --film <name> --slug <id> --write
bun run baku shutdown --all            # stop Baku daemon(s) cleanly before bun run render
```

- **Recipes (`bun run baku recipe <name>`)**: `hero-prop`, `lightmap-bake`, `delight-pbr`, `lint-glb`. Each writes an ES module Psychoscript (`.js`) and a JSON handoff manifest under `lab/baku/<recipe>/` (or `--out <dir>`) using absolute POSIX paths.
- **Provenance**: Record bespoke Baku GLBs in `assets/public/<dir>/SOURCES.json` (the `hero-prop` manifest emits a `"source": "baku-procedural"` snippet).

## Verified Windows RTX 2060 6 GB Operational Rules

Every rule below prevents a verified failure mode on Windows 6 GB GPUs:

1. **Always pass explicit absolute paths to `ba.image.save` and `ba.asset.export`**: Relative paths resolve against the daemon's CWD, not `--root`.
2. **Always set `C.scene.cycles.device = "GPU"`**: Fresh Windows Blender scenes default to `"CPU"` (~20x slower). Pair with `C.scene.render.engine = "CYCLES"` and `C.scene.cycles.denoiser = "OPENIMAGEDENOISE"`.
3. **Switch modes around `uv.lightmap_pack` and `object.bake`**: Enter `EDIT` mode (`await bpy.ops.object.mode_set({ mode: "EDIT" })`) before `await bpy.ops.uv.lightmap_pack({ PREF_CONTEXT: "ALL_FACES", PREF_PACK_IN_ONE: true, PREF_NEW_UVLAYER: false, PREF_MARGIN_DIV: 0.15 })`, then return to `OBJECT` mode (`await bpy.ops.object.mode_set({ mode: "OBJECT" })`) before `await bpy.ops.object.bake({ type: "DIFFUSE", pass_filter: ["INDIRECT"], margin: 8 })`.
4. **Never combine `max_texture_edge` with `gltf_compression: "meshopt"` on `ba.asset.export`**: `asset.export` aborts when both are set. Export uncompressed GLB with `max_texture_edge` first, then run `bun run real-asset compress <glb>` afterwards (`film-stage/assets.ts` wires `MeshoptDecoder`, not Draco).
5. **Never pass `strict_warnings` to `ba.asset.export`**: `asset.export` rejects unknown properties (`additionalProperties: false`); inspect `result.warnings[]` on the export result instead.
6. **Never run `ba` GPU bakes concurrently with `bun run render`**: On 6 GB VRAM, enforce the 17-key config (`gpu_slots: 1`, `max_gpu_sessions: 1`, `gpu_min_free_mib: 1024`, `BAKU_RUNTIME_DIR=C:\baku` so Winsock `AF_UNIX` paths stay `<= 80` chars under the 107-byte limit), respect `gohans-gpu-render.lock`, and run `bun run baku shutdown` before `bun run render`.
7. **Never pass scalar Cycles UV2 EXRs to `applyDirectionalLightMap`**: Cycles indirect EXRs (`use_pass_direct: false`, `use_pass_indirect: true`, `use_pass_color: false`) are scalar irradiance maps, whereas `applyDirectionalLightMap` expects stacked dual-half directional+slope maps. Use `loadBakedLightmap` + `attachBakedLightmap` instead.

## Three.js Handoff & Pre-Render QA

```ts
import { loadBakedLightmap, attachBakedLightmap } from "./lookdev"; // re-exports film-stage/bounce

// assets/public/ is mounted at web root `/`: loadBakedLightmap("lightmaps/...") reads assets/public/lightmaps/...
const lm = await loadBakedLightmap("lightmaps/room-indirect.exr", { renderer });
const attached = attachBakedLightmap(setRoot, lm, { iblDiffuseScale: 0.3 });
```

- `loadBakedLightmap` auto-detects `.exr`/`.hdr`/`.ktx2`/`.png`, normalizes `EXRLoader` (`flipY = true` vs PNG/HDR/KTX2 `flipY = false`) to target `flipY = false`, binds `channel = 1`, and disables unsupported mipmaps on `FloatType` (and on `HalfFloatType` when `EXT_color_buffer_float` is absent).
- `attachBakedLightmap` assigns `lightMap` + `lightMapIntensity`, synthesizes `uv1` from `uv` when missing (`ensureUv1FromUv: true`), scales competing diffuse IBL via `iblDiffuseScale`, and throws if `applyDirectionalLightMap` is already hooked.
- **Pre-render QA**: Run `bun run real-asset check <glb>` (verifies `auditGeometryHealth` `degenerateTris`/`nonManifoldEdges`, `auditSceneDrawBudget` `drawnTriangles`, `auditUvChannels` `uv1` bounds/overlap, and `parseKtx2FormatInfo` `vramMB`), `bun run render stills --check clearance` (`nearGap`/`clipping` -> `renders/clearance.json`), and `bun run render stills --at <s> --lab ref=<path>` (writes `renders/<still>.ref-diff.json` with `evApprox`, `castRgb8`, `detail8`, `bboxOffset`).
