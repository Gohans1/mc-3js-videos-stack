# [compiler] No hint for `===`, `!==`, `**`, `): T {`, `async fn` and `typeof`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/words.blood:139,151` and `compiler/syntax/parse/item.blood:83,342`; `compiler/syntax/parse_foreign.blood` has no entry for these at `efa5782b` (read, not run)
- **Existing issues checked:** #4166, #3257 and #642 (merged PRs that added similar hints); searches: `===`, `typeof`, `async fn`, `return type`, `\*\*`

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
fn same(a: u64, b: u64) -> bool { a === b }
fn differ(a: u64, b: u64) -> bool { a !== b }
fn square(x: f32) -> f32 { x ** 2.0 }
fn next(n: u64): u64 { n + 1 }
async fn load() -> u64 { 1 }
fn is_int(n: u64) -> bool { typeof n == "u64" }
fn up(n: u64) -> u64 { let i = n; i++; i }
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: a hint that names the Blood form, as `i++` gets.
- Actual: general parser messages.

| You write | It says | It could say |
|---|---|---|
| `a === b` | expected an unescaped identifier (1 to 128 bytes) | `===` is `==` |
| `a !== b` | expected an unescaped identifier (1 to 128 bytes) | `!==` is `!=` |
| `x ** 2.0` | expected an unescaped identifier (1 to 128 bytes) | a power is `x.pow(2.0)` |
| `fn next(n: u64): u64 {` | expected braced item body | the return type follows `->` |
| `async fn load()` | unsupported item | Blood has no `async`: write `fn` |
| `typeof n` | expected a newline or ';' | Blood has no `typeof` |
| `i++` (control) | Blood has no `++`: write `i += 1` | |

<details><summary>Full output</summary>

```text
$ blood check
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (a_equal.blood) at a_equal.blood:3:39
 --> a_equal.blood:3:39
  |
3 | fn same(a: u64, b: u64) -> bool { a === b }
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (b_not_equal.blood) at b_not_equal.blood:3:41
 --> b_not_equal.blood:3:41
  |
3 | fn differ(a: u64, b: u64) -> bool { a !== b }
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (c_power.blood) at c_power.blood:3:31
 --> c_power.blood:3:31
  |
3 | fn square(x: f32) -> f32 { x ** 2.0 }
[load] rejected syntax_error: expected braced item body (d_return_type.blood) at d_return_type.blood:3:16
 --> d_return_type.blood:3:16
  |
3 | fn next(n: u64): u64 { n + 1 }
[load] rejected syntax_error: unsupported item (e_async.blood) at e_async.blood:3:1
 --> e_async.blood:3:1
  |
3 | async fn load() -> u64 { 1 }
[load] rejected syntax_error: expected a newline or ';' (f_typeof.blood) at f_typeof.blood:3:36
 --> f_typeof.blood:3:36
  |
3 | fn is_int(n: u64) -> bool { typeof n == "u64" }
[load] rejected syntax_error: Blood has no `++`: write `i += 1` (g_known_increment.blood) at g_known_increment.blood:3:37
 --> g_known_increment.blood:3:37
  |
3 | fn up(n: u64) -> u64 { let i = n; i++; i }
[exit 1]
```

</details>

**Why it matters**
These are common habits for anyone coming from TypeScript, JavaScript or Python. The hints for `await`, `if let`, `? :` and `++` answer the same reader very well, and these fall just outside them.

**Workaround**
Look the form up in `blood guide language`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4166, #3257, #642

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
