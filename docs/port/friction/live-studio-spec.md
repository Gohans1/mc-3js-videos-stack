# Blood friction: live-studio-spec

Blood 0.0.22 on Windows 11, from Git Bash. One entry per problem, newest last.

## `str` has no `.as_bytes()`, and the message doesn't name the way

- Command: `blood check`
- Code: `for b in s.as_bytes() { … }`
- Output: `rejected dot_call: no method .as_bytes on str`
- Instead: `s.byte(i)` with `s.len()`, or `std.bytes.of_str(s)`.

## A `catch` block can't be followed by a pattern in an `if`

- Command: `blood check`
- Code: `if f() catch { _ => "" } is s && s != "" { … }`
- Output: `syntax_error: expected {, found is`
- Instead: bind the value with `let` first. A hint naming the parentheses or the `let` would have saved a look at the grammar.

## No way to change a value inside an `Option` in place

- Command: `blood check`
- Code: `if tap is .Some(t) { Tap.pump(mut t) }` with `let tap: Option<Tap>` and `Tap` linear
- Output: `cannot_mutate_immutable_borrow: cannot mutate local t through an immutable borrow — bind a mutable owner or .clone() it`; `if mut tap is .Some(t)` gives `syntax_error: mut is an ownership keyword`
- Instead: `let open = std.mem.replace(mut tap, .None)`, `if move open is .Some(t) { …; put it back }`. The hint offers `.clone()`, which a linear value can't do.

## `std.sys.Process.run_status` kills a server the command leaves behind

- Command: a program that runs `bun live.mjs --detach`, which starts a detached server and exits 0
- Code: `std.sys.Process.run_status(cmd)`
- Output: exit code 0, and the server is gone: the command ran in a job object with `KILL_ON_JOB_CLOSE`
- Instead: `std.sys.IoChild.close(std.sys.spawn_io(cmd, SpawnOptions { …, detached: true })?)`. The doc comment of `run_status` doesn't mention the job object.
- The Live Studio port needs this too: `--detach` must survive its parent.

## `Option` from a call needs `try { .Some(x?) } catch { _ => .None }`

- Code: turning a failing call into an `Option`, used a dozen times in `player/`
- A `.ok()` on a failing call, or the doc naming the shortest form, would help.

## `SpawnOptions` has one default out of six fields

- Code: `std.sys.SpawnOptions { detached: true }`
- Output: `missing_struct_field: stdin`
- Instead: all six fields written out.

## `std.sys.write_text` is atomic, so a watcher sees a `.name.blood-tmp-…` file

- Code: `std.sys.write_text(path, text)` into a folder another program watches
- Seen: the studio reported `Changed the code: src/timeline/.cam.json.blood-tmp-42796-…`
- `std.sys.Fs.write` goes through the same temporary file, and nothing in its doc comment says so.
- Instead: `Fs.open(path, OpenHow.Truncate)` and `write_all`. Worth knowing for the port: its own atomic writes must use the temp names the watchers ignore.

## Small things that cost a round of `blood check` each

- `std.cmp.max(a, b)` is unknown; it is `std.num.max`. The error doesn't name the other module.
- `Option ?? Option` is refused; the right side must be a plain value, so a chain needs `a ?? b ?? .Null`.
- `"\$x"` is refused (the hint is good: `$$`), which makes embedded PowerShell or shell text hard to paste.
- A struct with `Option` fields decodes from JSON with them missing, but a literal must name every one unless each says `= .None`.
- A closure can't take a `mut` parameter, so a helper that writes to a builder must be a top-level `fn`.

## Building over a running program

- Command: `blood build -o player.exe` while `player.exe` runs
- Output: `errno 13`
- Instead: build to another name and move it. A line saying the output file is in use would explain it.

## Fixed-size lists and stored closures

- `["a", "b"].contains(x)` is refused: `no method .contains on [str; 2]`. `Vec<str>` has it, so the list needs a typed `let` first. The error could say so.
- `let f: |str| -> T = { s => … }` is refused; the hint is good. A named `fn` instead.
