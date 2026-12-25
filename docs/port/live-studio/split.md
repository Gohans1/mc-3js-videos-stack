# Dividing the Live Studio port

Five categories, 13 seats. Every file of `packages/live-studio` has one owner in [split-files.tsv](split-files.tsv), made by `bun packages/live-studio/spec/inventory/split.mjs <original repo>`, which fails when a file has none. The numbers below come from it. What is not ported is in [out-of-scope.md](out-of-scope.md).

The behaviour to match is in `packages/live-studio/spec`: recordings, browser recordings and the inventory. A worker never edits a recording. A recording that seems wrong is a report.

## Size

| Part | Files | Lines | Tests | Test lines |
| --- | ---: | ---: | ---: | ---: |
| `server-core` | 84 | 18,427 | 95 | 28,449 |
| `server-cli` | 63 | 46,516 | 38 | 12,811 |
| `server-sound` | 67 | 27,202 | 33 | 12,373 |
| `render-jobs` | 18 | 5,987 | 24 | 5,247 |
| `render-page` | 18 | 3,161 | 7 | 933 |
| `stage` (stays JavaScript) | 67 | 14,222 | 21 | 5,505 |
| `checks-film` | 38 | 8,659 | 17 | 3,359 |
| `checks-picture` | 32 | 8,874 | 20 | 4,344 |
| `ui-frame` | 138 | 32,408 | 49 | 9,034 |
| `ui-sound` | 137 | 61,797 | 20 | 4,447 |
| `ui-panels` | 171 | 59,889 | 22 | 4,230 |
| `ui-lite` | 24 | 8,961 | 2 | 1,370 |
| `minecraft` (not ported) | 10 | 3,060 | 1 | 546 |

Lines count text files only. `server-cli` includes 12,868 lines of `src/cli-catalog.ts`, which is data.

## The boundary that must exist first

The studio's own code lives in three places today: the server, the React app, and the film page. The app reads three.js objects straight out of the film (`S.tools`), so UI and picture share memory: `stage` imports the UI 128 times, and the UI imports `stage` about 70 times. A Blood UI cannot do that.

So the first job is a **stage protocol**: one typed message contract between the JavaScript picture and everything else.

- UI to stage: load, seek, play, pause, size, quality, free camera, live preview of one lane value, pick at a point, gizmo drag, capture a still.
- Stage to UI: ready, clock, shot, targets with their screen boxes, transforms while dragging, scopes samples, errors, frame cost.
- Render to stage: draw at time `t` with shutter options, read back a frame, run one picture check.

One definition, written in Blood, with the JavaScript side generated from it. The full UI, lite, the renderer and the picture checks all use it. Live drags must reach the stage without a server round trip; the timing baselines give the limit.

## Categories

### 1. Server and CLI (3 seats)

| Seat | Owns | Blood modules |
| --- | --- | --- |
| Core | `server-core` | `contract` (schemas and their exact error texts), `document` (read, version, atomic write, conflict), `routes`, `events`, `history`, `collab`, `ports`, `tailscale`, `film-host` |
| CLI and notes | `server-cli` | `cli`, `catalog`, `film-engine`, `notes`, `lessons`, `skills` |
| Sound and voice | `server-sound` | `sound`, `audio-dsp`, `sound-kit`, `voice`, `voice-playground`, `dubbing`, `voice-mobile` |

`contract` and `document` come first; every other seat in the port imports them. `film.d.ts` types for film authors are generated from `contract`.

Core also decides how film TypeScript reaches the browser. Today Vite does it (`vite_film.mjs`, `page.mjs`, 1,600 lines of chunk rules, hot reload and `?url` assets). Blood has no TypeScript bundler. The plain answer is a bundler program run by the Blood server as a child process, for film code only. That is a `ts-host` ledger row and needs the owner of the ledger to agree.

### 2. Render pipeline (2 seats)

| Seat | Owns | Blood modules |
| --- | --- | --- |
| Jobs | `render-jobs` | `render` command, `gpu-lock`, `queue`, `cache`, `stamp`, `cost`, `patch-draft` |
| Page and stage | `render-page`, `stage` | `chrome`, `page-driver`, `video`; and the JavaScript stage behind the protocol |

