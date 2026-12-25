---
name: baku-handoff
description: Zero-prompt decision tree, clean-room recipes, RTX 2060 6GB safety rules, and Three.js UV2 lightmap/QA handoff contract for the optional external Baku (ba) headless Blender 5.3 CLI.
---

# Baku Handoff (Zero-Prompt AI Asset & Lightmap Pipeline)

Use this skill automatically whenever a `templates/real-film` scene needs capabilities that stock shelves (`bun run real-asset`) and procedural props (`film-props/*`) cannot cover cleanly. Pair with the bundled upstream Psychoscript syntax reference in `.claude/skills/baku/SKILL.md` (GPL-3.0-or-later, kept separate with its `LICENSE`), and invoke `ba` through `bun run baku` (or install/repair a fresh machine with `bun run setup:baku`).

## Automatic Routing (No Human Prompt Required)

Choose the engine directly from the scene's technical need:

1. **Reach for Baku (`ba` via `bun run baku`) automatically when**:
   - You need a detailed object the shelves lack: machinery, pipework, tools, furniture, vehicles, weapons, sculpted props (modifiers, booleans, bevels, `ba.mesh.sculpt_strokes` -> `hero-prop`). Do not write such geometry by hand in Three.js; the exceptions are in the asset ladder of `bun run skills get core --ref film`.
   - An enclosed interior or architectural set benefits from true multi-bounce Cycles GPU indirect lightmaps (`lightmap-bake` -> `loadBakedLightmap` + `attachBakedLightmap`).
   - Reference photos or captured surfaces need shadow/highlight removal, tileable extraction, or multi-view texture projection (`delight-pbr` via `ba texture delight|extract|project`).
   - A custom GLB needs Blender-side crossing/gap/UV linting (`lint-glb` via `ba.scene.lint`) or offline fluid/cloth/rigid-body bakes (`ba fluid`, `bake.physics`).
