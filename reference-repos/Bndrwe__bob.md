# Bndrwe/bob

**Verdict: skip for the repository, optional install later.** A clever small modeller for hard parts. Baku covers its jobs here, so a second modelling path would mostly cost attention.

## What it is

One small program that turns a short text script into a 3D model and a rendered picture. It checks that parts are solid and not floating. It does more than hard parts: photo textures and `unwrap()`, fur and grass, snow, rain and fog, skeletons with walk cycles, blend shapes, and export to GLB, FBX, STEP and USDZ.

## bob, Baku or Blender?

Judged from documentation and source. None of the three was run or timed here.

| Job | Best | Why |
| --- | --- | --- |
| Gears, threads, brackets, bevelled boxes, exact cuts | bob | Made for exact solids, and it reports holes, loose pieces and near gaps |
| Quick simple prop, also with photo textures on it | bob | A 1.2 MB program with nothing to start up |
| Organic or worn props, sculpting | Baku | bob has no sculpting |
| Light baked into maps, removing light from a scan | Baku | I found no light baking in bob's guides. Its built-in patterns such as wood and marble reach a GLB only as a flat colour; its Blender add-on can bake them into pictures |
| Fur, rain or snow in a film | neither | bob draws them only in its own picture. Our films need them in Three.js, where `fur.ts` and `film-stage` make them |
| Cloth, soft bodies, breaking things, smoke, water | Baku | bob has none of these |
| Checking and repairing a downloaded model | Baku | `ba lint`, and it edits any `.blend` |
| Final still to compare lighting with | Baku | It is Blender's own Cycles |
| People from MPFB and Rocketbox | plain Blender | `scripts/real-cast` drives Blender in Python with its add-ons |

**One is enough: Baku.** Plain Blender stays only for building people.

## What we take

Nothing. One idea to remember: every build reports solidity, loose parts and near gaps in words an AI can act on. `ba lint` and `bun run real-asset check` already do much of that for GLB files.

## What we leave out

The program, its `.pipe` language, its MCP server, its Blender add-on, and `skills/bob`, which is useless without the program.

## Weight

Windows files: `bob` 1.2 MB, `bob-gpu` 6.1 MB, `bob-fbx` 1.3 MB. The source is 6.8 MB.

## Fit

MIT. It makes files outside a film, so WebGPU and time do not matter. The project itself calls its Windows program experimental, although GitHub tests it for each release and the graphics card version has passed its check on RTX cards under Windows 11. Five releases, 1.1 to 1.3, came from 22 to 24 December, so the language may still move. The speed table is its own claim, and its largest gap is mostly Blender starting up.

## Evidence

Read commit `f899abce`: README, FAQ, skill and Windows installer, and looked through the other guides and source. Looked at its one comparison picture, a sphere and a cube against Cycles: close, with more noise. The program was not run, because it is a downloaded binary.

## Following upstream

- Repository: https://github.com/Bndrwe/bob, branch `main`
- Judged: `f899abce6d7add180bce23f9413791fc6e7f9896`, 2026-12-24, release v1.3
- Nothing taken. Look again if it can put its patterns into a GLB without Blender, or if its Windows program is no longer experimental: `git diff f899abce..HEAD -- README.md docs/FAQ.md`.
