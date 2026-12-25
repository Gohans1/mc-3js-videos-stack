# Physika

**Recommendation: optional.** Install it the first time a film needs a whole building, shelf wall or hillside to collapse. For one wall, one vase or one car, use `packages/film-physics`.

## What it does and who uses it

Physika calculates big physical events: buildings breaking, avalanches, thousands of falling objects, smoke, fire, water and cloth. An AI uses it, either from a short Python script or inside Blender. It writes files that a film can play back.

## Why it helps

Our physics runs a few hundred pieces well. The authors show a building of 20,175 pieces. The result can come into a film in two forms: `.glb` for rigid pieces, or a vertex animation texture (two EXR pictures and a `.glb`) for thousands of pieces or cloth. Smoke and dust come out as VDB files, which `film-stage/vdb` reads. `real-actor/src/crowd.ts` plays vertex animation textures of our own kind, but nothing here reads theirs yet, and neither path was tested with our loader.

## Size, cost, licence

- 7.5 MB package plus NumPy. Python 3.10 or newer. Blender 4.5 or newer only for the Blender route.
- Rigid bodies and breaking use the processor. Gas, water and cloth need Vulkan on the graphics card.
- Free. `engine/` and `python/` are MIT or Apache-2.0. The Blender add-on is GPL-3.0-or-later: using it for films is fine, copying its code into this repository is not.

## Install on Windows (not run)

Keep it in its own folder so that nothing else changes:

```sh
python -m venv D:\tools\physika
D:\tools\physika\Scripts\python -m pip install physika==0.3.0
```

For the Blender route, download the Windows extension ZIP from the GitHub release, then use Blender: Preferences, Add-ons, menu, Install from Disk.

## Check (not run)

```sh
D:\tools\physika\Scripts\physika doctor --json
```

Then bake the 24-piece wall from `docs/standalone.md` and export it with `physika export wall.vsim --gltf wall.glb --json`.

## Remove

Delete `D:\tools\physika` and `%LOCALAPPDATA%\physika`. In Blender, remove the extension in Preferences. These steps were not run.

## What it changes, and risks

- It keeps a shader cache in `%LOCALAPPDATA%\physika\vulkan`. The virtual environment above changes no system setting or `Path`.
- No account, key or paid service is needed. No telemetry was found in its documents; the binary was not inspected.
- It was created on 2026-12-16. Expect bugs and file format changes, so keep the exported files with the film.

## Following upstream

`https://github.com/voyager-so/physika`, branch `main`, judged at `fd5196690951ca2f7f37dbda4e9d7b92daf68116` (2026-12-19), which is release v0.3.0. Read `git diff fd519669..HEAD -- README.md docs/standalone.md docs/game-engines.md`, then bake the wall again.
