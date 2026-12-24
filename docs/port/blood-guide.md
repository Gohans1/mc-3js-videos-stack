# Porting to Blood here

For a worker moving TypeScript, `.mjs` or Python of this repository to Blood 0.0.22. The language itself is in `.claude/skills/blood/`. Compiler problems and their workarounds are in `friction/blood-core.md`.

## One command to move, step by step

1. `mc ledger list --category <yours> --state todo` prints your files.
2. Run the old command from `E:\mc-webgpu\repo` and keep its output for `--help`, a wrong flag, a wrong word, `--json`, an empty result and a real result.
3. Make `blood/cmd/<area>/` with `package.blood` (`entry: "<area>.main"`). It becomes `dist/bin/<area>.exe`. One program per area, not per command.
4. Add a row to `routes()` in `blood/cmd/mc/routes.blood`: `Route { name: "voice:gen", program: "voice", lead: ["gen"] }`. Point the `package.json` script at `dist/bin/mc.exe voice:gen`.
5. Compare stdout, stderr and exit code byte by byte with the old command.
6. In the same commit delete the old file, its `.d.mts` and its ported test, and run `mc ledger sync`. If something else still imports the old file, leave it, and note who in the ledger row.

A command that is not in `routes()` yet still runs through `bun run`. There is no fallback from `mc` to an old script.

## Where code lives

| Folder | Holds |
| --- | --- |
| `blood/cmd/<area>/` | A program people or scripts start |
| `blood/lib/<name>/` | Code with two or more users in different packages |
| `packages/<package>/blood/<name>/`, `.claude/skills/<skill>/blood/<name>/` | Code only that package or skill uses |
| `packages/blood-studio/*` | Blood Studio, built by `mc blood studio` |

Package names are unique in the whole workspace, so a general word (`app`, `server`, `cli`, `catalog`) blocks everyone. Prefix it: `lite_server`. A new folder under `blood/` or a listed `blood` folder needs no change to `workspace.blood`.

## Build and test

On a fresh checkout run `mc.cmd blood setup`, then `mc.cmd blood build`. After that `dist\bin\mc.exe` is enough. It sets `LIB`, `INCLUDE` and `PATH` by itself.

| Command | Time here |
| --- | --- |
| `mc blood check`, nothing changed | 1 s |
| `mc blood check`, one library edited | 2-10 s |
| `mc blood test <package>` | 5-60 s after an edit; unchanged tests are not run again |
| `mc blood build <program>` | 6-20 s; 2-4 times that with less than 3 GB of free memory |
| `mc blood build <program> --dev` | 17 s the first time, 2 s after an edit; the program runs slower |
| first `check` of a new checkout | 30 s to 6 min |
| `mc blood studio` | 65 s |

- `--timeout <seconds>` goes before the verb: `mc blood --timeout 3000 build`. Finished work stays cached, so run it again after a timeout.
- `check` always covers the whole workspace. A broken package stops everyone, so commit only what checks.
- The store in `.blood` grows to several hundred MB. It can be deleted at any time.
- Pass folders to a bare `blood test`: a name can silently select nothing. `mc blood test` does that for you.
- `mc.exe` may be rebuilt while it runs.
- `package.lock` changes only when you add a dependency. Commit it.

## Shared libraries

| Need | Use |
| --- | --- |
| Options, words, `--film`, the exact messages of `cliArgs` | `args.read`, `args.take_film`, `args.number`, `args.second`, `Halt.report` |
| The film folder a command works on | `film.need` |
| The repository root | `repo.root` |
| Write a file that others read or watch | `files.write` (whole or not at all, retries while Windows holds the target) |
| Take turns on a file with JavaScript tools | `files.with_lock` (same lock files as `safe-fs.mjs`) |
| Use the GPU | `gpu_lock.with_gpu` (same queue as `gpu-lock.mjs`) |
| Start a program with this program's input and output | `proc.inherit`, `proc.exit_code` |
| Read a program's output | `proc.inherit`, then `cmd.stdout = .Capture` and `std.sys.Process.run_status(cmd)` |
| Free memory, CPU use, whether a process lives | `proc.free_mb`, `proc.usage`, `proc.alive` |
| JSON files that must stay byte-equal | `js.stringify(x, 2)`, `js.compact` (timeline files) |
| Read loose JSON | `js.json.get`, `.str`, `.number`, `.whole` |
| Numbers, dates and text as JavaScript prints them | `js.number`, `js.iso`, `js.text.length`, `.take`, `.pad_end` |
| Windows paths | `js.path.join`, `.parent`, `.name`, `.relative`, `.posix` |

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
| `path.resolve(x)` | `js.path.join(cwd, x)` |
| `spawn` with `stdio: "inherit"` | `proc.inherit`. A program that gets a time limit (`cmd.timeout_ns`) also dies with this one |
| `Promise.all` | `std.tasks` in a function; `provide { std.tasks.PoolTasks }` in `main` |
| `setInterval` watching something | a loop with `std.sys.Clock`, so a test can use `std.sys.Clock.Test` |
| module state (`let cache`) | a value passed in, or a service layer with `std.sync.Shared` |

