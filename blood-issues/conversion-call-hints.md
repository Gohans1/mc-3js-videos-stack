# [compiler] No hint for `f32(n)`, `str(n)`, `Math.sin(x)`, `parseFloat(s)` and `JSON.stringify(x)`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** the wrong suggestions look fixed (#4118, `compiler/resolve/near_bound.blood:195-204`), but these names still have no entry in `foreign_name`, `compiler/syntax/parse_foreign.blood:555`, at `efa5782b` (read, not run)
- **Existing issues checked:** #3845 (unrelated `std` names suggested for short ones; this asks for the right answer), #4118 (its fix); searches: `is not bound`, `did you mean`, `parseFloat`, `Math\.`, `f32\(`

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
fn ratio(n: u64) -> f32 { f32(n) }
fn signed(x: f32) -> i32 { i32(x) }
fn count(x: f32) -> u64 { u64(x) }
fn label(n: u64) -> str { str(n) }
fn wave(x: f32) -> f32 { Math.sin(x) }
fn read(s: str) -> f64 { parseFloat(s) }
fn save(n: u64) -> str { JSON.stringify(n) }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the Blood spelling, as `len(x)`, `append(xs, x)` and `console.log` get from `foreign_name`.
- Actual: a wrong suggestion or none.

| You write | 0.0.22 says | Blood spelling |
|---|---|---|
| `f32(n)` | did you mean std.json.Writer.f32? | `n.to_f32()` |
| `i32(x)` | did you mean std.json.Writer.f32? | `x.to_i32()` |
| `u64(x)` | did you mean std.json.Writer.u64? | `x.to_u64()` |
| `str(n)` | did you mean std.json.Writer.str? | `"$n"` |
| `Math.sin(x)` | did you mean std.fs_ops.TempFile.path or … | `x.sin()` |
| `parseFloat(s)` | (no suggestion) | `std.num.parse_f64(s)?` |
| `JSON.stringify(n)` | (no suggestion) | `std.json.encode(n)` |

<details><summary>Full output</summary>

```text
$ blood check
[load] rejected unbound_name: f32 is not bound; did you mean std.json.Writer.f32? (a_f32.blood) at a_f32.blood:3:27
 --> a_f32.blood:3:27
  |
3 | fn ratio(n: u64) -> f32 { f32(n) }
[load] rejected unbound_name: i32 is not bound; did you mean std.json.Writer.f32? (b_i32.blood) at b_i32.blood:3:28
 --> b_i32.blood:3:28
  |
3 | fn signed(x: f32) -> i32 { i32(x) }
[load] rejected unbound_name: u64 is not bound; did you mean std.json.Writer.u64? (c_u64.blood) at c_u64.blood:3:27
 --> c_u64.blood:3:27
  |
3 | fn count(x: f32) -> u64 { u64(x) }
[load] rejected unbound_name: str is not bound; did you mean std.json.Writer.str? (d_str.blood) at d_str.blood:3:27
 --> d_str.blood:3:27
  |
3 | fn label(n: u64) -> str { str(n) }
[load] rejected unbound_name: Math is not bound; did you mean std.fs_ops.TempFile.path or std.json.Bad.path or std.test.TempDir.path? (e_math.blood) at e_math.blood:3:26
 --> e_math.blood:3:26
  |
3 | fn wave(x: f32) -> f32 { Math.sin(x) }
[load] rejected unbound_name: parseFloat (f_parse.blood) at f_parse.blood:3:26
 --> f_parse.blood:3:26
  |
3 | fn read(s: str) -> f64 { parseFloat(s) }
[load] rejected unbound_name: JSON (g_json.blood) at g_json.blood:3:26
 --> g_json.blood:3:26
  |
3 | fn save(n: u64) -> str { JSON.stringify(n) }
[exit 1]
```

</details>

**Why it matters**
Converting a number is one of the first things numeric code needs, and `f32(n)` is how WGSL and Swift-like languages write it. On `dev` the wrong suggestions are gone, which is better, but the reader still has to search for `.to_f32()`.

**Workaround**
The spellings in the last column. I ran all of them.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#3845, #4118

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
