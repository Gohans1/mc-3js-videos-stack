# Golden pictures: prove a ported picture matches the original

`tools/golden` draws the same scene with the frozen WebGL checkout and with yours, then scores the difference. Bun, Chrome and Blood 0.0.22 are needed.

```sh
cd tools/golden && . ./env.sh && sh build.sh        # writes dist/golden.exe
./dist/golden.exe list film-stage/sky               # scene ids, pictures per scene, exports each one covers
./dist/golden.exe capture --side port film-stage/sky
./dist/golden.exe compare film-stage/sky            # exit 1 when a scene fails
```

Every command takes id prefixes; none means all. `--json` prints JSON, `--help` lists the rest.

Capture asks `may-run.ps1` (CHARTER.md) before and during every turn. When the owner comes back it stops with exit code 3 and keeps what is done. It holds the GPU lock for 3 minutes a turn (`--minutes`) and pauses for 60 seconds (`--pause`); `--turns 1` stops after one turn. Run the same command again to go on: it draws only pictures whose code or files changed, and `--retry` also those that failed. Run one capture at a time.

## Reading a result

Each number has a place in the picture, and the line ends with the limits it broke.

| Number | What it finds | Limit |
| --- | --- | --- |
| `score`, `region` | FLIP: 100 is identical. Whole picture; worst 60 px square | 93; 75 |
| `texture` | fine detail lost or added in one block, such as a blurred normal map | x1.5 |
| `lines` | thin wires, rows and scan lines gone | 1.0 * |
| `drift`, `edge` | mean colour of a 30 px block; of an 8 px strip along the frame | 2.5; 3.0 |
| `spot` | a small highlight in the wrong place | 8.0 * |
| `motion` | a part that moves elsewhere between two times of a scene | x2.0 * |
| `light`, `detail` | exposure and fine detail of the whole picture | x1.15; x1.5 |

`shift` is the mean change of red, green and blue. The limits come from 60 good pairs of one room at one moment from the first `film-stage` port, and from pictures moved by half a pixel. Those marked * are provisional until more scenes are measured. Grain and noise must keep the original's pattern: another seed fails `texture`.

Open the picture before you call a scene fixed: `E:/mc-webgpu/scratch/golden/work/<your checkout>/compare/<scene id>.<n>.png` shows original, port, heat map and signed change (grey: none). `report.json` beside them holds every number. The two times are the median steady frame, original and port. The first frame in a record includes shader compilation.

`gap` means the original cannot draw the scene either: its files are not free to fetch, and `gaps.json` says why. Such a scene is not proven, and `check` still wants every export to have a working one.

A shader error fails a scene. So does a file that only the port misses. Console messages of both sides are printed; read them.

## When the port is meant to differ

- **Better than the original.** A reviewer, never the worker who made the change, runs `golden accept <scene> <n> --reason "..." --reviewer <who>` and commits `accepted.json` with the picture. `compare` then prints `accepted` and judges the port against that picture, so later damage still fails.
- **Export or scene dropped.** Add it to `removed.json` with the reason and what replaced it. The lists come from the original, so without an entry `check` and `compare` fail.
- **Export renamed.** Put the new call in `page/side/port` and the old one in `page/side/original`, as `post.ts` does. Never keep an old name in a package for this tool.

## Baselines

They are in `E:/mc-webgpu/scratch/golden/original`. `golden manifest` checks them against `manifest.json`, and `compare` refuses one that differs. After a scene changed, capture it with `--side original`, run `golden manifest --write` and commit.

`E:/mc-webgpu/scratch/golden/run/baseline.ps1` captures all of them, resumable, once the coordinator says so. `run/cc0.ps1` lists the sizes of the CC0 files that `film-worlds` lacks; with `-Download` it fetches them (`world-files.ts`) into `cc0/shelf`, where scenes find them.

`golden controls` damages baselines in 13 ways and says whether each is judged right. Run it after changing a limit. `golden diff A.png B.png --picture OUT.png` scores any two pictures.

## Adding a scene

Scenes are in `page/scenes/*.ts`: an id, the exports it covers, the seconds to draw, and a `build` that fills `stage.scene`. Both sides run the same file; `film-stage/sky` comes from the side's checkout. Use the `t` you are given and `Math.random`, which is seeded. A part that moves needs several times, or `still` with the reason. Models that no shelf has get a stand-in shape (`page/stand-in.ts`): it proves the code, not the real model.

`golden check` fails when an export that draws has no working scene and no reason in `exempt.json`.

## The renderer seam

`page/side/<side>/index.ts` is the only code that knows the renderer:

- `createStageRenderer(canvas, width, height)`: `createFilmRenderer` of the side's `film-stage/post`. The port throws when it is not WebGPU.
- `beginFrame(renderer, t)`: the page calls it before each picture.
- `drawScene(renderer, scene, camera)`: use it in place of `renderer.render`. It draws in linear light with 4 samples, then develops the picture; titles, fades and transitions go on top.
- `present(renderer)`: the canvas with the finished picture.
- `finished(renderer, picture)`: resolves when the GPU is idle.
