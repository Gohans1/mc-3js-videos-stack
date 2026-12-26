# `f32(n)`, `i32(x)`, `u64(x)` and `str(n)` as conversions

- **Comment:** `comment-on: #2414`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** at `f97bd0e1` (read, not run) `near_kind` keeps a name whose last word matches exactly (`compiler/resolve/near_bound.blood:172-177`), and only other matches are filtered (`:219`), so `f32`, `u64` and `str` keep the wrong guess. `i32` loses it through #4360, which is in 0.0.23. `foreign_name` (`compiler/syntax/parse_foreign.blood:555`) has no answer for the four names
- **Existing issues checked:** #2414 (a comment there shows `f64("12")`, names `parse_f64` and `.to_f64()`, and suggests a conversion hint), #3845 and #4360 (unrelated suggestions), #4118 (locals and parameters only), #4944 (open PR that closes #2414; it stops the type hint for names such as `number` in calls, and leaves conversion hints "for a separate follow-up"); searches: `is not bound`, `did you mean`, `f32\(`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

Four more names for the conversion hint that the comment above suggests for scalar names in a call. On 0.0.23 `f32`, `u64` and `str` get a wrong suggestion, like `f64("12")` above, and `i32` gets none:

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
[load] rejected unbound_name: i32 (main.blood) at main.blood:4:28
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

The three suggestions remain after #4360 because `near_kind` counts `std.json.Writer.f32` as an exact match for `f32`, and the same for `u64` and `str` (from reading the source). None of the four lines says how to convert. These work:

| You write | Blood spelling |
|---|---|
| `f32(n)` | `n.to_f32()` |
| `i32(x)` | `x.to_i32()` |
| `u64(x)` | `x.to_u64()` |
| `str(n)` | `"$n"` |

`f32(n)` and `i32(x)` are also how WGSL converts. #4944 leaves conversion hints for a follow-up, so these four could go there.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
