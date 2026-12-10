# Live Studio perf notes

Read this before optimizing Live Studio (live.mjs) or studio:lite (lite.mjs). It records what was measured, what changed, what is next and what was rejected, so the next round starts from evidence instead of guesses.

## How to measure

| Tool | What it answers |
| --- | --- |
| `bun packages/live-studio/perf/eval.mjs --scope server --runs 3 --out <file>` | Boot, Vite cold/warm build, bundle size, cold/warm API latency, first-load wire bytes |
| `bun packages/live-studio/perf/eval.mjs --scope ui` (and `stage`, `audio`) | UI interaction, stage and audio metrics; `--help` lists all flags |
| `bun packages/live-studio/perf/edit-loop.mjs --film real-starter --edits 5 [--studio <base checkout>]` | The dev's real loop: save a film file → rebuild → reload → `window.__readyAt` |
| `bun test --timeout 30000 packages/live-studio/test/page.test.mjs` | Guards: page cache hit after hand-edited timelines, a film edit renames only the chunks carrying the edit, film-only build errors and fallbacks |

- Fixtures: `--film <name>` copies `films/<name>` from the main repo to `perf/.fixture/<name>`. Use `real-starter` (GLB, PBR, HDRI, a MakeHuman cast): the dev now makes only realistic-asset films. `empty-pot` (Minecraft) stays the default so older eval numbers stay comparable.
- A non-default fixture links `film-stage`, `film-kit`, `real-actor` and the rest from the main repo, because films there are written against the main repo's uncommitted package code. Only `live-studio`, the thing being measured, comes from the worktree.
- The machine is a shared 6-thread Windows box with other AI sessions on it. Wall times swing 2-10x. A/B with a second worktree at the base commit, interleave ABAB/ABBA, compare medians, and prefer CPU-bound metrics (TBT, max long task, bytes, chunk counts, call counts) for decisions.
- Chrome in the harness starts from a fresh profile (no GPU shader cache, HTTP cache or V8 code cache), so first-load numbers are worst case. `edit-loop.mjs` keeps one warm browser.

## Results so far (branch perf/live-studio-10x, base 5f844968, 2026-12-08)

