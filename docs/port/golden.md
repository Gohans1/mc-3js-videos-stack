# Golden pictures: prove a ported picture matches the original

`tools/golden` draws the same scene with the frozen WebGL checkout and with yours, then scores the difference. Bun, Chrome and Blood 0.0.22 are needed.

```sh
cd tools/golden && . ./env.sh && sh build.sh        # writes dist/golden.exe
./dist/golden.exe list film-stage/sky               # scene ids, pictures per scene, exports each one covers
./dist/golden.exe capture --side port film-stage/sky
./dist/golden.exe compare film-stage/sky            # exit 1 when a scene fails
```

Every command takes id prefixes; none means all. `--json` prints JSON, `--help` lists the rest. Everything runs at idle priority. Capture waits for the shared GPU lock, draws for 3 minutes (`--minutes`), gives the lock back and pauses for 60 seconds (`--pause`). It skips scenes that have a record, so run it again to resume. After changing code, add `--again`. Run one capture at a time.

## Reading a result

- `score`: 100 minus the mean FLIP error. The scene needs 93.
- `worst region`: the same score for the worst 60 px square alone. It needs 75, so a missing object cannot hide in a good average.
- `light`: mean light of the port over the original. It must stay within 1.15 times either way, which finds a wrong exposure in a dark picture.
- `detail`: how much neighbouring pixels differ, port over original. It must stay within 1.5 times either way, which finds lost rain, dust or grain that covers few pixels.
- `shift`: mean change of red, green and blue in 8-bit steps. One large number for all three means exposure or colour space.
- Moving a picture full of fine texture by one pixel costs up to 8 points, so such a scene can fail for that alone. The heat map then shows every edge evenly lit.
- The two times are the median steady frame, original and port, until the GPU was done.
- `E:/mc-webgpu/scratch/golden/work/<your checkout>/compare/<scene id>.<n>.png` shows original, port and heat map, the worst square framed. `report.json` beside them holds every number. Open the picture before you call a scene fixed.

Baselines are in `E:/mc-webgpu/scratch/golden/original`. `golden manifest` checks them against `tools/golden/manifest.json`, which also names scenes without a baseline and the asset each one misses. Do not capture the original again unless a scene changed; then run `golden manifest --write` and commit it.

## Adding or changing a scene

Scenes are in `page/scenes/*.ts`: an id, the exports it covers, the seconds to draw, and a `build` that fills `stage.scene`. Both sides run the same file; imports such as `film-stage/sky` come from the side's checkout. Keep time and randomness fixed: use the `t` you are given, and `Math.random`, which is seeded.

`golden check` fails when an export of a drawing package has neither a scene nor a reason in `exempt.json`.

## The renderer seam

`page/side/port.ts` is the only file that differs from `page/side/original.ts`. Both export:

- `createStageRenderer(canvas, width, height)`: `createFilmRenderer` of the side's `film-stage/post`. The port side throws when that renderer is not WebGPU.
- `beginFrame(renderer, t)`: the page calls it before each picture.
- `drawScene(renderer, scene, camera)`: use it in scenes in place of `renderer.render`. It draws in linear light with 4 samples and then develops (tone mapping, sRGB) into the canvas on the original side and into `renderer.picture` on the port side, where titles, fades and transitions go on top.
- `present(renderer)`: the canvas with the finished picture. Scenes need it only to read a picture themselves.
- `finished(renderer)`: resolves when the GPU is idle.

A scene that needs another renderer API on the port side needs that API in the ported package, not a branch in the scene.
