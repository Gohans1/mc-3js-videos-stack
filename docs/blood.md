# Blood in this repository

For whoever adds or changes a command, server or tool. The language itself is in `.claude/skills/blood/`. Films and everything that draws them stay TypeScript.

## Add a command

1. Make `blood/cmd/<area>/` with `package.blood` (`entry: "<area>.main"`). It becomes `dist/bin/<area>.exe`. One program per area, not per command.
2. Add a row to `routes()` in `blood/cmd/mc/routes.blood`: `Route { name: "voice:gen", program: "voice", lead: ["gen"] }`.
3. Point the `package.json` script at `dist/bin/mc.exe <name>`: the root one, and for a film command `templates/real-film/package.json` (`../../dist/bin/mc.exe <name>`) and `packages/live-studio/init.mjs`.
4. Run `mc blood build <area> mc`. Without `mc` in it, `mc` does not know the new route and says so.
5. Describe it in `packages/live-studio/help.mjs`, in `packages/live-studio/src/cli-catalog.ts` (its `target` and flags) and in the skills that need it.
6. Removing or renaming a command that films name in their `package.json` needs a row in `blood/cmd/films_commands/moved.blood` and in `docs/removed-names.md`.

There is no fallback from `mc` to a script: a command that is not in `routes()` runs through `bun run` alone.

**Which folder it runs in.** `mc` runs a command in the film around the caller when that film's `package.json` has a script of that name, and at the repository root otherwise. So a film command keeps its script in the film's `package.json`, and the root keeps its `wrong-place.mjs` line, which tells people to go into a film. Repository commands work from anywhere. Take the film with `film.need(given.film)`; take the root with `repo.root`, never from the current folder.

**The guard.** `dist/bin/guard.exe` (`blood/cmd/guard`), the hook of `.claude/settings.json`, refuses to cut the output of the film commands, whether `bun run` or `mc` starts them. It goes by the name, so a new command with one of those names is guarded too.

## Where code lives

| Folder | Holds |
| --- | --- |
| `blood/cmd/<area>/` | A program people or scripts start |
| `blood/lib/<name>/` | Code with two or more users in different packages |
| `packages/<package>/blood/<name>/`, `.claude/skills/<skill>/blood/<name>/` | Code only that package or skill uses |
| `packages/blood-studio/*` | Blood Studio, built by `mc blood studio` |

Package names are unique in the whole workspace, so a general word (`app`, `server`, `cli`, `catalog`) blocks everyone. Prefix it: `lite_server`. A new folder under `blood/` or a listed `blood` folder needs no change to `workspace.blood`.

## Build and test

On a fresh checkout run `.\mc.cmd blood setup`, then `.\mc.cmd blood build` (`./mc.cmd` in Bash; without the dot most shells do not find it). After that `dist\bin\mc.exe` is enough. It finds the compiler `workspace.blood` names in `E:\mc-webgpu\toolchain\blood-<version>`, or says how to get it, sets `LIB`, `INCLUDE` and `PATH` by itself, and runs the compiler below normal priority.

`mc` refuses a program whose source, or a library it uses, changed after the build: "built before the source changed", with the command to run.

| Command | Time here |
| --- | --- |
| `mc blood check`, nothing changed | 1 s |
| `mc blood check`, one library edited | 2-10 s |
| `mc blood test <package>` | 5-60 s after an edit; unchanged tests are not run again |
| `mc blood build <program>` | 6-20 s; 2-4 times that with less than 3 GB of free memory |
| `mc blood build <program> --dev` | 17 s the first time, 2 s after an edit; the program runs slower |
| first `check` of a new checkout | 30 s to 6 min |
| `mc blood studio` | 65 s when most of it is cached; 12 min for the web part and 12 min for the rest on a new checkout of a busy computer |

- `--timeout <seconds>` goes before the verb: `mc blood --timeout 3000 build`. Finished work stays cached, so run it again after a timeout.
- `check` always covers the whole workspace. A broken package stops everyone, so commit only what checks.
- This computer is shared. Set `BLOOD_JOBS=2`, run one heavy command at a time, and test one package at a time. `mc blood` itself waits until 3 GB of memory is free.
- `mc blood lint` names the package of each finding. Fix those in yours; leave the others to their owner.
- `mc ci` builds, checks and tests the Blood code before lint, typecheck and the JavaScript tests. It does not run `mc blood lint`, because Blood Studio still has findings: run that yourself.
- The `blood` in `Path` is another version and refuses this workspace. Use `mc blood <verb>`: every verb goes to the pinned compiler.
- `mc.cmd` downloads the packages of `package.lock` before it builds `mc`. After the cache was emptied, or when the compiler says "run blood pkg fetch", run `mc blood pkg fetch`; it needs Git and the network only for what is missing. `mc blood pkg` passes its words to the pinned compiler with the right cache.
- Compiled work lies in `E:\mc-webgpu\toolchain\cache`, one folder per checkout under `v1\ws` and packages for all checkouts under `v1\pkgs`. Deleting a checkout does not free its folder; the compiler removes the oldest work above 10 GB. A `.blood` folder in a checkout is left from 0.0.22: delete it.
- To move to another version: unpack it beside the old one, change `toolchain` in `workspace.blood`, run `mc blood pkg lock`, which pins the Git packages in `package.lock` to the same release, and replace `.claude/skills/blood` with the copy in its `share\blood\skill`.
- Pass folders to a bare `blood test`: a name can silently select nothing. `mc blood test` does that for you.
- `mc.exe` may be rebuilt while it runs.
- `package.lock` changes only when you add a dependency. Commit it.

