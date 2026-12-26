# Porting to Blood here

For a worker moving TypeScript, `.mjs` or Python of this repository to Blood 0.0.22. The language itself is in `.claude/skills/blood/`. Compiler problems and their workarounds are in `friction/blood-core.md`.

## One command to move, step by step

1. `mc ledger list --category <yours> --state todo` prints your files.
2. Write a cases file: one line per case with the words after the command. Cover `--help`, a wrong flag, a wrong word, `--json`, an empty result and a real result. A line is plain words, or a JSON list when a word holds a space.
3. Make `blood/cmd/<area>/` with `package.blood` (`entry: "<area>.main"`). It becomes `dist/bin/<area>.exe`. One program per area, not per command.
4. Add a row to `routes()` in `blood/cmd/mc/routes.blood`: `Route { name: "voice:gen", program: "voice", lead: ["gen"] }`.
5. Point every `package.json` script of the command at `dist/bin/mc.exe <name>`: the root one, and for a film command `templates/real-film/package.json` (`../../dist/bin/mc.exe <name>`). `git grep <old file>` finds the rest: `packages/live-studio/init.mjs` and test fixtures write film scripts too.
6. Run `mc blood build <area> mc`. Without `mc` in it, `mc` does not know the new route and says so.
7. Run `mc parity --cases <file> <command>`: it runs the old command in the original and the new one here and prints the first line that differs in output, error output or exit code. Use it for guarded commands (`find`, `check`, `at` and the rest) too: the guard refuses to pipe or save their output, and `parity` needs neither. Inside a film it runs both in the folder you are in, and at the root anywhere else. Compare a film command from `templates/real-film`, because the original has none of the films you create. The original is read only, so compare a command that writes files in two throwaway films instead. If the command prints repository files that the port has changed since, make a copy of this checkout with the old scripts in it and pass it as `--original`. When an answer differs on purpose, say so in the commit.
8. In the same commit delete the old file, its `.d.mts` and its ported test, then run `mc ledger removed <old files> --by <new file>` and `mc ledger sync --category <yours>`. The first exits 1 while the new files have no row; the second gives them one. If something else still imports the old file, leave it, and note who in the ledger row.
9. Update what describes the command: `packages/live-studio/help.mjs`, `packages/live-studio/src/cli-catalog.ts` (its `target` and flags), the skills and `lessons/`. A new command needs a row in both.

A command that is not in `routes()` yet still runs through `bun run`. There is no fallback from `mc` to an old script.

**Which folder it runs in.** `mc` runs a command in the film around the caller when that film's `package.json` has a script of that name, and at the repository root otherwise. So a film command keeps its script in the film's `package.json`, and the root keeps its `wrong-place.mjs` line, which tells people to go into a film. Repository commands work from anywhere. Take the film with `film.need(given.film)`; take the root with `repo.root`, never from the current folder.

**The guard.** `.claude/hooks/cli-guard.ts` refuses to cut the output of the film commands, whether `bun run` or `mc` starts them. It goes by the name, so a moved command stays guarded.

## Where code lives

| Folder | Holds |
| --- | --- |
| `blood/cmd/<area>/` | A program people or scripts start |
| `blood/lib/<name>/` | Code with two or more users in different packages |
| `packages/<package>/blood/<name>/`, `.claude/skills/<skill>/blood/<name>/` | Code only that package or skill uses |
| `packages/blood-studio/*` | Blood Studio, built by `mc blood studio` |

Package names are unique in the whole workspace, so a general word (`app`, `server`, `cli`, `catalog`) blocks everyone. Prefix it: `lite_server`. A new folder under `blood/` or a listed `blood` folder needs no change to `workspace.blood`.

## Build and test