| Metric | Before | After | Change |
| --- | --- | --- | --- |
| Note thumbnail resize (`?w=`) | ~1450 ms (ffmpeg spawn) | ~25 ms (`Bun.Image`) | 58x |
| `/api/openfilm` cold | ~1060 ms (one run) | ~30 ms | not a win of this branch: the old cost was warm-up contention, and a later quiet `--quick` A/B gave about 1 ms on both |
| `/api/film.json` cold | 15-20 ms | 1.4 ms | 10x+ |
| `/api/sound?used=1` cold | 150-208 ms | 7-20 ms | 10x+, rechecked after the `sound.mjs` realpath revert |
| Dynamic JSON brotli encode, 310 KB notes body | 675 ms (q11) | 4.8 ms (q5) | 140x, 16% more bytes |
| Rolldown `resolveId` JS calls per build | 14865 | 211 | hook filters |
| Studio chunks renamed by a one-line film edit | 113 chunks, 3.4 MB | 1 chunk, 71 KB | `build.chunkImportMap` |
| JS bytes re-downloaded on reload after an edit | ~509 KB br | ~28 KB br | 18x |
| Boot after a timeline edit made while the studio was off | cold build 8-20 s | page cache hit | cache no longer keyed on hand-edited timelines |
| First-load max long task (cold profile) | 1.9-2.0 s | 1.05-1.36 s | first frame precompiled |
| First-load TBT (cold profile) | ~3.3 s | 2.4-2.9 s | |
| Page rebuild per film edit, bare `page-build-cli` x4 | 3.1-3.8 s | film-only: 80-100 ms warm in the build worker, ~420 ms as a one-shot process | shell/film split |
| Full page builds started by one studio timeline read or write | 1 (3-10 s of CPU, same page out) | 0 | lock and temp files ignored |
| Full page builds during a first page load, before any edit | 1 (about 9 s under load) | 0 | same fix |
| `edit-loop.mjs --edits 3` on empty-pot, save to new page, 4 interleaved runs each, before the shell/film split | first edit 4.5-8 s, later 9.8-14.9 s | first edit 4.1-7.3 s, later 7.7-18.6 s | outdated, superseded by the split rows below; wall time, noisy |
| `edit-loop.mjs`, JS bytes per reload after an edit | 564 KB | 28.5 KB | 20x |
| `edit-loop.mjs`, max long task on that reload | 378-464 ms | 226-318 ms | |
| Reload to picture-ready, warm browser | 2.2-2.9 s | 2.4-3.2 s | within noise |
| studio:lite 3 s playhead drag: longest gap between shown frames | 214-236 ms | 42-78 ms | 4-5x |
| studio:lite 3 s playhead drag: distinct frames shown | 18 | 27-37 | ~2x, bounded by the 1 s keyframe interval |
| real-starter `edit-loop`, save to new page, 2 x 5 edits vs 5 on base, interleaved | 3.1-6.3 s (p50 6.0 s) | 0.28-0.41 s (p50 0.29-0.32 s) | ~20x: film-only build in a warm worker |
| real-starter `edit-loop`, JS bytes per reload after an edit | 517 KB | 6 KB | 86x |
| real-starter `edit-loop`, reload to picture-ready, warm browser | 1.33 s p50 | 1.07-1.13 s p50 | |
| real-starter `edit-loop`, max long task on that reload | 376-413 ms | 289-336 ms | |
| empty-pot `edit-loop` rebuild, 4 edits | 4.2-8.3 s (p50 7.5 s, loaded box) | 363-410 ms | after the review R5 fixes; before them empty-pot did not build at all (same-name facades). After R7: 367-546 ms over 4 edits, 29 KB JS per reload |
| real-starter `edit-loop` after review R7, 5 edits, every edit checked to reach the page with no page error | | rebuild 287-332 ms (p50 293), reload p50 1.02 s, 6 KB JS | |
| empty-pot film scene chunk | 346 KB (block-model-renderer copied in) | 77 KB | minified ESM now detected as ESM and shared |
| First-load JS, demo film (raw) | 1,237,629 B | 1,605,445 B | +30%, about +34 KB br: a strict facade keeps every export of a shared module (three, film-stage), so tree-shaking across the boundary is lost. Paid once per browser; every edit after that is 6-28 KB |

## Changes and why (code is the source of truth)

- `src/note-thumb.mjs`: `Bun.Image` instead of an ffmpeg process per thumbnail. Slow thumbnails were also starving Chrome's 6 connections per host, which looked like a zip stall.
- `src/json-slot.mjs`: brotli q5 for JSON slots that are re-encoded on every edit.
- `src/live.mjs`: server warm-up runs one request at a time instead of 15 at once. Its order is close to, not equal to, the page's prefetch order in `api.mjs`.
- `src/voice-map.mjs` `containedRealpath`: `realpathSync.native` (~7x faster on Windows) for containment checks only.
  - It may return different casing than the request, so never use it for names shown or stored.
  - Both sides of a containment check must use the same realpath flavour. `.native` expands 8.3 short names (`LONGDI~1`) and subst drives; plain `realpathSync` does not. Mixing them rejected every local sound in `sound.mjs` `safeLocalFile` (review R3, reverted).