## Shared libraries

| Need | Use |
| --- | --- |
| Options, words, `--film`, the exact messages of `cliArgs` | `args.read` once, then only `given.words`, `.has`, `.value`, `.values`; `args.number`, `args.second` |
| A command that reads its own words | `args.take_film`: answers `--help`, takes `--film` out and leaves the rest as typed |
| End a program: help, a wrong word, a file error, a closed pipe | `args.halted`, `args.io_failed` (see Main program) |
| The film folder a command works on | `film.need`; it warns of human edits Studio protected, as `needFilm` does. `film.need_quiet` where that warning would be noise |
| The repository root | `repo.root` |
| Write a file that others read or watch | `files.write` (whole or not at all, retries while Windows holds the target) |
| Take turns on a file with JavaScript tools | `files.with_lock` (same lock files as `safe-fs.mjs`) |
| Use the GPU | `gpu_lock.with_gpu` (same queue as `gpu-lock.mjs`). It reads `LIVE_GPU_LOCK_TIMEOUT_MS` and `LIVE_GPU_MIN_FREE_VRAM_MB` itself; a value in `Ask` wins over them |
| Start a program with this program's input and output | `proc.run(proc.inherit(program, args))`: Ctrl-C reaches it, it ends when this program does, and what it detached on purpose lives on |
| Read a program's output | `proc.inherit`, then `cmd.stdout = .Capture` and `std.sys.Process.run_status(cmd)` |
| Free memory, CPU use, whether a process lives | `proc.free_mb`, `proc.usage`, `proc.alive` |
| Heavy work that must not slow the computer | `proc.step_back` before starting it |
| The areas of a finished place (`film-worlds`) and the best camera on each | `worlds.areas`, `worlds.best_view` |
| JSON files that must stay byte-equal | `js.stringify(x, 2)`, `js.compact` (timeline files) |
| Read loose JSON | `js.json.get`, `.str`, `.number`, `.whole` |
| Numbers, dates and text as JavaScript prints them | `js.number`, `js.iso`, `js.text.length`, `.take`, `.pad_end` |
| Windows paths, as `node:path` has them | `js.path.absolute`, `.resolve`, `.join`, `.parent`, `.name`, `.relative`; `.posix` for printing |

Signatures: `blood map --sig --all args` (any namespace, `std.Vec` and `std.sys.Fs` too). Look there and in the first-party packages (`image`, `audio`, `flac`, `zip`, `bsqlite`, `http`, `svg`, `xml`, `yaml`, `watch`, `ui` and more, in `E:\mc-webgpu\ref\blood\pkg`) before writing your own.

Add a library when a second package needs it, not before.

## From JavaScript

| JavaScript | Blood |
| --- | --- |
| `process.exit(2)` deep inside | `fail args.wrong("no film x")`; only `main` reports and returns the code |
| `try { } catch { }` around a file read | `files.read(path) ?? ""`; the reason for ignoring the failure must be true |
| `JSON.parse(text).a?.b` | a `@derive(std.Json)` struct when the shape is known, else `js.json.get` |
| `undefined` left out by `JSON.stringify` | `@std.Json(omit_empty: true) name: Option<str>` |
| `camelCase` key | `@std.Json(rename: "queuedAt") queued_at: i64` |
| object used as a dictionary | `Map<str, T>`: keeps insertion order. JavaScript moves whole-number keys to the front; `js.stringify` does the same |
| `s.length`, `s.slice(0, n)` | `js.text.length`, `js.text.take`. `s.len()` counts bytes |
| `` `${x}` `` with a float | `"${js.number(x)}"`: plain `$x` prints `1.0` |
| `Array.sort()` | `.sort()` sorts by bytes. Same order for ASCII; differs from JavaScript above U+FFFF |
| `localeCompare` | Nothing equal. Check what the list holds; ASCII lower case sorts the same |
| `path.resolve(x)`, `path.resolve(dir, x)` | `js.path.absolute(x)`, `js.path.resolve(dir, x)`. `js.path.join` is `path.join`: an absolute `x` does not start over |
| `spawn` with `stdio: "inherit"` | `proc.run`, not `std.sys.Process.run_status`: killing this program would leave the child running |
| `Promise.all` | `std.tasks` in a function; `provide { std.tasks.PoolTasks }` in `main` |
| `setInterval` watching something | a loop with `std.sys.Clock`, so a test can use `std.sys.Clock.Test` |
| module state (`let cache`) | a value passed in, or a service layer with `std.sync.Shared` |