2. **Stay on Stock Blender 4.2+ when**:
   - Running `bun run real-cast` (MPFB2/Rocketbox human generation requires Blender's Python API, which Baku omits).
3. **Stay in Three.js + `live-studio` when**:
   - Choreographing cameras (`cam.json`), dynamic/practical lighting (`lights.json`), PBR shaders & AgX post (`lookdev.ts`), audio (`earshot`/`real-sound`), and rendering (`bun run render`).

## End-to-End Handoff Workflows

### 1. Bespoke Hero Prop (`hero-prop`)

1. Generate the clean-room script and manifest:
   ```bash
   bun run baku recipe hero-prop --film <name> --slug <prop-slug> --write
   ```
2. Run the printed `ba script "<abs-script>" --root "<abs-out>"` command (keeping `ba.asset.export` free of `strict_warnings` and free of `meshopt` when `max_texture_edge` is set; read `exported.warnings`).
3. Post-compress for Three.js `MeshoptDecoder` + KTX2 and audit receipt-grade geometry/VRAM:
   ```bash
   bun run real-asset compress assets/public/props/<prop-slug>.glb --ktx2
   bun run real-asset check assets/public/props/<prop-slug>.glb
   ```
4. Merge the manifest's `sourcesSnippet` (`"source": "baku-procedural"`) into `assets/public/props/SOURCES.json`, then load in Three.js with `loadRealModel("props/<prop-slug>.glb", "<prop-slug>")` (`assets/public/` is mounted as web root `/`).

### 2. Multi-Bounce Cycles GPU UV2 Lightmap (`lightmap-bake`)

1. Generate the lightmap baker script and manifest:
   ```bash
   bun run baku recipe lightmap-bake --film <name> --slug <set-slug> --write
   ```
2. Verify the Psychoscript sets `C.scene.render.engine = "CYCLES"`, `C.scene.cycles.device = "GPU"`, `C.scene.cycles.denoiser = "OPENIMAGEDENOISE"`, `use_pass_direct = false`, `use_pass_indirect = true`, `use_pass_color = false`, switches to `EDIT` for `uv.lightmap_pack` (`PREF_*` args), returns to `OBJECT` for `bpy.ops.object.bake({ type: "DIFFUSE", pass_filter: ["INDIRECT"] })`, and saves 16-bit `raw: true` EXR + GLB to explicit absolute paths.
3. Run `bun run real-asset check assets/public/sets/<set-slug>.glb` to confirm `uv1LightmapAudit` (`outOfUnitSquareVerts`, `collapsedUvTris`, `highAnisotropyTris`, `estimatedOverlapPct`).
4. Attach in `src/world.ts` using `film-stage/lookdev` (never `applyDirectionalLightMap`; pass URL relative to `assets/public/`, which is mounted at `/`):
   ```ts
   import { attachBakedLightmap, loadBakedLightmap } from "./lookdev";

   // Reads on-disk assets/public/lightmaps/<set-slug>-indirect.exr
   const lm = await loadBakedLightmap("lightmaps/<set-slug>-indirect.exr", { renderer });
   attachBakedLightmap(setRoot, lm, { iblDiffuseScale: 0.3 });
   ```

### 3. Texture Delighting & Extraction (`delight-pbr`)

1. Generate CLI hints with `bun run baku recipe delight-pbr --film <name> --slug <surface-slug> --write`.
2. Run `ba texture delight|extract|project` with `--pbr` (writes flat files `albedo.png`, `normal.png`, `roughness.png`, `height.png`, `cavity.png` into `assets/public/surfaces/<surface-slug>/`).
3. Rename the flat Baku filenames to `real-asset pack-surface` stem suffixes before packing (required because `pack-surface` only matches `<stem>_{Color,NormalGL,Roughness,AmbientOcclusion,Displacement}.*` and exits 1 on bare `albedo.png`/`normal.png`/`roughness.png`):
   - `albedo.png` -> `<surface-slug>_Color.png`
   - `normal.png` -> `<surface-slug>_NormalGL.png`
   - `roughness.png` -> `<surface-slug>_Roughness.png`
   - optional `cavity.png` -> `<surface-slug>_AmbientOcclusion.png`
   - optional `height.png` -> `<surface-slug>_Displacement.png`
4. Pack into `surface.json` + `_arm.ktx2` via `bun run real-asset pack-surface assets/public/surfaces/<surface-slug> --ktx2`, then load in Three.js via `loadRealSurface("surfaces/<surface-slug>/")` (or load flat PNGs directly with `loadTexture("surfaces/<surface-slug>/albedo.png", { srgb: true })` if skipping `pack-surface`).

### 4. Mandatory Shutdown & Pre-Render Verification

1. Before any `bun run render`, always release Baku VRAM:
   ```bash
   bun run baku shutdown --all
   ```
2. Run static, clearance, and photometric reference gates:
   ```bash
   bun run check
   bun run render stills --at <s> --check clearance --lab ref=references/target.png
   ```
   Inspect `renders/clearance.json` (`nearGaps` 0.5–5 mm, `clippings` > 0.5 mm) and `renders/still_<s>s.jpg.ref-diff.json` (`evApprox`, `castRgb8`, `contrastRatio`, `detail8`, `bboxOffset`, `mae8`, `hotspots`).

## Windows RTX 2060 6 GB Checklist

- Run `bun run baku doctor` first; on a new machine (or to repair config/runtime path/global skills) run `bun run setup:baku` (or `bun run baku init-config` if only `gpu_slots > 1`, `max_gpu_sessions > 1`, or `gpu_min_free_mib < 1024`).
- Keep `BAKU_RUNTIME_DIR=C:\baku` set on Windows so daemon socket paths stay `<= 80` chars (below Winsock's 107-byte `AF_UNIX` limit).
- Never pass `--json` to `ba gpu status` (invoke bare `ba gpu status` or use `bun run baku status --json`).
- Never leave a Baku GPU session alive alongside `bun run render` (`gohans-gpu-render.lock` protects Chrome/CUDA renders, so shut Baku down first).
