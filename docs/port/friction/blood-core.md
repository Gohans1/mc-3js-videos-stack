# Blood friction: blood-core

Blood 0.0.22 (#bf91a928), Windows 11, 20 threads, `BLOOD_JOBS=4`. Newest last.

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

## 5. The hint for a needless `.to_owned()` leads to a refused `return`

- `return rest[..n].to_owned()` with `rest: str` is refused; the hint says `s[a..b]` "already" has type `str` and to "omit it when no copy is needed".
- `return rest[..n]` is then refused with `view_escapes`: `the view borrows local rest past its scope: write .clone()`.
- Did instead: `return rest[..n].clone()`. The first hint could name `.clone()` for a value that is returned.

## 6. `std.sys.cwd()` needs a foreign-call capability

- `std.sys.cwd()` needs `std.sys.FsSys`, so a program with no foreign code of its own is refused:

  ```
  [check] rejected service_wiring: cannot provide `std.sys.FsSys`: package does not declare capability `.Ffi`
  ```
- Expected: `std.sys.Fs.cwd()`, beside `std.sys.Fs.resolve`.
- Did instead: `std.sys.Fs.resolve(".")`. It follows links, so it can differ from the folder the user typed.

## 7. An omitted `Vec<str>` positional needs a default, and the default arrives as one empty word

- `@cli.Command(positional: true, default: "") names: Vec<str>` gives `[""]`, not `[]`, when nothing is typed.
- Did instead: filter empty words out in every command that takes an optional list.
