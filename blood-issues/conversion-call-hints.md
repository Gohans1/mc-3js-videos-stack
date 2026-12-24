# `f32(n)`, `i32(x)`, `u64(x)` and `str(n)` as conversions

- **Comment:** `comment-on: #2414`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** the wrong "did you mean" looks fixed by #4118 (`compiler/resolve/near_bound.blood:198-204`), and `foreign_name` (`compiler/syntax/parse_foreign.blood:555`) has no answer for these names, at `6ac2b7e6` (read, not run)
- **Existing issues checked:** #2414 (a comment there shows `f64("12")`, names `parse_f64` and `.to_f64()`, and suggests a conversion hint), #3845 and #4118 (unrelated suggestions); searches: `is not bound`, `did you mean`, `f32\(`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

More names for the conversion hint suggested above. On 0.0.22 the other number types and `str` behave like `f64("12")`:

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`main.blood`:

```blood
namespace repro

fn ratio(n: u64) -> f32 { f32(n) }
fn signed(x: f32) -> i32 { i32(x) }
fn count(x: f32) -> u64 { u64(x) }
fn label(n: u64) -> str { str(n) }
```

**Command**

```sh
blood check
```

```text
$ blood check
[load] rejected unbound_name: f32 is not bound; did you mean std.json.Writer.f32? (main.blood) at main.blood:3:27
 --> main.blood:3:27
  |
3 | fn ratio(n: u64) -> f32 { f32(n) }
[load] rejected unbound_name: i32 is not bound; did you mean std.json.Writer.f32? (main.blood) at main.blood:4:28
 --> main.blood:4:28
  |
4 | fn signed(x: f32) -> i32 { i32(x) }
[load] rejected unbound_name: u64 is not bound; did you mean std.json.Writer.u64? (main.blood) at main.blood:5:27
 --> main.blood:5:27
  |
5 | fn count(x: f32) -> u64 { u64(x) }
[load] rejected unbound_name: str is not bound; did you mean std.json.Writer.str? (main.blood) at main.blood:6:27
 --> main.blood:6:27
  |
6 | fn label(n: u64) -> str { str(n) }
[exit 1]
```

From reading `dev`, #4118 removes these wrong suggestions, but then nothing says how to convert. These work:

| You write | Blood spelling |
|---|---|
| `f32(n)` | `n.to_f32()` |
| `i32(x)` | `x.to_i32()` |
| `u64(x)` | `x.to_u64()` |
| `str(n)` | `"$n"` |

`f32(n)` and `i32(x)` are also how WGSL converts, so people who write shaders will try them.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
