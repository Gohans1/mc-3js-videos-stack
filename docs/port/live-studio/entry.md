# What entering Live Studio costs, and who needs it

Everything the original does from `bun run studio` until it rests, in order, with the function that needs each thing. It decides what the port may load later ("The full Live Studio becomes a part of Blood Studio too" in [CHARTER.md](../CHARTER.md)).

Read from the original's source on 2026-12-26. File sizes are those of the page built for the scratch film `spec-film` (one cube, five sounds, 4 s): packed means Brotli. Times, memory and counts were measured the same evening with `packages/live-studio/spec/entry/measure.mjs`; all of them are in `spec/entry/original.json` and the main ones under [Measured](#measured).

**When** says when the port needs it: *frame* = Blood Studio itself; *film* = the film opens with its video and notes; *editor* = timeline, tracks, sound, text; *stage* = the person asks for the live picture; *use* = the function itself is used; *never* = only the old frame or build needed it.

## In short

- Nothing can be used before everything is there. The controls wait for 3.5 MB of JavaScript and CSS (0.97 MB packed), three.js and the film's own scene included. Play then waits for the scene to be built, its shaders linked and the first frame drawn.
- Building the scene and linking its shaders run on the main thread of the same page, so notes, timeline and buttons freeze with them. The film decides how long that takes: 27 s in one real film (`packages/live-studio/perf/NOTES.md`).
- After "ready" the page goes on: two panels nobody opened with 0.56 MB of code, a check of the film's exports 3 s later, and shaders of up to 8 other shots once nobody has touched the page for 5 s.
- The server starts all of its work whether a page is open or not: a build program that stays, 47 watchers, a history snapshot, and 14 answers prepared in advance. None of it stops when the last page closes.

## 1. The server, before the page (`src/live.mjs`)

| # | What | Kind | Function that needs it | When |
| ---: | --- | --- | --- | --- |
| 1 | `--detach` starts a second Bun and asks it every moment until it answers | program | the command itself | frame, one server |
| 2 | Loads the modules of film, API, commands, favourites, lessons, sound kit, voice library and voice playground | code | each its own panel | use |
| 3 | Asks `tailscale` for its status and its name, and waits up to 0.25 s for each | 2 programs | address for the phone, allowed hosts | frame, without waiting |
| 4 | Checks the signature of the built page; reads the date and size of every source file in it. When one changed: a build in a program of its own, 8 - 20 s cold | files, program | live picture (film code); the rest is the old page's own | stage |
| 5 | Watches the film's `src`, the studio's `app`, `src` and `render`, and the `src` of the packages, each with all below | one watcher each | new picture after a change of code | stage |
| 6 | Starts the build program and keeps it, with the bundler loaded | program that stays | quick rebuild after a change of film code | stage, on the first change |
| 7 | Opens the voice archive and the edit history (SQLite) | files | voice playground; History | use; editor |
| 8 | Listens on 127.0.0.1 and ::1, writes `renders/live/studio.json` | 2 sockets, file | every page, `--status`, `--stop` | frame |
| 9 | 40 ms later: takes up dubbing jobs left open | network, only with such jobs | dubbing | frame, only with open jobs |
| 10 | Watches the sound kit folder | watcher | sound kit | use |
| 11 | Reads all of `src`, `tools` and the timelines (up to 64 MB) for an autosave, then watches the whole film folder | files, watcher with all below | History, recovery of an edit | first edit through the server; editor for edits from outside |
| 12 | Watches the folder of each editable file to protect a person's edits; watches each timeline (sound, camera, lights, shots, text, adjustment, timing, markers, OpenFilm, keys) again to tell the page | about 2 watchers per timeline | an edit by the AI shows at once | editor |
| 13 | Reads sizes and dates of all sound inputs, then watches them | files, watchers | new mix after a changed sound | editor |
| 14 | Mixes the sound with `sound.py` when `mix.wav` is missing or of the other kind | Python, FFmpeg | hearing the film | editor, at play |
| 15 | Makes the voice map when it is missing or old; watches the voice track, its folder and `edit.json` | file, 3 watchers | captions, voice lane | editor |
| 16 | Runs `make_lite.py` when the film has one and its output is missing | Python | that film's own light models | stage |
| 17 | Watches the notes | watcher | notes, live between devices | film |
| 18 | Fingerprints and watches `renders` with all below, and `references` | files, 2 watchers | Compare video | film for the video shown; use for the list |
| 19 | Checks all timelines against their schemas | processor | list of problems in Film | editor |
| 20 | Answers 14 of its own routes in advance: notes, timing, shots, camera, text, keys, voice, OpenFilm, favourites, sounds in use, film, **the whole sound library**, command list, sound kit | processor, files | each its own panel | never in advance |
| 21 | Reads the lessons of the film and the shared ones, watches both folders | files, 2 watchers | Lessons | use |
| 22 | Opens a route in `tailscale serve` and writes the links | program | address for the phone | frame |

## 2. The page, until it can be used