- `src/vite_film.mjs`: Rolldown hook filters, so JS hooks run only for the ids they handle.
- `src/page.mjs`:
  - `readCachedPage` ignores hand-edited timelines, changed or newly created (they are read from /api at runtime), and import-map specifiers (they are not files).
  - Side effect, same as a reload in a live session: the first frame and `precompileFirstFrame` can use the baked copy of openfilm, cam, keys or text, because `editingReady` is not awaited before the first seek. The next frame is right.
  - `build.chunkImportMap` stops the hash cascade. It is `@experimental` in Vite 8.3.6; it is kept because `importMapGuardPlugin` turns its known failure into a build error. Re-run `test/page.test.mjs` on every Vite bump.
  - Import maps need Chrome 89+ and Safari 16.4+. A phone on iOS 16.0-16.3 gets a blank studio; Vite 8's default build target already assumes these browsers.
  - `importMapGuardPlugin` fails the build if the import map points at a file never written: Vite 8.3 mishandles a dynamic `import("./x.css")`, so `index.css` is imported from `App.tsx` / `PhoneApp.tsx`.
  - The watcher ignores `safe-fs` lock and temp files (`isLockOrTempFile`). Every studio read or write of a timeline creates `.<name>.lock` and `.<name>.tmp.<pid>.<n>.<hex>` in the film's `src/`, and each one used to start a full 3-10 s page build that produced the same page. That happened on every hand edit and once during every first page load.
- `src/page-film.mjs` + `src/page.mjs` `runPageBuild`: the shell/film split.
  - A full build first builds the film alone (entries `film/scene`, `film/edit`). Every module outside the film project becomes an external bare specifier `@live-shared/<sha256-12>/<name>`, and the set of such ids is the boundary.
  - Then the studio shell builds with `film/scene` and `film/edit` external and one strict-signature facade chunk per boundary id, so the shell and the film share one instance of three, film-stage, live-studio/edit and so on.
  - The page html is the shell html with the import map extended (shared specifiers, `film/scene`, `film/edit`) plus modulepreload links. `.shell-page.json` in the page dir keeps the shell html, facade files, facade export names and the boundary.
  - A film-only rebuild reuses that state and builds only the film. It falls back to a full build when the film imports a module outside the boundary, or when the state is missing or from another config.
  - Safety nets, found by testing on real films or by reviews R5 and R6. All but the last are guarded by a `test/page.test.mjs` case:
    - A film that imports a name a shared module does not export is a build error (`missingSharedExportsError`), checked against the facade export lists. Without it the page broke at runtime with "does not provide an export named".
    - CommonJS modules are bundled into the film, not shared: their facade only exports `default`, so named imports from them broke at runtime. A module is CommonJS when it is `.cjs`, or a `.js` whose Rolldown AST (`this.parse`) has no import or export declaration. A regex on line starts misread one-line minified ESM (`block-model-renderer`) and gave the film its own copy, so `configure()` reached only one of two instances (R5-1).
    - Facade files are found by `facadeModuleId`, not `getFileName(ref)`: two shared modules with the same file name (`film-stage/sky`, `mc-assets/sky`) got the same file, which broke every Minecraft film's build (R5-1).
    - Film CSS (`viteMetadata.importedCss` of the film chunks) is linked before `</head>`, after the studio's sheets, so film rules still win as when the scene was lazily imported (R5-1, R5-2).
    - The shell html and the list of every file the shell build wrote are captured in memory (`captureShellPlugin`). The html is never written alone, so a cancelled build cannot leave a page without the film on disk. `clearOld` keeps the listed files: fonts, workers and worklets are named only inside JS or CSS, and once film-only builds stopped rewriting them they were deleted an hour after the last full build (R5-1, R5-2).
    - A film that stops exporting a name the shell imports from `film/scene` or `film/edit` is a build error (`missingFilmExportsError`, R5-2, R6). `shellFilmImportsPlugin` records those names during the full build; the film build's entry exports, following `export *` through facade export lists, are checked against them. With a timing file (every film and template has one) the timing wrappers in `vite_film.mjs` always export those names, so only a film without a timing file can reach this; the test builds such a film.
    - Film roots are compared both as given and as `realpathSync.native`, so a film opened through a junction or symlink is film-side, not shared (R6-1).
    - `.shell-page.json` keeps a stamp (path, size, mtime) of the tracked inputs outside the film's `src/`: `vite.config.ts`, the studio and film `package.json` and `bun.lock`, the build modules. A film-only build whose stamp differs falls back to a full build. Without it a film-only build wrote a fresh `.build-sig.json` over a changed lockfile or config it never read, so the stale shell survived edits and restarts (R7-2). Film-side tracked inputs (timing, openfilm, `edit.ts`) stay out of the stamp so timeline saves keep edits film-only.
    - `buildPage` builds film-only only while `shellCurrent` is true: a failed full build makes the next build full again, so a studio change is never hidden behind an old shell. Not automated, because it needs a broken studio source file during the test run. Checked by hand: with `app/start.ts` broken, a film edit still reported the app error; after the fix the next film edit was film-only again (390 ms).
  - Film-only builds run in one long-lived worker (`page-film-worker.mjs` spawns `page-build-cli.mjs --serve`, Node IPC, one build at a time). The worker is started after the first build so the first edit is warm, is killed with the studio (and exits on IPC disconnect if the studio is killed hard), is recycled above 512 MB RSS, and is restarted after every successful full build so it never runs older build code than the shell. `page-film.mjs`, `page-film-worker.mjs` and `page-build-cli.mjs` are tracked inputs of the page cache.
  - Full builds stay one-shot processes: in one process RSS grew ~150 MB per full build (808 → 1899 MB over 8) but only ~4 MB per film build (125 → 248 MB over 31).
