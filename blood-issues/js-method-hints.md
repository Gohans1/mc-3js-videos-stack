# [compiler] No hint for JavaScript names such as `.startsWith`, `.indexOf`, `v.length`, `Math.sin` and `JSON.stringify`

- **Posted:** https://github.com/anomalyco/blood/issues/7804, 26 December 2026 22:53
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** `compiler/diag/render/hints.blood:554` (`DOT_CALL_HINTS`) and `:356` (the field hint covers `len`, `is_empty` and `cap`) do not list the methods, and `foreign_name` (`compiler/syntax/parse_foreign.blood:555`) does not list the globals, at `f5d52e8a` (read, not run). The unrelated suggestion for `Math` looks fixed there by #4360
- **Existing issues checked:** #4166 and #4287 (merged PRs that extended these tables), #4360 (merged; by reading, it drops the wrong guess for `Math` on `dev`), #697 and #4453 (open PRs that edit the same table or function, for `to_owned` and for `Vec` methods on arrays; neither covers these names), #2437 and #2449 (other wrong or empty messages for unknown methods); searches: `startsWith`, `includes`, `toFixed`, `no method`, `parseFloat`, `Math\.`, `JSON\.`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Two small packages, because an unknown name stops the check before it looks at methods.

`methods/package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`methods/main.blood`:

```blood
namespace repro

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
fn k(m: Map<str, u64>) -> bool { m.has("x") }
fn l(mut m: Map<str, u64>) { m.set("x", 1) }
fn n(mut m: Map<str, u64>) { m.delete("x") }
fn o(x: f64) -> str { x.toFixed(2) }
fn p(x: f64) -> str { x.toString() }
```

`globals/package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`globals/main.blood`:

```blood
namespace repro

fn a(x: f64) -> f64 { Math.sin(x) }
fn b(s: str) -> f64 { parseFloat(s) }
fn c(n: u64) -> str { JSON.stringify(n) }
```

**Command**

```sh
(cd methods && blood check)
(cd globals && blood check)
```

**Expected vs actual**

- Expected: the Blood spelling, as `.to_lowercase`, `.contains_key`, `.len` and `console.log` get in this version.
- Actual: "no method `.startsWith` on `str`" and nothing more. `v.length` says "no `length` field on std.Vec: it has `items`", and `Math` gets an unrelated suggestion.

| You write | Blood spelling |
|---|---|
| `s.includes("x")` | `s.contains("x")` |
| `s.startsWith("x")` | `s.starts_with("x")` |
| `s.toUpperCase()` | `s.upper()` |
| `s.indexOf("x")` | `s.find("x")?`, which fails with `NotFound` |
| `s.length`, `v.length`, `v.size()` | `s.len()`, `v.len()` |
| `v.first()`, `v.last()` | `v[0]`, `v[v.len() - 1]` |
| `v.join(",")` | `std.text.join(v, ",")` |
| `m.has(k)`, `m.set(k, x)`, `m.delete(k)` | `m.contains(k)`, `m.insert(k, x)`, `m.remove(k)` |
| `x.toFixed(2)` | `std.text.fmt_f64_fixed(x, 2)` |
| `x.toString()` | `"$x"` |
| `Math.sin(x)` | `x.sin()` |
| `parseFloat(s)` | `std.num.parse_f64(s)?` |
| `JSON.stringify(x)` | `std.json.encode(x)` |

<details><summary>Full output</summary>