| # | What | Size or kind | Function that needs it | When |
| ---: | --- | --- | --- | --- |
| 1 | `/`: page with the film's name, what it has, and the tags of its answers | 15 kB and the answers' tags | first screen | frame |
| 2 | 12 to 16 calls sent by a script in the head: shots, notes, favourites, activity; and, when the film has them, timing, shot list, voice map, voice, camera, lights, keys, text, adjustment, sounds in use, trials, choices | API | notes: Notes. Activity: AI chip. All others: timeline and panels | film: notes. editor: the rest |
| 3 | 23 files named in the page: 3.19 MB, 0.87 MB packed | JavaScript, CSS | see the next rows | |
| 3a | `vendor-three` 1032 kB, `studio-stage` 245 kB, the film's `scene` and `edit`, titles, transitions, grade, looks 77 kB | JavaScript | live picture | stage |
| 3b | `studio-shared` 766 kB, `studio-core` 91 kB | JavaScript | the state of every panel, in one piece | each part with its function |
| 3c | `vendor-ui` 408 kB, `vendor-react` 218 kB | JavaScript | the old page's components | never |
| 3d | CSS 345 kB, that of the titles included | CSS | all panels; titles in the live picture | frame; stage |
| 4 | `studio-desktop` 304 kB and `App` 8 kB, asked for by a script | JavaScript | transport, timeline, side panels | editor |
| 5 | The font Inter | 48 kB | text | frame |
| 6 | `/api/events` | stream | everything live | frame, one for all rooms |
| 7 | The whole layout is drawn: stage, transport, timeline, library, side panel, activity | elements | what each is for | film; editor |
| 8 | `studio-start` 40 kB: connects timeline, drawing, camera, keys, text and sound lanes | JavaScript | editing | editor |
| 9 | `/api/mix.wav`, the whole film's sound as WAV, into an `<audio>` element that may load all of it | about 11 MB a minute | play | at play, in pieces |
| 10 | `/api/openfilm`, `/api/ease-templates`, and every call of row 2 that was not used | API | overlays; ease menus | editor; use |
| 11 | "Building scene…": the film's `buildScene`, with its models, textures, sky, shadows and bakes | WebGL 2 context, files, **the longest block** | live picture | stage |
| 11a | In it, `makeTitles(…).ready`: called without the film's texts, as the scratch film does, it loads every title font, used or not, and the scene waits for them | 15 files, 443 kB | titles in the live picture | stage, only the fonts the film's texts use |
| 12 | Waits for the timing and the sounds in use, although neither is in the picture | | | never |
| 13 | "Rendering first frame…": links the shaders, waits up to 5 s for them, draws | WebGL, block | live picture | stage |
| 14 | **Play can be pressed.** Notes, timeline and panels were on the page since row 7, but froze during 11 and 13 | | | |

## 3. The page, after that

| # | What | Size or kind | Function that needs it | When |
| ---: | --- | --- | --- | --- |
| 1 | Fetches and decodes the sounds from 1 s before the playhead to 15 s after it. This opens the `AudioContext` before anybody pressed anything | sound, memory | play without a gap | at play |
| 2 | `POST /api/sfx/peaks` for every sound on the timeline; the server measures them and writes `.studio/peaks-cache.json` | API, processor, file | waveforms | editor, outside, those in view |
| 3 | The panels Audio 131 kB, CLI with all its dialogs 529 kB, Film 27 kB | JavaScript | those panels | use, or when pointed at |
| 4 | 3 s later: `contract` 31 kB checks what the film's code exports against its schemas, then `POST /api/contract` | JavaScript, processor | list of problems in Film | stage: it needs the built scene |
| 5 | After 5 s without a touch: builds and links the shaders of up to 8 other shots, and draws the current one again after each | WebGL, block | the first jump to another shot | stage, while it is visible |
| 6 | Every 0.5 s of play, and at a jump, the position goes into the tab's storage | | come back to the same place | editor |
| 7 | At rest: no frame is drawn. The stream says "alive" every 25 s. A running note ticks its work time | | | as it is |

Only after a click, already today: Settings, lessons, voice playground (278 kB) and voice region (205 kB), review room, note views, compare, colour script, snapshot, clip export, the prop's own 3D preview (a second WebGL context), and the full-quality picture (a second scene and context, 1440p).

No worker is started by the studio itself. A film starts them when it loads packed textures or packed meshes; `spec-film` has none.

## 4. Lite

`src/lite.mjs` starts no build program, no history, no mix and no film watcher.

| # | What | Size or kind | Function that needs it | When |
| ---: | --- | --- | --- | --- |
| 1 | Checks the signature of its built page; builds it in a program of its own when a file changed | files, program | the old page | never |
| 2 | `tailscale` status and name; route | programs | address for the phone | frame, without waiting |
| 3 | Answers notes, video list and film in advance, 40 ms after listening | processor | a quick first page | film |
| 4 | The page: one script 725 kB (192 kB packed), one CSS 122 kB (18 kB packed), Inter | JavaScript, CSS, fonts | all of Lite at once | frame; film |
| 5 | `/api/film.json` (already in the page), `/api/compare-videos`, `/api/notes` | API | name; videos; notes | film |
| 6 | `/api/events`; only now the server watches the notes, and stops with the last page | stream, watcher | notes live | film |
| 7 | `/api/compare-videos/preview`: FFprobe looks at the video, then FFmpeg makes a smaller copy when it is large and up to 2 minutes long. **The picture waits for the copy** unless "original" was chosen before | 2 programs | a phone on a slow line | use: show the original at once, the copy when it is ready |
| 8 | The video, in pieces | video | picture, sound | film |

