# Golden pictures: prove a ported picture matches the original

`tools/golden` draws the same scene with the frozen WebGL checkout and with yours, then scores the difference. Bun, Chrome and Blood 0.0.22 are needed.

```sh
cd tools/golden && . ./env.sh && sh build.sh        # writes dist/golden.exe
./dist/golden.exe list film-stage/sky               # scene ids, pictures per scene, exports each one covers
./dist/golden.exe capture --side port film-stage/sky
./dist/golden.exe compare film-stage/sky            # exit 1 when a scene fails
```

Every command takes id prefixes; none means all. `--json` prints JSON, `--help` lists the rest. Capture waits for the shared GPU lock, holds it for one batch (`--batch`, 40 scenes) and skips scenes that have a record, so run it again to resume. After changing code, add `--again`. Run one capture at a time.

## Reading a result

- `score`: 100 minus the mean FLIP error. The scene needs 93.
- `worst region`: the same score for the worst 60 px square alone. It needs 75, so a missing object cannot hide in a good average.
- `light`: mean light of the port over the original. It must stay within 1.15 times either way, which finds a wrong exposure in a dark picture.
- `detail`: how much neighbouring pixels differ, port over original. It must stay within 1.5 times either way, which finds lost rain, dust or grain that covers few pixels.
- `shift`: mean change of red, green and blue in 8-bit steps. One large number for all three means exposure or colour space.
- The two times are the median steady frame, original and port, until the GPU was done.
- `E:/mc-webgpu/scratch/golden/work/<your checkout>/compare/<scene id>.<n>.png` shows original, port and heat map, the worst square framed. `report.json` beside them holds every number. Open the picture before you call a scene fixed.

Baselines are in `E:/mc-webgpu/scratch/golden/original`. `golden manifest` checks them against `tools/golden/manifest.json`, which also names scenes without a baseline and the asset each one misses. Do not capture the original again unless a scene changed; then run `golden manifest --write` and commit it.

## Adding or changing a scene

Scenes are in `page/scenes/*.ts`: an id, the exports it covers, the seconds to draw, and a `build` that fills `stage.scene`. Both sides run the same file; imports such as `film-stage/sky` come from the side's checkout. Keep time and randomness fixed: use the `t` you are given, and `Math.random`, which is seeded.

`golden check` fails when an export of a drawing package has neither a scene nor a reason in `exempt.json`.

## The renderer seam

`page/side/port.ts` is the only file that differs from `page/side/original.ts`. It exports the type `StageRenderer`, `createStageRenderer(canvas, width, height)` and `finished(renderer)`, which resolves when the GPU is idle. When `gpu-core` has its own renderer factory, call it there. It must keep throwing when the backend is not WebGPU. A scene that needs another renderer API on the port side needs that API in the ported package, not a branch in the scene.
