# Blood friction: golden

Blood 0.0.22, Windows 11 26300, `BLOOD_JOBS=4`, workspace `tools/golden`. Newest last.

## 1. `blood pkg lock` refuses grants for a package nobody depends on yet, and names the wrong thing

- Command: `blood pkg lock`, with `Grant { via: ["http", "schedule"], caps: [.Clock] }` in `workspace.blood` and no package that lists `http` in its deps.
- Output:

  ```
  pkg: `schedule` exceeds its package.blood edge: the grant's via must start at a root Dep, not http
  ```
- Expected: "no package in this workspace depends on http, so this grant applies to nothing".
- Did instead: added `Dep { name: "http", source: .Blood, caps: [...] }` to the `golden` package first; the same grants then lock.

## 2. An integer literal that is only converted has no type

- Command: `blood check blood/golden`
- Code:

  ```blood
  let radius = 10
  let sum: f32 = 0.0
  for i in 0..3 { sum += radius.to_f32() }
  ```
- Output:

  ```
  [check] rejected untyped_literal: type variable ?0 is still open here; its type came from the slot type: annotate that type (golden.a) at blood/golden/main.blood:3:18 (expr 1)
   --> blood/golden/main.blood:3:18
    |
  3 |     let radius = 10
  error: 1 definition(s) refused
  ```
- Expected: a default integer type, or a message without `?0` and "slot type": "10 has no type: write `let radius: u64 = 10`".
- Did instead: annotated every such literal and range start (`0u64..21`).

## 3. `blood build <package>` refuses a package that declares its entry

- Command: `blood build golden -o dist/x.exe`, where package `golden` has `entry: "golden.main"`.
- Output: `error: expected exactly one build entry: golden`
- Expected: it uses the declared entry, as `blood build blood/golden` does.
- Did instead: `blood build blood/golden -o dist/golden.exe`.

## 4. `std.sys.Fs.resolve` returns a path that `std.path` cannot take apart

- Code: `std.sys.Fs.resolve(".")`
- Output: `C:\Users\PC\...\fr`; for some folders with the `\\?\` prefix.
- Problem: `std.path.parent` and `std.path.join` split on `/` only, so the parent of that path is `NotFound`.
- Expected: `resolve` returns the form `std.path` reads, or `std.path` accepts both on Windows.
- Did instead: `here.replace("\\", "/").replace("//?/", "")` in `places.blood`.

## 5. A `Map` cannot be looped over, and the message does not say what to use

- Command: `blood check blood/golden`
- Code: `for (id, used) in all { n += 1 }` with `all: Map<str, bool>`
- Output:

  ```
  [check] rejected trait_impl: no impl of the required trait for `std.Map<str, bool>` (golden.b) at blood/golden/main.blood:4:5 (expr 3)
   --> blood/golden/main.blood:4:5
    |
  4 |     for (id, used) in all { n += 1 }
  error: 1 definition(s) refused
  ```
- Expected: the trait's name, and "use `.for_each` or `.keys_view()`".
- Did instead: `all.for_each({ id, used => ... })`.

## 6. `blood lint` buries the project's findings under those of its dependencies

- Command: `blood lint` in `tools/golden`.
- Output: hundreds of lines about `http.*` and `tls.*` from `.blood/pkgs/`, with about a dozen about this workspace between them.
- Expected: only workspace members, dependencies behind a flag.
- Did instead: `blood lint 2>&1 | grep '^blood/\|^golden\.\|^flip\.'`.

## 7. `std.sys.SpawnOptions` cannot start a child at a lower priority

- Wanted: a capture tool that stays out of the way of the person at the computer. Its children (Chrome, Bun) should run at idle priority, and Chrome raises its own unless a job object forbids it.
- `SpawnOptions` has `stdin`, `stdout`, `stderr`, `own_group` and `reset_sigpipe`; `blood map std.sys` lists no priority and no job object. A killed parent also leaves its children running.
- Did instead: package `quiet`, 40 lines of `extern service` over `CreateJobObjectW`, `SetInformationJobObject` and `AssignProcessToJobObject`. Not built yet: written while heavy work was paused.