## From Python

- `argparse` prints its own help. Keep it as text and compare: `args.read` prints the shared messages, not argparse's.
- `round()` rounds halves to even, and `json.dumps` writes `1.0`, a space after `:` and `,`, and escapes non-ASCII text. Write a small encoder for files that must stay equal; `js.stringify` is not one.
- numpy: loops over `Vec<f32>` or `[f32]`. Compare results with a tolerance taken from the old test, not a new one.
- Of scipy the repository uses `lfilter`, `oaconvolve`, `ndimage.label` and `binary_dilation` (sound) and a least-squares solver (camera). Each is a page of code.
- Of librosa it uses `load` and `beat_track`; of OpenCV corners, pyramidal optical flow, RANSAC, `solvePnP`, Sobel, Canny and colour conversion. No model file is involved, so these move.
- `scenedetect` is only started as a program. Start it from Blood.
- `bpy`, PyTorch and transformers stay in Python. Cut the script to the calls that need them, pass JSON on stdin and stdout, and do the rest in Blood.

## Main program

```blood
/// `mc hello <name>`.
namespace hello

const HELP: str = """
    Say hello.
      mc hello <name>
    """

priv fn run(argv: Vec<str>) -> str needs { std.sys.Fs, std.sys.Process } fails { args.Halt } {
    let given = args.read(args.Rules { help: HELP, options: ["--loud"], words: .Some(1) }, argv)?
    let .Some(name) = given.words(["--loud"], []).get_cloned(0) else { fail args.wrong("who?") }
    "Hello $name${if given.has("--loud") { "!" } else { "" }}\n"
}

pub fn main() -> u8 needs { std.sys.Env, std.sys.Fs, std.sys.Process, std.sys.Stdio } {
    try {
        std.sys.Stdio.write_out(run(std.os.args())?)?
        0
    } catch {
        args.Halt { code, out, err } => args.Halt { code, out: out.clone(), err: err.clone() }.report(),
        std.sys.IoError { .. } => 1,
    }
}
```

- `run` returns its text, so tests call it without a process.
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
- `std.path` is POSIX even on Windows. Use `js.path`.
- `std.sys.Fs.resolve(".")` is the current folder. `std.sys.cwd()` needs a foreign-code permission.
- `$` in any string starts a value; write `$$`. A `"""` string keeps its last line end.
- A slice of a string that is returned or stored needs `.clone()`.
- `x ?? y` lends from `x`: write `x.clone() ?? y` when the result is kept.
- A `const` list is an array without `contains`. Use a function that returns `Vec<str>`.
- `priv fn T.name` is only for its own file; from another file it "does not exist".
- `loop` and `test` are keywords: write `std.r#test.TempDir`.
- A closure that can fail is refused in a function that `needs { std.tasks.Tasks }`. Return a `Result` from the closure.
- Folder names up to 225 characters worked with the compiler. The old 260-character note was about another tool.
- `std.sys.write_text` leaves a temporary name that running Studios notice. Use `files.write`.

## Ledger

`mc ledger` fails when a file has no row or a row has no file, and prints what is left. Each category has its own file in `docs/port/ledger`, so workers do not collide.

- `mc ledger set <path> --as ts-host --note "<what blocks it>"` changes or adds a row. A folder changes every row in it.
- `mc ledger set <path> --state done` when a file that stays (`webgpu`, `ts-host`, `keep`, `docs`) is finished and checked. A `blood` row never becomes `done` on an old file: delete the file and run `mc ledger sync`.
- The first dispositions were made by reading imports and content in bulk, not every line. If a file says otherwise, change its row.

## Measured on the two commands moved first

| Command | Before | After |
| --- | --- | --- |
| `skills` (reads files), 97 cases | 126 ms | 17 ms, all identical |
| `ci` (starts three programs), 14 cases | 340-559 ms | 106-291 ms, identical but for Bun's own times |
