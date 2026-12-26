# [compiler] `x * 2` with an `f32` advises `.to_f32()`, but `2.to_f32()` is refused too

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there in `compiler/drive_core/why_summary.blood:591-592` (`number_fix`) at `v0.0.23`, and at `:619-624` on `f97bd0e1` (read, not run). #6406 changed only the case of a float where an integer is expected
- **Existing issues checked:** #123 (merged PR that added the conversion advice), #2444 (another hint about literals), #4990 (fixed on dev by #6406; the opposite direction, `cents * 1.5` with a `u64`); searches: `convert it with`, `to_f32`, `integer literal`, `untyped_literal`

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

struct P { x: f32 }

fn double(x: f32) -> f32 { x * 2 }
fn above(x: f32) -> bool { x > 0 }
fn origin() -> P { P { x: 0 } }

// Following the advice:
fn half(x: f32) -> f32 { x / 2.to_f32() }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: for an integer literal, "write `2.0`".
- Actual: the advice is `.to_f32()`, which on a literal gives a second error, `untyped_literal`.

```text
$ blood check
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.double) at main.blood:5:32 (expr 2)
 --> main.blood:5:32
  |
5 | fn double(x: f32) -> f32 { x * 2 }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.above) at main.blood:6:32 (expr 2)
 --> main.blood:6:32
  |
6 | fn above(x: f32) -> bool { x > 0 }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.origin) at main.blood:7:27 (expr 1)
 --> main.blood:7:27
  |
7 | fn origin() -> P { P { x: 0 } }
[check] rejected untyped_literal: the literal has no type from its slot: annotate the binding (`let n: u64 = 0`), suffix it (`1u64`), or type the field or parameter it fills (repro.half) at main.blood:10:30 (expr 3)
  --> main.blood:10:30
   |
10 | fn half(x: f32) -> f32 { x / 2.to_f32() }
error: 4 definition(s) refused
[exit 1]
```

**Why it matters**
The advice is right for a variable. For a literal it costs another round and leads away from the simple answer.

**Workaround**
Write `2.0`, `0.0` and so on.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4990 (the opposite direction, fixed by #6406), #123, #2444, #3895 (open, with a patch for literals that nothing types, close to the second error here)

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
