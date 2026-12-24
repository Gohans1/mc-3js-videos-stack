# [compiler] "expected 3 arguments, got 2" for `v.slice(1)` counts the receiver and does not name the function

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/ir/diag.blood:452-464` at `efa5782b` (read, not run)
- **Existing issues checked:** #2437 (a missing method reported as an arity error), #2443 (refused defaults), #2533 (closures counted wrongly); searches: `match the signature`, `argument_arity_mismatch`, `expected \d arguments`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

```blood
namespace repro

fn area(width: u64, height: u64) -> u64 { width * height }

fn plain() -> u64 { area(3) }

fn method(v: Vec<u64>) -> Vec<u64> { v.slice(1) }

fn padded(s: str) -> str { s.repeat() }

fn service() needs { std.sys.Fs } fails { std.sys.IoError } { std.sys.Fs.rename("a")? }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: for the method, something like "`std.Vec.slice` takes 2 arguments here (`from: u64, to: u64`), got 1".
- Actual: the count includes `v`, and the message says to match the signature without showing it.

```text
$ blood check
[check] rejected argument_arity_mismatch: expected 2 arguments, got 1: match the signature — a parameter's default (`= value`) counts only if `blood check` accepts it (repro.plain) at main.blood:5:21 (expr 0)
 --> main.blood:5:21
  |
5 | fn plain() -> u64 { area(3) }
[check] rejected argument_arity_mismatch: expected 3 arguments, got 2: match the signature — a parameter's default (`= value`) counts only if `blood check` accepts it (repro.method) at main.blood:7:38 (expr 0)
 --> main.blood:7:38
  |
7 | fn method(v: Vec<u64>) -> Vec<u64> { v.slice(1) }
[check] rejected argument_arity_mismatch: expected 2 arguments, got 1: match the signature — a parameter's default (`= value`) counts only if `blood check` accepts it (repro.padded) at main.blood:9:28 (expr 0)
 --> main.blood:9:28
  |
9 | fn padded(s: str) -> str { s.repeat() }
[check] rejected argument_arity_mismatch: expected 2 arguments, got 1: match the signature — a parameter's default (`= value`) counts only if `blood check` accepts it (repro.service) at main.blood:11:63 (expr 1)
  --> main.blood:11:63
   |
11 | fn service() needs { std.sys.Fs } fails { std.sys.IoError } { std.sys.Fs.rename("a")? }
error: 4 definition(s) refused
[exit 1]
```

**Why it matters**
`v.slice(1)` has one argument in the source, so "got 2" sends the reader to count again. Naming the function also helps when a line has several calls.

**Workaround**
`blood show std.Vec.slice --sig` prints the signature.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2437, #2443, #2533

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
