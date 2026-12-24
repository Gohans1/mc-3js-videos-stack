# [compiler] `let total = 0`, then `"$total"`: "type variable ?1 is still open here; its type came from the parameter 0"

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/check/types/arena.blood:101` at `efa5782b` (read, not run)
- **Existing issues checked:** #3895 (asks for such a `let` to be accepted in one case), #1221 (fixed, about lists); searches: `is still open here`, `type variable`, `untyped_literal`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Each function is in its own file, after `namespace repro`:

```blood
fn show_int() -> str {
    let total = 0
    "total: $total"
}
fn show_float() -> str {
    let ratio = 0.5
    "ratio: $ratio"
}
fn less() -> bool {
    let a = 3
    let b = 4
    a < b
}
fn show_list() -> str {
    let xs = [1, 2]
    "xs: $xs"
}
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the advice that other `untyped_literal` errors give: "annotate the binding (`let n: u64 = 0`), suffix it (`1u64`), …".
- Actual: the message names `?1`, "the parameter 0" and "the slot type", and none of them is in the program. The list is a control with a good message.

```text
$ blood check
[check] rejected untyped_literal: type variable ?0 is still open here; its type came from the slot type: annotate that type (repro.less) at compare.blood:4:13 (expr 1)
 --> compare.blood:4:13
  |
4 |     let a = 3
[check] rejected untyped_literal: type variable ?1 is still open here; its type came from the parameter 0: annotate that type (repro.show_float) at float.blood:4:17 (expr 1)
 --> float.blood:4:17
  |
4 |     let ratio = 0.5
[check] rejected untyped_literal: type variable ?1 is still open here; its type came from the parameter 0: annotate that type (repro.show_int) at int.blood:4:17 (expr 1)
 --> int.blood:4:17
  |
4 |     let total = 0
[check] rejected untyped_literal: the integer literal has no type from its slot: suffix the first element (`[0u64, ..]`), or annotate the list's binding, field, or parameter (repro.show_list) at list.blood:4:15 (expr 2)
 --> list.blood:4:15
  |
4 |     let xs = [1, 2]
error: 4 definition(s) refused
[exit 1]
```

**Why it matters**
The refusal is documented and fine. But a program this small is an early one for most people, and the words describe the checker's own state. The list case shows that the message can say exactly what to type.

**Workaround**
`let total: u64 = 0` or `let total = 0u64`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#3895, #1221

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