- `app/picture/render.ts` `precompileFirstFrame`: `renderer.compileAsync` against the composer's input buffer before the first seek. Desktop only, like `scheduleShaderPrewarm`: `compile` walks hidden objects too and it is unmeasured on phones. Also unmeasured on a real-asset film with many hidden sets, where the first picture can wait up to its 5 s budget: measure before calling it a win there.
- `app/lite/playback.ts`: the 260 ms scrub gate and its 180 ms flush timer are gone.
  - One seek is in flight at a time, always to the newest target, and each `seeked` starts the next.
  - The timer used to restart a seek still in flight, which starves the picture on devices where a seek takes longer than 180 ms.
  - Do not add a time gate back. `test/lite-ui-dom.test.mjs` ("as soon as the last frame has landed") drags the real lite page in Chrome and fails on the old gate.

## Next levers, ranked (from research rounds R1 and R2, partly verified)

1. Hot-swap only the film scene instead of `location.reload()` (Motion Canvas / Remotion pattern). The reload (~1.1 s on real-starter) is now the largest cost of an edit.
   - Profile of a warm real-starter reload: DOM ready at 43 ms, but its assets (HDRI, cast GLB, UAL animation library) start only at ~212 ms, after module load and React mount; `getProgramParameter` (shader link wait) 123 ms; `texSubImage2D` 66 ms; the rest is idle waiting.
   - `film/edit` is a static import in ~15 app modules (`EDIT`), so swapping it needs a mutable holder first; `film/scene` is imported statically in `app/start.ts` only.
   - Starting the scene's asset fetches early does not help a warm reload (measured, rejected). On real-starter the assets (HDR, GLBs, UAL `.gltf`) start at ~430 ms and come from the HTTP cache. A/B with all six listed in `live-studio.preload` (`<link rel=preload as=fetch>`), 2 x 6 edits per arm interleaved: reload p50 1064/1055 ms without, 1096/1411 ms with. The reload is main-thread bound: a ~300 ms long task (scene build, `getProgramParameter` 140-216 ms, `texSubImage2D` ~65 ms) right before `__readyAt`. It may still help a first visit over a slow link, which is unmeasured.
   - On a film-only change, import the new scene chunk URL, dispose the old Draw and renderer, rebuild, then `precompileFirstFrame` + `seek(S.t)`. Fall back to a full reload on any doubt.
   - Needs the film in exactly one chunk with stable export names. Today Rolldown mangles the scene chunk's export names and can split the scene into two chunks.
   - Auto-swap versus the "new build" pill is a product call for the dev.