```text
$ (cd methods && blood check)
[check] rejected dot_call: no method `.includes` on `str` (repro.a) at main.blood:3:24 (expr 0)
 --> main.blood:3:24
  |
3 | fn a(s: str) -> bool { s.includes("x") }
[check] rejected dot_call: no method `.startsWith` on `str` (repro.b) at main.blood:4:24 (expr 0)
 --> main.blood:4:24
  |
4 | fn b(s: str) -> bool { s.startsWith("x") }
[check] rejected dot_call: no method `.toUpperCase` on `str` (repro.c) at main.blood:5:23 (expr 0)
 --> main.blood:5:23
  |
5 | fn c(s: str) -> str { s.toUpperCase() }
[check] rejected dot_call: no method `.indexOf` on `str` (repro.d) at main.blood:6:23 (expr 0)
 --> main.blood:6:23
  |
6 | fn d(s: str) -> u64 { s.indexOf("x") }
[check] rejected unknown_field: no `length` field on this type: use one of the type's fields, and `show` the type to list them (repro.e) at main.blood:7:23 (expr 0)
 --> main.blood:7:23
  |
7 | fn e(s: str) -> u64 { s.length }
[check] rejected unknown_field: no `length` field on std.Vec: it has `items` (repro.f) at main.blood:8:28 (expr 0)
 --> main.blood:8:28
  |
8 | fn f(v: Vec<u64>) -> u64 { v.length }
[check] rejected dot_call: no method `.size` on `std.Vec<u64>` (repro.g) at main.blood:9:28 (expr 0)
 --> main.blood:9:28
  |
9 | fn g(v: Vec<u64>) -> u64 { v.size() }
[check] rejected dot_call: no method `.first` on `std.Vec<u64>` (repro.h) at main.blood:10:28 (expr 0)
  --> main.blood:10:28
   |
10 | fn h(v: Vec<u64>) -> u64 { v.first() }
[check] rejected dot_call: no method `.last` on `std.Vec<u64>` (repro.i) at main.blood:11:28 (expr 0)
  --> main.blood:11:28
   |
11 | fn i(v: Vec<u64>) -> u64 { v.last() }
[check] rejected dot_call: no method `.join` on `std.Vec<str>` (repro.j) at main.blood:12:28 (expr 0)
  --> main.blood:12:28
   |
12 | fn j(v: Vec<str>) -> str { v.join(",") }
[check] rejected dot_call: no method `.has` on `std.Map<str, u64>` (repro.k) at main.blood:13:34 (expr 0)
  --> main.blood:13:34
   |
13 | fn k(m: Map<str, u64>) -> bool { m.has("x") }
[check] rejected dot_call: no method `.set` on `std.Map<str, u64>` (repro.l) at main.blood:14:30 (expr 0)
  --> main.blood:14:30
   |
14 | fn l(mut m: Map<str, u64>) { m.set("x", 1) }
[check] rejected dot_call: no method `.delete` on `std.Map<str, u64>` (repro.n) at main.blood:15:30 (expr 0)
  --> main.blood:15:30
   |
15 | fn n(mut m: Map<str, u64>) { m.delete("x") }
[check] rejected dot_call: no method `.toFixed` on `f64` (repro.o) at main.blood:16:23 (expr 0)
  --> main.blood:16:23
   |
16 | fn o(x: f64) -> str { x.toFixed(2) }
[check] rejected dot_call: no method `.toString` on `f64` (repro.p) at main.blood:17:23 (expr 0)
  --> main.blood:17:23
   |
17 | fn p(x: f64) -> str { x.toString() }
error: 15 definition(s) refused
[exit 1]
$ (cd globals && blood check)
[load] rejected unbound_name: Math is not bound; did you mean std.fs_ops.TempFile.path or std.json.Bad.path or std.test.TempDir.path? (main.blood) at main.blood:3:23
 --> main.blood:3:23
  |
3 | fn a(x: f64) -> f64 { Math.sin(x) }
[load] rejected unbound_name: parseFloat (main.blood) at main.blood:4:23
 --> main.blood:4:23
  |
4 | fn b(s: str) -> f64 { parseFloat(s) }
[load] rejected unbound_name: JSON (main.blood) at main.blood:5:23
 --> main.blood:5:23
  |
5 | fn c(n: u64) -> str { JSON.stringify(n) }
[exit 1]
```

</details>

**Why it matters**
Most of these are JavaScript names; `.size()`, `.first()` and `.last()` come from other languages. I tried them on purpose and did not count how often they come up, so please weigh them against your own evals. On `dev`, `dot_call_hint` lets `to_upper` share the `to_uppercase` row (read, not run). `toUpperCase` could do the same, and `toString` could share the `to_string` row.

**Workaround**
The table. I ran every spelling in it.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4166, #4287, #2437, #2449. #4360 looks like it already removes the wrong guess for `Math` on `dev` (read, not run).

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