On a fresh checkout run `.\mc.cmd blood setup`, then `.\mc.cmd blood build` (`./mc.cmd` in Bash; without the dot most shells do not find it). After that `dist\bin\mc.exe` is enough. It sets `LIB`, `INCLUDE` and `PATH` by itself, and runs the compiler below normal priority.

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
- `mc ci` builds, checks and tests the Blood code and checks the ledger before lint, typecheck and the JavaScript tests, so a ported test still runs there. It does not run `mc blood lint`, because Blood Studio still has findings: run that yourself.
- The store in `.blood` grows to several hundred MB. It can be deleted at any time.
- Pass folders to a bare `blood test`: a name can silently select nothing. `mc blood test` does that for you.
- `mc.exe` may be rebuilt while it runs.
- `package.lock` changes only when you add a dependency. Commit it.

## Shared libraries

| Need | Use |
| --- | --- |
| Options, words, `--film`, the exact messages of `cliArgs` | `args.read` once, then only `given.words`, `.has`, `.value`, `.values`; `args.number`, `args.second` |
| A command that reads its own words | `args.take_film`: answers `--help`, takes `--film` out and leaves the rest as typed |
| End a program: help, a wrong word, a file error, a closed pipe | `args.halted`, `args.io_failed` (see Main program) |
| The film folder a command works on | `film.need`; it warns of human edits Studio protected, as `needFilm` does. `film.need_quiet` where the old command passed `warnProtected: false` |
| The repository root | `repo.root` |
| Write a file that others read or watch | `files.write` (whole or not at all, retries while Windows holds the target) |
| Take turns on a file with JavaScript tools | `files.with_lock` (same lock files as `safe-fs.mjs`) |
| Use the GPU | `gpu_lock.with_gpu` (same queue as `gpu-lock.mjs`). It reads `LIVE_GPU_LOCK_TIMEOUT_MS` and `LIVE_GPU_MIN_FREE_VRAM_MB` itself; a value in `Ask` wins over them |
| Start a program with this program's input and output | `proc.run(proc.inherit(program, args))`: Ctrl-C reaches it, it ends when this program does, and what it detached on purpose lives on |
| Read a program's output | `proc.inherit`, then `cmd.stdout = .Capture` and `std.sys.Process.run_status(cmd)` |
| Free memory, CPU use, whether a process lives | `proc.free_mb`, `proc.usage`, `proc.alive` |
| Heavy work that must not slow the computer | `proc.step_back` before starting it |
| JSON files that must stay byte-equal | `js.stringify(x, 2)`, `js.compact` (timeline files) |
| Read loose JSON | `js.json.get`, `.str`, `.number`, `.whole` |
| Numbers, dates and text as JavaScript prints them | `js.number`, `js.iso`, `js.text.length`, `.take`, `.pad_end` |
| A SQLite file, also one JavaScript has open | `sqlite.open`, `db.run`, `db.rows`, `db.writing() { .. }` for one transaction |
| A web page in Blood | `dom` (see Web pages) |
| A real browser in a test | `browser.start`, `.open`, `.click`, `.press`, `.until`, `.eval` |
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
- numpy: loops over `Vec<f32>` or `[f32]`. Compare results with a tolerance taken from the old test, not a new one.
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

## Web pages

A page is a library with a `web/index.html`; `mc blood build <page>` puts it into `dist/pages/<page>`. Model: `packages/script-desk/blood/script_page`.

- A pure function turns the page's state into `dom.Node`s; `dom.Shown.show` finds what changed and `blood/lib/dom/web/dom.js` applies it. Events come back as the message given to `.on(event, message)`.
- Fetching, copying, focus and what the browser remembers are `dom.Effect`s in the answer to an event.
- Set `page` in the program's `Route`, and `mc` refuses to serve a page older than its source.
- In a view borrow with `if p.script is .Some(script)`. `p.script.clone()?` copies everything, and once per row that made typing slower than React.
- Where nothing changed, answer without building the view: a key press is three events.
- What repeats is a part: `parts.part(beat.id, stamp) { p.beat_card(..) }` builds the card only when `stamp` differs from the last view, and `show` leaves its elements alone. The stamp is a text with everything the card shows: revision, place, selected, busy. A key is unique in the page and stays with one parent; the page stops when either is broken. The one card that changes with each key, the open form, is built as before. One typed character in Script Desk, inside `page.wasm`, median: 120 beats 1.2 to 0.14 ms, 3,000 beats 52 to 5 ms.
- `escape`, `away`, `leave` and `moved` are events of `dom`, for what happens outside an element. See `Node.on`.
- A text in the page is always `words` or an attribute, so markup in it stays text. `dom.svg` takes trusted markup only.

