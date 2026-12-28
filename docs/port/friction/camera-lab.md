# Blood friction: camera-lab

Blood 0.0.23 (#5451f8f8), Windows 11, `BLOOD_JOBS=1` in quiet hours. Newest last.

## 1. `@derive(Copy)` is refused on a struct with a `str`, `Vec`, `Map` or `Option` field

- Code: `@derive(Copy) struct SkyPreset { id: str, ... }`.
- Output: rejected; `Copy` needs every field to be `Copy`.
- Expected: the error names the offending field, or `Copy` is simply not offered for such structs.
- Did instead: dropped `Copy` from every struct holding text or a collection and cloned at call sites.

## 2. `@std.Json(omit_empty: true)` rejects a `bool` field

- Code: `@std.Json(omit_empty: true) supports_cutaway: bool`.
- Output: rejected; `omit_empty` only applies to optional/collection fields.
- Expected: the error says which field types `omit_empty` accepts.
- Did instead: `Option<bool> = .None` with `omit_empty: true`.

## 3. `js.stringify` fails `std.json.Bad` instead of returning `Result`

- Code: `js.stringify(value, 0)` used as a plain `str`.
- Output: `fails { std.json.Bad }` propagated to every caller.
- Expected: a documented failure set on the signature, or a `Result` return.
- Did instead: `lab.json_pretty<T>` / `lab.json_compact<T>` helpers wrapping `try { js.stringify(...)? } catch { _ => "" }`.

## 4. `std.json.Value.parse` fails `Bad` and `std.json.Cursor.opt_str` returns `Option<str>` that fails `Bad`

- Code: `let v = std.json.Value.parse(text)` and `cursor.opt_str(key)` outside a `try`.
- Output: `fails` not declared on the calling function.
- Expected: the signature in the docs matches the failure set.
- Did instead: wrapped both in `try { ... ? } catch { ... }` / `??`.

## 5. `std.bytes.to_str` fails `Malformed` rather than returning `Option<str>`

- Code: `std.bytes.to_str(bytes)` treated as `Option`.
- Output: `fails { std.Malformed }`.
- Expected: the docs say it fails; the porting guide listed it as an Option.
- Did instead: `try { std.bytes.to_str(bytes)? } catch { _ => "" }`.

## 6. `std.sys.Fs.exists` fails `IoError` rather than returning `Option<bool>`

- Code: `if std.sys.Fs.exists(path) { ... }`.
- Output: `fails { std.sys.IoError }` not declared.
- Expected: a `bool` return or an Option; the guide said Option.
- Did instead: `try { std.sys.Fs.exists(path)? } catch { _ => false }` in a helper.

## 7. `assert x is .Some(y)` bindings are scoped to that assert expression only

- Code: `assert value is .Some(v); use(v)`.
- Output: `v` unknown on the next line.
- Expected: the binding lives for the rest of the block, as `if x is .Some(v)` does.
- Did instead: `let .Some(v) = value.clone() else { assert false; return }`.

## 8. `fails { ... }` must follow `needs { ... }`

- Code: `pub fn f() -> () fails { args.Halt } needs { std.sys.Fs } { ... }`.
- Output: parse error at `needs`.
- Expected: either order accepted, or the guide shows the order.
- Did instead: `needs { ... } fails { ... }`.

## 9. `Vec` and `std.json.Value` have no `.to_owned()`

- Code: `value.to_owned()` on a `Value` or `Vec<str>`.
- Output: no such method.
- Expected: `.clone()` is the only copy; the guide mentioned `to_owned`.
- Did instead: `.clone()`.

## 10. Indexing a `Vec` borrows, so a view field built from `xs[i]` escapes

- Code: `v.text(xs[i])` or `Some(xs[i + 1])` inside a builder.
- Output: borrow escapes the temporary / cannot move out of index.
- Expected: the error names the clone to add.
- Did instead: `.clone()` at every index use.

## 11. `std.sys.Env.var_non_empty` does not exist

- Code: `std.sys.Env.var_non_empty("PORT")`.
- Output: unknown function.
- Expected: the guide named it.
- Did instead: `std.sys.Env.var("PORT") ?? ""`.

## 12. `http.TlsNone` is not a `std.sys.TlsRoots` layer

- Code: `provide { http.TlsNone, http.DnsLookup } { http.WsConn.connect(...) }`.
- Output: missing `std.sys.TlsRoots` and `http.HostLookup`.
- Expected: the WebSocket client docs show the layers to provide.
- Did instead: `provide { std.sys.TlsRoots.Empty, http.DnsLookup }` with `std.sys.Dns` in the caller's needs.

## 13. `std.sys.IoChild.try_wait()` returns `Result<Option<Exit>, IoError>`

- Code: `if child.try_wait() is .Some(_) { ... }`.
- Output: type mismatch: `Result` is not an `Option`.
- Expected: the signature in the docs.
- Did instead: `let st = child.try_wait() catch { _ => .None }; if st is .Some(_) { ... }`.

## 14. `image.webp_encode` takes an `Image` view, not `.view_of()`

- Code: `image.webp_encode(resized.view_of())`.
- Output: type mismatch.
- Expected: the docs say `view Image`; passing the `Image` itself works.
- Did instead: `image.webp_encode(resized)`.

## 15. `std.sys.Stdio.eprintln` returns `()`, not a `Result`

- Code: `std.sys.Stdio.eprintln(line)?`.
- Output: `?` on a non-Result.
- Expected: the docs say it returns `()`.
- Did instead: dropped the `?`.

## 16. `std.sys.Stdio.write_out` fails `IoError`

- Code: `std.sys.Stdio.write_out(text)` in a function whose `fails` is only `args.Halt`.
- Output: `fails { std.sys.IoError }` not declared.
- Expected: the signature in the docs.
- Did instead: added `std.sys.IoError` to the function's `fails`.

## 17. Duplicate top-level function names across files in one namespace are rejected

- Code: `fn path_exists` in two files of namespace `camera_lab`.
- Output: duplicate definition.
- Expected: the error names both files.
- Did instead: renamed to `thumb_path_exists`, `run_serve`, `run_build`, etc.

## 18. `??` is right-associative, so `a ?? b ?? c` chains differently than expected

- Code: `sky_preset(id) ?? sky_preset(other) ?? SkyPreset{}`.
- Output: type error on the middle operand.
- Expected: left-associative or a clearer error.
- Did instead: `require_preset` / `require_asset` / `require_dance` / `require_sky` helpers.

## 19. `Map.new()` passed to a `mut` parameter needs a local binding

- Code: `collect_exports("", entry, Map.new(), mut found)`.
- Output: rejected; cannot take `mut` of a temporary.
- Expected: the error says to bind it first.
- Did instead: `let visited: Map<str, bool> = Map.new()`.

## 20. `for x in xs` borrows, so returning or storing an element needs `.clone()`

- Code: `out.push(x)` inside `for x in xs`.
- Output: cannot move out of borrowed element.
- Expected: the error names the clone.
- Did instead: `.clone()`.

## 21. `tools.read` truncates a file at 50 KB

- Code: reading `packages/camera-lab/blood/app/view.blood` (~53 KB).
- Output: content cut at 50 KB with no marker in the body; the tail was missing.
- Expected: a clear truncation notice or a larger cap.
- Did instead: edited the file with a `bun` script using `fs.readFileSync`.

## 22. Light job limit (5 min) and low-memory stop kill a cold `blood test` of the camera-lab app

- Command: `blood test packages/camera-lab/blood/app` via `job.ps1 -Kind light -Minutes 5`.
- Output: `job: stopped, memory is low` at 230.8 s (exit 75) and `job: stopped, over 5 min` at 301.4 s (exit 124), with `BLOOD_JOBS=1`.
- Expected: a check/test of one package finishes inside the quiet-hours budget, or the job runner reports the compile progress.
- Did instead: ran `blood check` in light jobs and deferred `blood test` / `mc blood build` to the heavy queue after 18:00.

## 23. Heavy queue stale ticket: a live PID that is not `heavy.ps1` blocks the queue

- Code: `E:/mc-webgpu/scratch/owner/heavy.ps1` left a ticket whose PID was reused by another process.
- Output: `Test-First` treated the ticket as a waiter and the queue never started.
- Expected: the ticket check verifies the PID command line contains `heavy.ps1`.
- Did instead: checked the command line and removed the stale ticket.

## 24. `ui` has no absolute positioning (not a gap: corrected 2026-12-27)

- Wanted: guides and names inside each camera's own rectangle.
- What works: a full-size `stack` with `pad: Insets { left: x, top: y, specified: true }` around a box of fixed size, and lines on `v.canvas_static`. No issue needed.

## 25. `ui` has no double-click event (not a gap: corrected 2026-12-27)

- `v.on_input` gives `InputKind.Down { clicks }`, the presses within 400 ms. No issue needed.

## 26. `image.webp_encode` has no quality parameter

- Code: `image.webp_encode(resized)` in `render_thumbs.blood`.
- Output: lossless WebP only; the old `sharp` call used `quality: 82`.
- Expected: a quality option for lossy WebP.
- Did instead: the browser that draws the picture also shrinks and encodes it: `canvas.toDataURL('image/webp', 0.82)`.

## 27. No process-tree kill in `std.sys`

- Code: `child.abort()` after `render_all` in `render_thumbs.blood`.
- Output: `IoChild.abort` kills the spawned Chrome process; the old script used `kill-process-raw` `killProcessTree` and `attachChildToKillOnExit`.
- Expected: a tree-kill helper or documented `abort` semantics.
- Did instead: `child.abort()`; Chrome child processes exit with the browser process, and the temp profile is removed.

## 28. The `ui.web` host never passes arrow keys, Home, End or Page keys to a focused control

- Code: `v.on_key(.Left, ..)` on a draggable node, or any `ui.kit.slider`, which binds arrows, Page keys, Home and End itself.
- Output: `keyCode` in `js/host.js` answers 13, 27 or the character, and 0 for every other named key, so `onKeyDown` returns before `send`. A slider in a web page cannot be moved with the keyboard, though the scene has the bindings and `HOST_KEY_*` codes for them.
- Expected: focused controls get the keys they bind.
- Did instead: `boot.js` listens first and sends the codes 63232 to 63235, 63273 and 63275 itself.

## 29. A web page cannot learn how wide a text is

- Code: `v.measure_text(text, font)` in an app shown by `ui.web`.
- Output: always the fallback, a fixed width per letter. "All" comes out 10 points too wide, "Cam" too narrow, and its last letter is cut off.
- Expected: the host measures with its canvas, as the native hosts do, or the documentation says that `ui.web` cannot.
- Did instead: the page measures every letter in four faces with `measureText` and sends the widths to the app before the first draw.

## 30. A light translucent shape over the empty part of a web page is far too bright

- Code: a one-point line in white at alpha 0.34 on a canvas with nothing under it, with WebGPU on.
- Output: over a picture behind the canvas the line is almost pure white. The Canvas 2D path of the same host draws it as CSS would.
- Cause: the canvas view is `*-srgb`, so `ink * alpha` is kept in linear light and stored encoded, and the browser then adds it as if it had been mixed in sRGB. Dark shapes are hardly affected.
- Expected: the same picture on both paths, equal to CSS.
- Did instead: colours over a known ground are mixed in the app; over the empty canvas the ink is made darker beforehand.

## 31. A button that is a container with a picture has no name in a web page

- Code: `v.row(..)` with `v.on_click` and `v.describe(0u8, "Collapse Sidebar")`, holding only a drawn sign.
- Output: `<button aria-label="" aria-description="Collapse Sidebar">`. Screen readers and test tools find a nameless button. With a word inside it stays nameless too, because a described button does not take its name from its text.
- Expected: a way to name a clickable container, or the described value used as the name where there is none.
- Did instead: a small patch of `host.js` that uses the value as the name.

## 32. `ui.web` draws no icons and no triangles, and says nothing

- Code: `v.icon("play.fill")`, or a filled triangle on a canvas.
- Output: nothing is drawn, no message.
- Expected: a line in the console once, or a note in the documentation of `ui.web`.
- Did instead: signs drawn as strokes (`signs` on the branch `keep/camera-lab-app`).

## 33. A page that forgets `ui.wgsl` silently gets the slower renderer

- Code: a page made of the `js` files of `ui.web` and the wasm file.
- Output: the host falls back to Canvas 2D; the reason is only in the hidden `#renderer` text.
- Expected: `ui.wgsl` is among the files of the `ui.web` package, or the missing file is named in the console.
- Did instead: the page build copies it from the `ui` package.