2. Debounce. A film edit is now ~300 ms from save to new page: ~120 ms debounce, ~90 ms build, the rest watcher latency and IPC. A leading-edge build would show a spurious error for editors that write in two steps, so keep the debounce unless that is solved.
3. Real-asset loading.
   - The UAL animation library is a 2.4 MB `.gltf` (JSON) whose `.bin` is fetched only after the JSON is parsed (213 → 514 ms on a warm reload). A `.glb`, or preloading the `.bin`, removes that wait. It lives in `packages/real-actor`, which is not in this branch.
   - Make draft copies at `bun run real-asset get` time: meshopt plus KTX2 or WebP via gltf-transform, and a 2K HDR or FastHDR.
   - Decode HDR in a worker; use `MeshoptDecoder.useWorkers`; call `renderer.initTexture` during `precompileFirstFrame`.
   - Unmeasured. Build a real-asset fixture first.
4. studio:lite scrubbing (the seek gate is done, see above).
   - Distinct frames per drag are now bounded by the keyframe interval (`render.mjs` draft 2 s, `lite-preview.mjs` 1 s). Denser keyframes (0.25-0.5 s) trade file size for scrub density.
   - A storyboard sprite shown while dragging would make scrubbing instant over Tailscale.
5. Static assets are downloaded twice on a browser's first visit.
   - `api.mjs` learns a file's `?v=` tag only when it first serves it, so the first page asks for `/mc/client_assets.zip` (no-cache) and the next page for `...zip?v=<size>-<mtime>` (immutable). Different URL, so the bytes come again: 5.8 MB on the fixture's first reload, about 0.1 MB after.
   - For a real-asset film this is every GLB, HDRI and texture, once per browser and phone. Measured on real-starter: the first reload after a first visit moves 8.2 MB (sky.hdr 1.3 MB br, rocks.glb 1.9 MB, cast GLB 3.4 MB, UAL `.gltf` + `.bin`); later reloads 0.14 MB.
   - After a studio restart the tags are unknown again, but the browser still holds both copies: the first load revalidates the unversioned URLs (304s), the next uses the cached versioned ones. So the double download is once per browser per asset version, which is low value on desktop localhost.
   - Fix idea: answer an unversioned GET (no Range, no matching If-None-Match) with a redirect to its `?v=` URL; the tag is one stat away. Many API tests request static files unversioned and expect 200, so update them deliberately. Persisting the learned tags across restarts is the smaller, weaker fix.
   - `/api/sound/process?bits=16` (169 KB) has no cache headers and is fetched on every reload.
6. Offline draft render costs ~308 ms per frame (`stage.offlineRender.msPerFrame`), about 9 minutes for a 60 s short. Not investigated yet.
7. Toolchain bumps to A/B (respect `bunfig.toml` minimumReleaseAge):
   - Rolldown 1.4 writes output in parallel and makes JS hooks cheaper.
   - Hono 4.13.23 has a security fix for paths behind `tailscale serve`.
   - V8 explicit compile hints (`//# allFunctionsCalledOnLoad`) on boot chunks, cold loads only.

## Known gaps of the shell/film split

- The first time a film imports a new shared module, the film-only build fails on purpose and falls back to a full build; Vite prints `✗ Build failed in N ms` for it. Harmless noise, the studio shows no error. Hiding it needs a logger that buffers and replays the line, judged not worth it (R6, Optional).
- First-load JS grew 30% (see Results). Used-name facades (export only what the film imports) would undo it, but they make every new imported name a full build.
- Unmeasured: an edit to the studio or a shared package (`film-stage`, `real-actor`) now runs a film build, the shell build and a worker restart. Only the film-edit path has A/B numbers (R7-1).
- Unmeasured: first load over a slow link. `composeFilmPage` puts about 30 modulepreload links (shared facades, film chunks) before the studio entry; all first-load numbers are from localhost (R7-1).
- A CommonJS module used by both the film and the studio runs as two copies, because CommonJS is bundled into the film. No current case (R7-2).
- `chunkImportMap` is experimental. A comment on vitejs/vite#23431 reports an unreproduced gap with duplicate chunk names, and the shell does emit same-named chunks (`shared-sky`). `importMapGuardPlugin` catches only import-map entries pointing at missing files, not a reused file name with new bytes under `immutable` caching (R7-1).

