# [compiler] "expected 3 arguments, got 2" for `v.slice(1)` counts the receiver and does not name the function

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there in `compiler/ir/diag.blood:452-463` at `v0.0.23`, and at `:453-464` on `f97bd0e1` (read, not run)
- **Existing issues checked:** #2437 (a missing method reported as an arity error), #858 (the same for a method the call can't see), #2443 (refused defaults), #2533 (closures counted wrongly), #2625 (labelled arguments); searches: `match the signature`, `argument_arity_mismatch`, `expected \d arguments`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`main.blood`:

```blood
namespace repro

fn area(width: u64, height: u64) -> u64 { width * height }

fn plain() -> u64 { area(3) }

fn method(v: Vec<u64>) -> Vec<u64> { v.slice(1) }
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
error: 2 definition(s) refused
[exit 1]
```

**Why it matters**
`v.slice(1)` has one argument in the source, so "got 2" sends the reader to count again. Naming the function also helps when a line has several calls.

**Workaround**
`blood show std.Vec.slice --sig` prints the signature.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2437, #858, #2443, #2533

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