## From Python

- `argparse` prints its own help. Keep it as text and compare: `args.read` prints the shared messages, not argparse's.
- `round()` rounds halves to even, and `json.dumps` writes `1.0`, a space after `:` and `,`, and escapes non-ASCII text. Write a small encoder for files that must stay equal; `js.stringify` is not one.
- numpy: loops over `Vec<f32>` or `[f32]`. Compare results with a tolerance the Python test already had, not a wider one.
- Of scipy the repository uses `lfilter`, `oaconvolve`, `ndimage.label` and `binary_dilation` (sound) and a least-squares solver (camera). Each is a page of code.
- Of librosa it uses `load` and `beat_track`; of OpenCV corners, pyramidal optical flow, RANSAC, `solvePnP`, Sobel, Canny and colour conversion. No model file is involved, so these move.
- `scenedetect` is only started as a program. Start it from Blood.
- `bpy`, PyTorch and transformers stay in Python. Cut the script to the calls that need them, pass JSON on stdin and stdout, and do the rest in Blood.

## Main program

`blood/cmd/hello/package.blood`:

```blood
/// `mc hello`: greets.
Package {
    name: "hello"
    entry: "hello.main"
    deps: [
        Dep { name: "args", source: .Path { path: "../../lib/args" } },
    ]
}
```

A dependency on `proc` or `gpu_lock` also needs `allow_ffi: true`. `blood/cmd/hello/main.blood`:

```blood
/// `mc hello <name>`.
namespace hello

const HELP: str = """
    Say hello.
      mc hello <name>
    """

priv fn run(argv: Vec<str>) -> str needs { std.sys.Fs, std.sys.Process } fails { args.Halt } {
    let given = args.read(args.Rules { help: HELP, options: ["--loud"], words: .Some(1) }, argv)?
    let .Some(name) = given.words.get_view(0) else { fail args.wrong("who?") }
    "Hello $name${if given.has("--loud") { "!" } else { "" }}\n"
}

pub fn main() -> u8 needs { std.sys.Env, std.sys.Fs, std.sys.Process, std.sys.Stdio } {
    try {
        std.sys.Stdio.write_out(run(std.os.args())?)?
        0
    } catch {
        args.Halt { code, out, err } => args.halted(code, out, err),
        std.sys.IoError { kind, path } => args.io_failed(kind, path),
    }
}
```

- `run` returns its text, so tests call it without a process.
- Keep the two `catch` lines as they are. They print every error, and a reader that went away (`mc hello x | head -1`) is no failure.
- A command that works on a film turns the film's failure into its own: `let dir = try { film.need(given.film)? } catch { film.Stop { code, message } => fail args.Halt { code, err: "$message\n" } }`. `run` then needs `std.sys.Env` and `std.sys.Stdio` too.
- A long job writes as it goes. Give it `std.sys.Stdio` and test with `std.sys.Stdio.Null`.
- A program that calls Windows itself (`proc.free_mb`, `gpu_lock`) wraps the body of `main` in `provide { proc.Kernel } { .. }`: `main` may not name it in `needs`.

## Tests

- Tests sit in `<name>_tests.blood` beside the code, or as `test "…" { }` below it.
- Pure file code: `provide { std.sys.MemFs } { .. }`. Real files and programs: `provide { std.sys.Host }` with `std.r#test.TempDir.with_prefix("mc-films-x-")?` and `defer dir.close_quiet()`.
- A fake clock with real files needs your own `bundle`; see `blood/lib/gpu_lock/gpu_lock_tests.blood`.
- While JavaScript still reads or writes the same file, one test runs the JavaScript side through `bun -e` and checks both directions; see `blood/lib/files/lock_tests.blood`. Delete it with the last JavaScript user.
- A test may take 30 s. Lint refuses sleeping in one.

## Traps

- `main` in `package.blood` is `"<name>.main"`, not `"<name>"`: the short form fails after minutes.
- `std.path` is POSIX even on Windows. Use `js.path` for paths of this machine.
- `std.sys.Fs.resolve(".")` is the current folder. `std.sys.cwd()` needs a foreign-code permission.
- `$` in any string starts a value; write `$$`. A `"""` string has no line end after its last line: add `\n` where the output needs one (`args.read` does that for `--help`).
- A slice of a string that is returned or stored needs `.clone()`.
- `x ?? y` lends from `x`: write `x.clone() ?? y` when the result is kept.
- A `const` list is an array without `contains`. Use a function that returns `Vec<str>`.
- `priv fn T.name` is only for its own file; from another file it "does not exist".
- `loop` and `test` are keywords: write `std.r#test.TempDir`.
- A closure that can fail is refused in a function that `needs { std.tasks.Tasks }`. Put `@inline` on that function, as `gpu_lock.with_gpu` does; `defer` in it still runs when the closure fails.
- `std.sys.write_text` leaves a temporary name that running Studios notice. Use `files.write`.