What `dom` cannot do yet. Each comes with its first user, in the library and not in the page:

- Events carry the `value` of an `input` or `textarea` only. A `select` and the `checked` of a box go into `read()` in `dom.js` as `value` and a new `checked`, and `set` writes both as it writes `value`: only when they differ.
- No drag. `pointerdown` with a new attribute `data-drag` should capture the pointer in `dom.js`, send at most one `drag` event per animation frame with the place, the way from the start and the keys held, then `dropped` or `cancelled`. What follows the pointer each frame, like a playhead, is a style on one element and not a new view of the page.
- No timer and no server events. Both are effects that name themselves, so that a later one replaces or ends them: `Every { name, ms, on }` and `Listen { name, path, on }` (an `EventSource`), ended by `Stop { name }`. Events of one frame should come as one, else a busy stream builds the view many times.
- A list whose first child goes to the end moves all others, one step each. Moving only what is not in the longest increasing run needs about 20 lines in `match_kids`; it matters from hundreds of children on, and for elements that lose something when they are moved (`iframe`, a playing `video`).
- A change that is in every stamp, such as `busy`, builds every part. At 3,000 beats that is 50 to 75 ms, up to a quarter more than without parts. When that is slow, put it on the parent (`fieldset disabled`, a class) and out of the stamp.
- `host.blood`, 37 lines, is copied into each page: a library cannot export functions of WebAssembly for a type it does not know.

`sqlite` gives texts: `NULL` comes back as an empty one and a blob is damaged. It cannot open a file only for reading, and makes one that is missing. A file deleted from a page's `web/` stays in `dist/pages/<page>` until that folder is deleted.

## Tests

- Tests sit in `<name>_tests.blood` beside the code, or as `test "…" { }` below it.
- Blood ends every program a child left behind when the child ends. What must live on, such as a browser's daemon, starts with `SpawnOptions { detached: true, .. }`; see `blood/lib/browser`.
- Pure file code: `provide { std.sys.MemFs } { .. }`. Real files and programs: `provide { std.sys.Host }` with `std.r#test.TempDir.with_prefix("mc-films-x-")?` and `defer dir.close_quiet()`.
- A fake clock with real files needs your own `bundle`; see `blood/lib/gpu_lock/gpu_lock_tests.blood`.
- While JavaScript still reads or writes the same file, one test runs the JavaScript side through `bun -e` and checks both directions; see `blood/lib/files/lock_tests.blood`. Delete it with the last JavaScript user.
- A test may take 30 s. Lint refuses sleeping in one.

## Traps

- `main` in `package.blood` is `"<name>.main"`, not `"<name>"`: the short form fails after minutes.
- `std.path` is POSIX even on Windows. Use `js.path` for paths of this machine.
- `std.sys.Fs.resolve(".")` is the current folder. `std.sys.cwd()` needs a foreign-code permission.
- `$` in any string starts a value; write `$$`. A `"""` string has no line end after its last line: add `\n` where the old output had one (`args.read` does that for `--help`).
- A slice of a string that is returned or stored needs `.clone()`.
- `x ?? y` lends from `x`: write `x.clone() ?? y` when the result is kept.
- A `const` list is an array without `contains`. Use a function that returns `Vec<str>`.
- `priv fn T.name` is only for its own file; from another file it "does not exist".
- `loop` and `test` are keywords: write `std.r#test.TempDir`.
- A closure that can fail is refused in a function that `needs { std.tasks.Tasks }`. Return a `Result` from the closure.
- Folder names up to 225 characters worked with the compiler. The old 260-character note was about another tool.
- `std.sys.write_text` leaves a temporary name that running Studios notice. Use `files.write`.