`gpu-lock` keeps the original's file format exactly. During the port, old and new programs share one graphics card, and a lock only one side understands is no lock. `spec/inventory` lists the files.

The render page needs installed Chrome with WebGPU: `chrome-headless-shell` gives no adapter here (charter).

### 3. Checks (2 seats)

| Seat | Owns | Blood modules |
| --- | --- | --- |
| Film files | `checks-film` | `check`, `stale`, `lookdev-guard`, `perf` |
| Picture | `checks-picture` | `framecheck`, `qc`, `sweep`, `compare`, `scopes`, `lighting`, `contact`, `pops`, `motion` |

Most picture checks are arithmetic on frames or positions. The page collects numbers; Blood judges them. The code that collects them stays in `stage`.

### 4. Full UI (3 seats)

| Seat | Owns |
| --- | --- |
| Frame | `ui-frame`: store, documents, undo, hotkeys, layout, components, transport, timeline canvas, key lanes, settings |
| Sound | `ui-sound`: sound panel, library, sound kit, mixer, voice library, voice playground, dubbing |
| Panels | `ui-panels`: camera, lights, text, objects, OpenFilm, picture tools, notes, lessons, commands, own work |

Frame starts alone. Sound and Panels begin when store, components and one finished panel exist, because they lean on it 176 and 509 times.

Audio playback stays in the browser's Web Audio, driven through the stage protocol or a second thin host. The loudness worklet is JavaScript today.

### 5. Lite UI (1 seat, a second for the phone layouts if needed)

`ui-lite`, small and independent: a video, a note list and drawing. It needs `notes` and `document`, no stage protocol except capture. It is the first real user of the shared components, so it finds their problems cheaply. The phone studio (`PhoneApp`, `PhoneBar`) belongs here too.

## Order

1. `contract`, `document`, `gpu-lock`, and the stage protocol's definition. One seat each; nothing else depends on less.
2. Core server until `server-life`, `full-state`, `full-wire`, `full-lanes` and `full-events` replay clean. At the same time: Jobs, CLI, Sound, both Checks seats.
3. Lite server and lite UI, end to end. This is the first complete product and a good first review.
4. The JavaScript stage behind the protocol, first under the original React app, so the picture is proven before the UI changes.
5. Full UI: Frame, then Sound and Panels together.
6. Delete the old path in the commit that replaces each part.

The old UI can run against the new server from step 2 on, since both speak the same HTTP. That tests the server with the real client long before the new UI exists.

## Shared files, one writer each

| File | Writer | Others |
| --- | --- | --- |
| `contract` | Core | ask |
| stage protocol | Page and stage | ask |
| components and theme | Frame | ask |
| `catalog` and help texts | CLI | send wording |
| package exports for films (`live-studio/edit`, `lab`, `targets`, `lips`, `beats`, `camera-bake`, `shutter`) | Page and stage | keep names; every film imports them |

## Where the tests go

Each test moves with the part it imports most; `split-files.tsv` names the part for all of them. Three kinds need care:

- **Tests that import internals** (`src/film.mjs` 41, `src/api.mjs` 32, `src/contract.ts` 25) become Blood tests of the new module. Assertions move one for one.
- **Tests that read source text or React internals** (`ui-*`, `r2-*` and guard tests) guard a visible behaviour. Replace each with a browser scenario or a Blood UI test of the same behaviour, and say which in the commit.
- **`test/gpu/`** and `render-pipeline-wave*` need WebGPU pages; they go to Page and stage with the shared GPU lock.

A test placed by file name rather than imports may sit in the wrong part. The seat that finds one moves it and edits the rule in `split.mjs`.

## Risks to settle early

- **Zod's messages.** Refused writes return Zod's own wording to the client and `check` prints it. The recordings hold every text a scenario reached; `contract` must reproduce them all.
- **Number text.** Files and replies carry JavaScript's number formatting, such as `0.30000000000000004` and `1e-7`. Blood must print the same digits.
- **Order of keys.** Files keep the order they were written in; the replayer compares it.
- **Accessible names.** The original leaves some controls without one. The browser recordings mark them.
