# [compiler] No hint for `.includes`, `.startsWith`, `.indexOf`, `.has`, `.toFixed`, `.length` and similar names

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/diag/render/hints.blood:552` (`DOT_CALL_HINTS`) and `:357` (the field hint covers `len`, `is_empty` and `cap`); neither lists these names at `efa5782b` (read, not run)
- **Existing issues checked:** #4166 (merged PR that extended this table), #2437 and #2449 (other wrong or empty messages for unknown methods); searches: `startsWith`, `includes`, `toFixed`, `no method`, `\.length`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

In three files, each after `namespace repro`:

```blood
fn a(s: str) -> bool { s.includes("x") }
fn b(s: str) -> bool { s.startsWith("x") }
fn c(s: str) -> str { s.toUpperCase() }
fn d(s: str) -> u64 { s.indexOf("x") }
fn e(s: str) -> u64 { s.length }
fn f(v: Vec<u64>) -> u64 { v.length }
fn g(v: Vec<u64>) -> u64 { v.size() }
fn h(v: Vec<u64>) -> u64 { v.first() }
fn i(v: Vec<u64>) -> u64 { v.last() }
fn j(v: Vec<str>) -> str { v.join(",") }
fn k(v: Vec<u64>) -> bool { v.includes(1) }
fn l(m: Map<str, u64>) -> bool { m.has("x") }
fn n(mut m: Map<str, u64>) { m.set("x", 1) }
fn o(mut m: Map<str, u64>) { m.delete("x") }
fn p(x: f32) -> str { x.toFixed(2) }
fn q(x: f32) -> str { x.toString() }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the Blood spelling, as `.substring`, `.to_lowercase`, `.contains_key` and `.len` get.
- Actual: "no method `.startsWith` on `str`" and nothing more. `v.length` says "no `length` field on std.Vec: it has `items`".

| You write | Blood spelling |
|---|---|
| `s.includes("x")`, `v.includes(1)` | `s.contains("x")`, `v.contains(1)` |
| `s.startsWith("x")` | `s.starts_with("x")` |
| `s.toUpperCase()` | `s.upper()` |
| `s.indexOf("x")` | `s.find("x")`, an `Option` |
| `s.length`, `v.length`, `v.size()` | `s.len()`, `v.len()` |
| `v.first()`, `v.last()` | `v[0]`, `v[v.len() - 1]` |
| `v.join(",")` | `std.text.join(v, ",")` |
| `m.has(k)`, `m.set(k, x)`, `m.delete(k)` | `m.contains(k)`, `m.insert(k, x)`, `m.remove(k)` |
| `x.toFixed(2)` | `std.text.fmt_f64_fixed(x, 2)`, for an `f64` |
| `x.toString()` | `"$x"` |

<details><summary>Full output</summary>

```text
$ blood check
[check] rejected dot_call: no method `.has` on `std.Map<str, u64>` (repro.l) at map.blood:3:34 (expr 0)
 --> map.blood:3:34
  |
3 | fn l(m: Map<str, u64>) -> bool { m.has("x") }
[check] rejected dot_call: no method `.set` on `std.Map<str, u64>` (repro.n) at map.blood:4:30 (expr 0)
 --> map.blood:4:30
  |
4 | fn n(mut m: Map<str, u64>) { m.set("x", 1) }
[check] rejected dot_call: no method `.delete` on `std.Map<str, u64>` (repro.o) at map.blood:5:30 (expr 0)
 --> map.blood:5:30
  |
5 | fn o(mut m: Map<str, u64>) { m.delete("x") }
[check] rejected dot_call: no method `.toFixed` on `f32` (repro.p) at num.blood:3:23 (expr 0)
 --> num.blood:3:23
  |
3 | fn p(x: f32) -> str { x.toFixed(2) }
[check] rejected dot_call: no method `.toString` on `f32` (repro.q) at num.blood:4:23 (expr 0)
 --> num.blood:4:23
  |
4 | fn q(x: f32) -> str { x.toString() }
[check] rejected dot_call: no method `.includes` on `str` (repro.a) at str.blood:3:24 (expr 0)
 --> str.blood:3:24
  |
3 | fn a(s: str) -> bool { s.includes("x") }
[check] rejected dot_call: no method `.startsWith` on `str` (repro.b) at str.blood:4:24 (expr 0)
 --> str.blood:4:24
  |
4 | fn b(s: str) -> bool { s.startsWith("x") }
[check] rejected dot_call: no method `.toUpperCase` on `str` (repro.c) at str.blood:5:23 (expr 0)
 --> str.blood:5:23
  |
5 | fn c(s: str) -> str { s.toUpperCase() }
[check] rejected dot_call: no method `.indexOf` on `str` (repro.d) at str.blood:6:23 (expr 0)
 --> str.blood:6:23
  |
6 | fn d(s: str) -> u64 { s.indexOf("x") }
[check] rejected unknown_field: no `length` field on this type: use one of the type's fields, and `show` the type to list them (repro.e) at str.blood:7:23 (expr 0)
 --> str.blood:7:23
  |
7 | fn e(s: str) -> u64 { s.length }
[check] rejected unknown_field: no `length` field on std.Vec: it has `items` (repro.f) at vec.blood:3:28 (expr 0)
 --> vec.blood:3:28
  |
3 | fn f(v: Vec<u64>) -> u64 { v.length }
[check] rejected dot_call: no method `.size` on `std.Vec<u64>` (repro.g) at vec.blood:4:28 (expr 0)
 --> vec.blood:4:28
  |
4 | fn g(v: Vec<u64>) -> u64 { v.size() }
[check] rejected dot_call: no method `.first` on `std.Vec<u64>` (repro.h) at vec.blood:5:28 (expr 0)
 --> vec.blood:5:28
  |
5 | fn h(v: Vec<u64>) -> u64 { v.first() }
[check] rejected dot_call: no method `.last` on `std.Vec<u64>` (repro.i) at vec.blood:6:28 (expr 0)
 --> vec.blood:6:28
  |
6 | fn i(v: Vec<u64>) -> u64 { v.last() }
[check] rejected dot_call: no method `.join` on `std.Vec<str>` (repro.j) at vec.blood:7:28 (expr 0)
 --> vec.blood:7:28
  |
7 | fn j(v: Vec<str>) -> str { v.join(",") }
[check] rejected dot_call: no method `.includes` on `std.Vec<u64>` (repro.k) at vec.blood:8:29 (expr 0)
 --> vec.blood:8:29
  |
8 | fn k(v: Vec<u64>) -> bool { v.includes(1) }
error: 16 definition(s) refused
[exit 1]
```

</details>

**Why it matters**
We are moving TypeScript code to Blood and expect to type these names often. Some need only an alias: `toUpperCase` could share the `to_uppercase` row, and `toString` the `to_string` row.

**Workaround**
The table. I ran every spelling in it.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4166, #2437, #2449

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
