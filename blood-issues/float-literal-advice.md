# [compiler] `x * 2` with an `f32` advises `.to_f32()`, but `2.to_f32()` is refused too

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/drive_core/why_summary.blood:574-576` (`number_fix`) at `efa5782b` (read, not run)
- **Existing issues checked:** #123 (merged PR that added the conversion advice), #2444 (another hint about literals); searches: `convert it with`, `to_f32`, `integer literal`, `untyped_literal`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Each part is in its own file, after `namespace repro`. The second one follows the advice from the first:

```blood
fn double(x: f32) -> f32 { x * 2 }
fn half(x: f32) -> f32 { x / 2.to_f32() }
struct P { x: f32 }
fn origin() -> P { P { x: 0 } }
fn d(x: f32) -> bool { x > 0 }
fn e() -> f32 { let x: f32 = 1; x }
fn arg(x: f32) -> f32 { x.max(0) }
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
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.double) at a.blood:3:32 (expr 2)
 --> a.blood:3:32
  |
3 | fn double(x: f32) -> f32 { x * 2 }
[check] rejected untyped_literal: the literal has no type from its slot: annotate the binding (`let n: u64 = 0`), suffix it (`1u64`), or type the field or parameter it fills (repro.half) at b.blood:3:30 (expr 3)
 --> b.blood:3:30
  |
3 | fn half(x: f32) -> f32 { x / 2.to_f32() }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.origin) at c.blood:4:27 (expr 1)
 --> c.blood:4:27
  |
4 | fn origin() -> P { P { x: 0 } }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.d) at d.blood:3:28 (expr 2)
 --> d.blood:3:28
  |
3 | fn d(x: f32) -> bool { x > 0 }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.e) at e.blood:3:30 (expr 1)
 --> e.blood:3:30
  |
3 | fn e() -> f32 { let x: f32 = 1; x }
[check] rejected type_mismatch: expected `f32`, found `u64`: convert it with `.to_f32()` (repro.arg) at g.blood:3:31 (expr 2)
 --> g.blood:3:31
  |
3 | fn arg(x: f32) -> f32 { x.max(0) }
error: 6 definition(s) refused
[exit 1]
```

**Why it matters**
Graphics and audio code is full of small whole numbers next to an `f32`. The advice is right for a variable. For a literal it costs another round and leads away from the simple answer.

**Workaround**
Write `2.0`, `0.0` and so on.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#123, #2444

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
