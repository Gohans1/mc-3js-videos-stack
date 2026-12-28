# Friction: scripts-sound

## 1. A checkout with an older `mc.exe` loses its turn in the queue

`./mc.cmd blood pkg lock` answered `error: unrecognized subcommand 'pkg'` although `blood/cmd/mc/tool.blood` has the verb: `dist/bin/mc.exe` was a copy of an earlier build. The turn in the heavy queue (35 minutes of waiting) was gone after one second. The missing lock row itself is in `scripts-assets.md`, 4.

Did instead: `dist/bin/mc.exe blood pkg --help` before queueing, and an `mc.exe` that knows the verb.

## 2. A helper closure cannot have a name

```blood
let g = { x: f64 => py.general(x) }
"${g(a)} to ${g(b)}"
```

A closure exists only as an argument of a call (`second_class_closure`; `docs/blood-style.md`: "never store a capturing closure in a local or field"). Found by reading the guide after 97 of them were written, for the first compile was still waiting. A closure without captures and failures may be stored where the type is written: `let g: fn(f64) -> str = { x => .. }`.

Did instead: a `priv fn` that takes what the closure would have captured.

## 3. A catch arm for one type looks like a binding with a type

```blood
try { load(path)? } catch { f: std.sys.IoError => none(f), _ => stop() }
```

The first compile answered about 40 of these with a parse error, one per file, so the next mistake in a file stayed hidden. An arm names the type and takes its fields: `std.sys.IoError { kind, path } => ..`. Only the last arm may bind the whole fault (`f => ..`), and then `f` is the one type that is left. The same run refused four other forms that read naturally: a trailing closure in the head of an `if` (`if xs.any { x => .. } {`; write `.any({ x => .. })`), the slice pattern `let [x, y] = r`, `||=`, and `'$$'` for the character (`'$'`; the doubled form is for strings only).

Did instead: a small script over the catch arms, the rest by hand.

Issue (27 December 2026): a comment on anomalyco/blood#8313, `blood-issues/typed-error-binding.md`.

## 4. The type check names one mistake per function

After the names loaded, `mc blood check` listed 289 errors, about one for each function that has any; the next mistake of a function shows only in the next round, 30 to 110 seconds of checking behind a queue of up to 90 minutes. What cost most, in the order of how often it came:

- `Vec.pop`, `Map.get` and `json.Value.get` fail instead of returning an `Option`: `try_pop()`, `Map.lookup`.
- `Map.insert` takes its key: a borrowed key is refused, `m.insert(k.clone(), v)`.
- `try f()` over two failure types is no `Result`; with the type written it becomes an `Option`: `let x: Option<T> = try f()`.
- `[x; N].contains(..)` does not exist, `Vec.contains` does: `.any({ s => s == x })`.
- `priv fn Type.f` is seen in its file only, a plain `priv fn` in its whole namespace.

Did instead: one script that lists the errors by rule, one written fix per rule applied to all files, not only where it was reported.

## 5. `std.sys.which` with `.BinaryOnly` skips `.cmd` scripts on Windows

`std.sys.which("earshot", .BinaryOnly)` returned `None` for an `earshot.cmd` on PATH, while Python's `shutil.which` finds it through `PATHEXT`. The old `get_sfx.py` therefore offered `earshot rank` where the Blood port said earshot was not on PATH. `.AllowScripts` matches the old behaviour (and still rejects NTFS ADS and relative PATH entries).

Did instead: `.AllowScripts` for the earshot lookup; `.BinaryOnly` stays for ffmpeg.

## 6. A worker reaching `std.sys.Env` through a helper is refused at the caller

`all { f.saved(links[0]), ... }` failed with `worker_violation: the worker reaches an extern service not declared shareable` pointing at `sound.main`, because `Freesound.saved` needed `std.sys.Env` for `temp_dir()`. `std.sys.Env` is not shareable, so the worker cannot forward it even though the helper only reads `TEMP`.

Did instead: compute `preview_folder()` once outside `all` and pass the folder into a `saved_in` helper that needs no `Env`.

Issue (27 December 2026): anomalyco/blood#1734, open.

## 7. `BorrowedDef` lowering error on `vec[k] ?? default` and on `vec[k]` passed to `all`

`got[k] ?? "no preview"` and `all { f.saved_in(links[0], ...) }` failed in lowering with `unsupported ownership: BIR ownership rule BorrowedDef: borrowed register defined by a non-borrowing op`. The index expression is a borrowed register, and `??` or a worker capture needs an owned value.

Did instead: `let preview = got.get_cloned(k) ?? Option<str>.None` and `let (l0, l1, l2) = (links.get_cloned(0) ?? ..., ...)`, then pass `l0.clone()` into `all`.

Issue (27 December 2026): anomalyco/blood#787, open; still so in 0.0.25. Shorter way around: `got[k].clone() ?? "none"`.
