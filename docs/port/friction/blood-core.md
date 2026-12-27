# Blood friction: blood-core

Blood 0.0.23 (#5451f8f8), Windows 11, 20 threads, `BLOOD_JOBS=4`. Newest last.

Entries 1 to 22 were found on 0.0.22 (#bf91a928) and tried again on 0.0.23 with the reproductions below: entry 1 is fixed (`blood build good` builds `good.main`). Entries 2, 5 to 10, 13, 14 and 17 to 22 behave as written. For 11 see its last line. 3, 4, 12, 15 and 16 were not tried again.

## 1. `blood build <package>` works for minutes before it refuses a wrong entry

- Command: `blood build cli -o dist/blood-studio.exe` in a workspace where package `cli` has `entry: "cli.main"`.
- Output, after 5 min 28 s (cold) and again after 6 min 18 s:

  ```
  error: expected exactly one build entry: cli
  ```
- Expected: `cli` resolves to the package's declared `entry`, or the refusal comes before any compilation and names `cli.main`.
- Did instead: always pass the entry function, `blood build cli.main` (10.8 s).

## 2. A `members` pattern may only end in a wildcard

- `members: ["packages/*/blood"]` is refused: `packages/*/blood: is not a directory inside the checkout`.
- The message does not say that only a trailing `*` or `**` is a pattern.
- Did instead: one line per package, `packages/<name>/blood/**`. A line for a folder that does not exist yet is accepted.

## 3. `packages/**` walks into `node_modules` and stops at the first link

- `members: ["packages/**"]` in a repository with Bun or npm workspaces. Every command fails after `bun install`:

  ```
  error: packages/camera-lab/node_modules/bezier-easing: is a symbolic link, and a workspace member is a real directory inside the checkout
  ```
- Expected: folders git ignores are skipped, or members have an `exclude` list.
- Did instead: the same per-package lines as in 2.

## 4. A program entry cannot name an `extern service` in `needs`, but a helper must

- `pub fn main() -> u8 needs { std.sys.Fs, proc.Kernel }` where `proc.Kernel` is a dependency's `extern service`:

  ```
  [check] rejected service_wiring: a program entry cannot list `proc.Kernel` in its own `needs`: no default layer wires an `extern service`, so the entry's body must `provide` it
  ```
- The message is exact, but `extern service X default X` would let `main` read like every other function.
- Did instead: `provide { proc.Kernel } { .. }` inside `main`.

## 5. The hint for `.to_owned()` ends with advice that does not fit a returned slice

- Reproduction: `fn head(rest: str, n: u64) -> str { rest[..n].to_owned() }`
- Refused with `no method .to_owned on str`. The hint is right first ("use `.clone()` to duplicate `str`") and then adds "or omit it when no copy is needed". Here leaving it out is refused too, with `view_escapes`.
- An earlier version of this entry said the hint never named `.clone()`. That was wrong. This is a wish, not a bug.

## 6. `std.sys.cwd()` needs a foreign-call capability

- `std.sys.cwd()` needs `std.sys.FsSys`, so a program with no foreign code of its own is refused:

  ```
  [check] rejected service_wiring: cannot provide `std.sys.FsSys`: package does not declare capability `.Ffi`
  ```
- Expected: `std.sys.Fs.cwd()`, beside `std.sys.Fs.resolve`.
- Did instead: `std.sys.Fs.resolve(".")`. It follows links, so it can differ from the folder the user typed.

Issue (27 December 2026): anomalyco/blood#1612, open.

## 7. `blood test <package>` silently leaves a package out

- A package named `args` with nine tests, in a workspace with `film` and `js`:

  ```
  $ blood test args --list
  refused : no matching tests
  $ blood test args film
  ok listed=0 picked=7 executed=7 passed=7 failed=0 skipped=0 refused=0
  $ blood test blood/lib/args --list
  ok listed=9 picked=9 ...
  ```
- The second run looks green, but it picked seven tests that reach `film` and ran two fewer of `args` than exist. The first at least says so.
- Expected: an exact package name wins, or every name that selects nothing is refused.
- Did instead: `mc blood test` always passes folders.

Issue (27 December 2026): anomalyco/blood#7608, ours, and #5238.

## 8. `std.path.join`, `relative`, `parent` and `file_name` are POSIX on Windows

- On Windows:

  ```blood
  test "std.path on Windows" {
      assert std.path.file_name("C:\\a\\b.txt")? == "C:\\a\\b.txt"
      assert std.path.parent("C:\\a")? == ""
      assert std.path.join("C:/a", "D:/b") == "C:/a/D:/b"
  }
  ```
- It passes. Windows would say `b.txt`, `C:\` and `D:/b`. There is no warning, and the guide recommends these functions ("Prefer `std.path.join(dir, name)`").
- The `_in(.Windows, ..)` versions are right, except that `relative_in(.Windows, "c:/a/b", "C:/A/b/d")` answers `..\..\A\b\d` where Windows (and Node) see `d`.
- Did instead: `js.path` in `blood/lib/js`, checked against a table that Node wrote.

## 9. A method call on a slice cannot be passed on

- `std.num.parse_i64(shown[i + 1..].replace("+", ""))` is refused although `replace` returns an owned `str`:

  ```
  [access] rejected view_escapes: borrowed view (borrowed at expr 46) (js:js.digits_of) at blood/lib/js/number.blood:17:52
  ```
- Did instead: `let power = shown[i + 1..].clone()` first.

Issue (27 December 2026): anomalyco/blood#3109, open; still so in 0.0.25.

## 10. `is` with a bare name gives a message about something else

- Reproduction:

  ```blood
  fn cut(word: str) -> u64 { if word.find("=") ?? word.len() is eq && eq < word.len() { eq } else { 0 } }
  ```

  Refused with `unbound_name: eq is not bound; did you mean std.bytes.eq or std.slice.eq?`.
- Expected: that `is` takes a pattern and a name alone is not one, so use `let`.
- Did instead: a `let` before the `if`.

Issue (27 December 2026): none. 0.0.25 has a clear message for the plain case, `3u64 is at`.

## 11. A function with a task pool in `needs` refuses every closure that can fail

- `gpu_lock.with_gpu(ask, body: |..| -> R from { body } fails E) .. needs { std.tasks.Tasks }` is refused in 0.0.22 with `undeclared_failure` at the call of `body`, although `E` is declared. Without `std.tasks.Tasks` in `needs` the same function is accepted (`files.with_lock`).
- The message names the failure, not the service that causes the refusal, so it reads like a missing `fails`.
- Did instead, at first: the body returned a `Result`.
- Solved: `@inline` on the function makes the compiler accept it, and `defer` still runs when the body fails (tested). Only the hint of another refusal, the one of entry 20, says so. The message here should name `@inline` too.

Issue (27 December 2026): anomalyco/blood#2425, open.

## 12. A missing `ffi` field shows up only when another package is added

- `blood/lib/gpu_lock` tests provide `proc.Kernel`, an `extern service` of another package. Its own tests passed. After a second package depended on it, the check refused the first one: its `package.blood` lacks the foreign-code capability.
- Expected: the refusal while the package is written, not when an unrelated one appears.
- Did instead: `ffi: Ffi { symbols: [] }` in the package whose tests provide the layer.

Issue (27 December 2026): anomalyco/blood#2623, open. The cause is a `Dep` without `allow_ffi: true` in the second package; the message blames the first.

## 13. `std.sys.Host` cannot be combined with a test clock

- `provide { std.sys.Host, std.sys.Clock.Test }` is refused with `ambiguous_provider`, because the bundle already has a clock. There is no way to say "Host, but this clock".
- Did instead: a `bundle` in the test file that lists `SystemFs`, `SystemEnv`, `SystemProcess`, `Random.Live` and `Clock.Test`.

## 14. Missing struct fields are reported one at a time

- `std.sys.Command { program: "git", args, cwd, stdout: .Capture }` is refused for `stderr`; add it, and the next check is refused for `timeout_ns`. `SpawnOptions` took five rounds the same way.
- Expected: one message with every missing field.
- Did instead: `proc.inherit(program, args)` returns a full `Command`, and callers change its fields.

Issue (27 December 2026): anomalyco/blood#1954, open.

## 15. A method in another file is reported as absent, not as private

- `priv fn Held.beat(..)` in `hold.blood`, called from `watch.blood` of the same namespace: "no method `.beat` on `Held`". The guide does say such a method is private to its file, but the message sends the reader looking for a typo.
- Did instead: `pub`.

Issue (27 December 2026): anomalyco/blood#1890, open.

## 16. Accepting a lint finding is hard to discover

- `blood lint` exits 1 for any finding. `blood lint --help` and the findings themselves do not say how to accept one; `docs/blood-style.md` in the source repository does: `{"allow":["<rule>"]}` in `blood-lint.json` beside the manifest. It switches a rule off for the whole workspace, not at one place.
- Did instead: rewrote the code until lint was silent.

Issue (27 December 2026): none. `blood lint --help` in 0.0.25 describes `blood-lint.json`; #7775 asks for a rule at one place.

## 17. `.None` in one arm of an `if` needs a type written out

- `let x = if found { .Some(row) } else { .None }` is refused: "the leading-dot call .Some has no expected type here to name its owner", although `.Some` with a value names it.
- Did instead: `let x: Option<Row> = ..`.

Issue (27 December 2026): anomalyco/blood#6176, open.

## 18. No formatter

- `blood fmt` answers "unknown command 'fmt'", "formatting is not implemented yet", so two workers will format the same code differently. Lint does not cover layout.

## 19. Arrays lack what `Vec` has

- `["a", "b"].contains(x)` is refused on `[str; 2]` when nothing asks for a `Vec`, and the message gives no hint. A `const` list has the same problem: a constant cannot be a `Vec`.
- Did instead: a function that returns `Vec<str>`.

## 20. `std.sys.Env` cannot be used inside a task

- Reproduction:

  ```blood
  fn read(name: str) -> str needs { std.sys.Env } { std.sys.Env.var(name) ?? "" }
  fn all(names: Vec<str>) -> Vec<str> needs { std.sys.Env, std.tasks.Tasks } { std.tasks.par_map(names, { name => read(name) }) }
  ```

  Refused: "`std.sys.Env` cannot be captured by a `par_map` / parallel task closure because `std.sys.Env` is not `Shareable`". The message is clear.
- Reading the environment is safe from several threads, so the service could be shareable. `files.with_lock` reads it for the lock folder, so no task can call it.
- Did instead: tests that need several waiters start several programs.

Issue (27 December 2026): anomalyco/blood#5610 and #1734, open.

## 21. A closure's type cannot list which failures it has

- Reproduction: `fn with(body: || -> u64 fails { std.sys.IoError, Stop }) -> u64 fails { std.sys.IoError, Stop } { body()? }`
- Refused with `syntax_error: a closure type forwards fails E`, although a function may list failures the same way.
- Did instead: one generic failure `E`, and callers wrap their failures in one type.

## 22. A syntax error anywhere in the workspace stops the build of every program

- Reproduction: a workspace with members `good` and `broken`, where `good` does not import `broken`, and `broken/main.blood` holds `pub fn main( -> u8 { 0 }`. `blood build good.main` is refused with the error in `broken`. With a type error in `broken` instead of a syntax error, `good` builds.
- In a shared checkout one unfinished file stops everyone.
- Expected: only the packages the entry reaches have to parse.

Issue (27 December 2026): anomalyco/blood#5673, open, with a comment of ours.

## 23. A cold release build of 0.0.23 takes about twice as long as one of 0.0.22

- The same source, two rounds each in turn, `BLOOD_JOBS=2`, empty cache, Idle priority, Windows 11:

  | Step | 0.0.22 | 0.0.23 |
  | --- | --- | --- |
  | `blood check`, cold | 20.6, 17.7 s | 21.5, 22.9 s |
  | `blood check`, one library edited | 1.9, 1.8 s | 2.1, 2.3 s |
  | `blood build mc.main --release`, after that check | 9.0, 7.6 s | 15.3, 16.3 s |
  | the same after an edit | 2.4, 2.5 s | 2.4, 2.4 s |
  | `blood build server.main --release` (Blood Studio's server) | 18.2, 16.3 s | 40.1, 40.6 s |
  | cache afterwards | 393 MB | 475 MB |
- The programs are 0.4 and 0.2 % smaller. Work after an edit is as fast as before.
- Did instead: nothing; a cold build is rare.

Issue (27 December 2026): none. A small program does not show it (0.0.22 4.9 s, 0.0.23 3.7 to 4.5 s, 0.0.25 2.9 to 4.2 s, cold), so there is nothing to paste yet.