## Ledger

`mc ledger` proves that the port is complete, so it refuses what it can show to be untrue:

- a file without a row, and a row without a file;
- a file of the original that is gone without a word in `docs/port/ledger-removed.tsv`, or whose replacement does not exist;
- a `blood`, `webgpu`, `ts-host` or `keep` file whose replacement is neither Blood nor a file with the same disposition, when no note says how it does the work;
- `ts-host` or `keep` without a reason, or with the same reason as another file: write what is true of that one file (`createDesk builds three.js Mesh; ..`), not "three.js code" or "hard";
- `minecraft`, and code marked `data`, `docs` or `delete`, without a reason. An ending the ledger does not know counts as code;
- `done` while the note says "leave out" or a document names a removed file;
- `done` or `keep` for a `.glsl`, `.frag` or `.vert` file, or for code with one of the words in `WEBGL` of `blood/cmd/ledger/content.blood`, which only WebGL uses. The list cannot know every such word: add one you meet. A finished file that only names one, as a test with a fake renderer does, says why for exactly that word: `--note "names WebGLRenderer: the type of the fake renderer; names WebGLRenderTarget: .."`.

Each category has its own file in `docs/port/ledger`, so workers do not collide. New files go to the category that owns them, not to `blood-core`.

- `mc ledger set <path> --as ts-host --note "<what blocks it>"` changes a row and prints it. A folder changes every row in it, except to `done`, and to `data`, `docs` or `delete` when it holds code: those are said of one file at a time. So is `minecraft` outside the charter's Minecraft folders. A new file needs `--as` and `--category`.
- `mc ledger set <path> --state done` when a file that stays (`webgpu`, `ts-host`, `keep`, `docs`) is finished and checked. A `blood` row never becomes `done` on an old file: delete the file.
- `mc ledger removed <path> --by <new path>`, or `--note "<why nothing replaces it>"`, after you delete an original file. A renamed file goes the same way: its row moves to the new name with its disposition and note. What `data`, `docs`, `delete` and `minecraft` files were stays in the note by itself; a `blood`, `webgpu`, `ts-host` or `keep` file needs a new note when its replacement is of another kind.
- `mc ledger sync --category <yours>` adds your new `.blood` and `.md` files and drops the rows of deleted `.blood` files.
- A command is `blood` even when it needs a module only JavaScript has: keep that one call in a script, `ts-host`, and write the rest in Blood.
- A module that both the film page and Blood code need stays `ts-host` and `todo` until its Blood half exists and a test holds the two equal. Its note names who needs it.
- The reasons were written from each file's exports, imports and importers, not by reading every line. If a file says otherwise, change its row.

### When branches merge

Two branches may have a row for the same file in two category files, and git merges both without a conflict. After every merge:

1. `mc ledger check`. "also in" means two rows: `mc ledger set <paths> --category <owner>` keeps the owner's row and drops the others. The owner is the branch that changed the file.
2. A conflict inside one category file: take the side of the branch that owns the category, then `check`.
3. "gone without a word": the branch deleted files before this rule. `mc ledger removed <old> --by <new>`, or `--note`; add `--as <what it was>` when its row is gone too.
4. "not in the ledger": `mc ledger sync --category <owner>` for `.blood` and `.md` files, `set` with `--as` and `--category` for the rest.
5. The same reason twice: write what is true of each file.

## Measured on the two commands moved first

| Command | Before | After |
| --- | --- | --- |
| `skills` (reads files), 97 cases | 126 ms | 17 ms, 96 identical. `skills -- --json` differs on purpose: a word after `--` is no option, and the old one read it as one |
| `ci` (starts three programs), 14 cases | 340-559 ms | 106-291 ms, identical but for Bun's own times |