Lite has no WebGL, no `AudioContext`, no worker, and no work after the video is there.

## Measured

2026-12-26, 18:40 - 19:00. What the numbers can and cannot say:

- The film is one cube with three short sounds in use, so its scene costs almost nothing. A real film adds its own scene on top.
- Drawing was done by the processor (SwiftShader), at Idle priority, on a computer others were using. Times are upper values; compare them with each other, not with a stopwatch at a desk. Memory of the graphics card was not measured: "graphics" is the browser's drawing process.
- "Return" is the median of 7 visits with a filled browser cache. "First" is one visit of a browser that was never used.
- **The first visits are not clean.** In the noted run a full page build ran beside the page for the whole time until it was ready (see "Builds nobody asked for"). The plain run was not noted, so the same is likely there but not shown.

| | Live Studio, first | Live Studio, return | Lite, first | Lite, return |
| --- | ---: | ---: | ---: | ---: |
| Server started | 6.1 s | | 2.6 s | |
| Controls on the page | 2.5 s | 0.30 s | 1.9 s | 0.12 s |
| Play can be pressed (Lite: the video can play) | 32.2 s | 2.47 s (1.58 - 3.55) | 3.5 s | 0.26 s |
| First picture, all panels | 33.8 s | 2.53 s (1.68 - 3.75) | 3.5 s | 0.26 s |
| Main thread: all blocks over 50 ms, added | 16.1 s | 0.40 s | 1.05 s | 0.00 s |

| Until ready, first visit | Live Studio | Lite |
| --- | ---: | ---: |
| Scripts | 38 files, 3304 kB (989 kB sent) | 2 files, 727 kB (194 kB sent) |
| Scripts after ready | 19 files, 706 kB (197 kB sent) | none |
| CSS | 345 kB | 122 kB |
| API calls | 23, 271 kB | 7, 276 kB |
| Fonts | 16 files, 492 kB | 1 file, 48 kB |
| Workers, event streams | 0, 1 | 0, 1 |
| `AudioContext`, sounds decoded | 1, 3 (292 kB) | none |
| WebGL contexts | 1, with 3 programs and 8 draws | none |
| Elements, JavaScript memory | 985, 22.8 MB | 273, 4.6 MB |

| Memory of its own, MB, ready → 30 s later | Live Studio | Lite |
| --- | ---: | ---: |
| Page | 135 → 114 | 73 → 66 |
| Browser's drawing process | 324 → 298 | 248 → 209 |
| Rest of the browser | 47 → 45 | 44 → 44 |
| Server | 239 → 224 | 202 → 181 |
| Programs the server keeps | 287 → 182 | none |

At rest neither draws a frame. Live Studio's page still uses about 5 % of one thread and the drawing process 8 - 11 %; Lite about 0. What uses it was not looked for.

### The longest blocks

From the noted visits, whose times are too long; the order counts. The file and function are from the profile; what the function does was looked up in the built page, except where it says "probably".

| First | Return | What | Needed by |
| ---: | ---: | --- | --- |
| 2.9 s | - | `new AudioContext` (1.4 s of it), opened for the sounds near the playhead before anybody pressed play | play |
| 2.6 s | 2.0 s | Drawing the timeline's ruler the first time, half of it in that one function, and measuring texts | editor |
| 2.1 s | 0.5 s | three.js: size of the drawing surface, shaders | stage |
| 1.5 s | 0.2 s | Opening the WebGL context | stage |
| 1.2 s | 1.4 s | Probably building the elements of the desktop layout | film; editor |
| 1.0 s | 0.1 s | Starting `studio-core` and `vendor-ui` | frame; never |

On return most of the time until play is not a block but waiting: 7.7 s of 15.2 s in the noted visit, between the last panel and the opening of the `AudioContext` and the scene. Which step waits was not found; software drawing may be the cause. It has to be measured again with a graphics card.

### Builds nobody asked for

The built page was up to date when the noted server started: it served it and started its build program. Still, 0.7 s after the watchers began, it started a full page build (77 s), and after that a second one (36 s), and each time ended its build program and started a new one. Nobody edited anything. Which file event set it off was not recorded. The measuring tool puts the film's files back 1.5 s before the start, so it may be the cause; whether it happens at a normal start is open.

## What the recordings say about it

Frame, loading order and timing are kept apart from behaviour: "Another frame" in the [README of the recordings](../../../packages/live-studio/spec/README.md) says how. Two things written on entering are behaviour and stay proved, whenever they happen: the peaks of the sounds (3.2) and the film's list of problems (3.4).