## Rejected or parked, with the reason

- A time budget around all of `precompileFirstFrame` (review R4-2): a timed-out `renderFrame` would leave `compileWarmPoseOnly` set while later frames render. Only the `compileAsync` part has the 5 s budget.

- Full Rust or Go rewrite, WebGPU, OffscreenCanvas, HTTP/2 in Bun, Bun.build instead of Vite: no measured bottleneck they remove; high risk.
- Rolldown `experimental.incrementalBuild` with watch mode: measured no gain. Maintainers say it re-scans changed modules but regenerates every output (rolldown#8704).
- Vite `experimental.bundledDev`: still experimental, needs Vite's dev server instead of Hono, forces `chunkImportMap` off, memory grows per edit (vite#23781).
- Persistent build worker for full builds: a warm full build is still ~2 s and RSS grows ~150 MB per build. It is used for film-only builds only (see Changes).
- Minify off: no gain. Caching the Tailwind CSS and the 2 workers between builds: at most 0.5-1.5 s, and lever 2 covers it.
- Versioning three loader URLs: already done globally. `app/core/boot.ts` patches `fetch` and `HTMLImageElement.src` with `?v=` tags.
- Multiple import maps: Chrome 133+ and Safari 18.4 only. OPFS or IndexedDB for decoded textures: the immutable HTTP cache plus draft copies made at download time do the same with less code.

## Gotchas found on the way

- `Bun.Image` truncates the aspect-ratio height (540x960 at width 144 gives 255 rows). Pass explicit, rounded dimensions.
- `bun fmt` reformats unrelated hunks in `app/start.ts` and `app/picture/render.ts`. Format only the lines you touch.
- `test/compare-video-probe-cache.test.mjs` mocks `node:child_process` with `mock.module`, and Bun runs every test file in one process. Tests that run after it and spawn git or ffmpeg (POST /api/notes runs `git describe`) can hang for 30 s. `doc-collab-isolation.test.mjs` leaks a `transport` mock the same way. A full-suite run under load gave 77 failures on base and 78 here, with the same set apart from two flaky `doc.test.mjs` cases and the new `note-thumb.test.ts`, which posts a note and hangs on that mock. Compare failure sets against base; never read a full-suite count alone.
- Run tests from the repo root. Some live-studio tests fail with "Module not found" when run from the package dir.
- `edit-loop.mjs` and the eval share one fixture folder, so both checkouts' builds pile up in its `_studio` (about 3000 files, 84 MB). Old files are cleared after an hour (`KEEP`).
- To see what the watcher reacts to, watch the film's `src/` and the page dir from a copy of `edit-loop.mjs`. Log `.page-build-*.json` (one per build) and `index.html` events with timestamps.
- The history test "restoring OpenFilm overlays reloads the live document's protection" already failed at 5f844968.
- `bun run lint` exits 1 on base and here with the same 103 oxlint warnings; `test-guard ratchet --check` already fails on base (contract, timeline-speed-ux, cli-mix, titles). Compare against base before blaming a change.
- Python patch scripts interpret `\0`, `\n` and `\t` meant for JS source as NUL, newline and tab bytes unless the string is raw. Check the result for NUL bytes, or edit with the Edit tool.
- Rolldown chunks have no `importedBindings`, and an html entry chunk is not the only `isEntry` chunk once facades are emitted: use `ctx.chunk` in `transformIndexHtml`.
