# [compiler] No hint for `===`, `!==`, `**`, `): T {`, `async fn` and `typeof`

- **Posted:** https://github.com/anomalyco/blood/issues/5817#issuecomment-8096951795, 26 December 2026 22:46
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/words.blood:139,151` and `compiler/syntax/parse/item.blood:83,342`; `compiler/syntax/parse_foreign.blood` has no entry for these at `f5d52e8a` (read, not run)
- **Existing issues checked:** #4287, #4166, #3257 and #642 (merged PRs that added similar hints); searches: `===`, `typeof`, `async fn`, `return type`, `\*\*`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

Each function goes in its own file, because a syntax error stops the rest of a file:

```sh
w() { printf 'namespace repro;\n%s\n' "$2" > "$1.blood"; }
w a_equal 'fn same(a: u64, b: u64) -> bool { a === b }'
w b_not_equal 'fn differ(a: u64, b: u64) -> bool { a !== b }'
w c_power 'fn square(x: f32) -> f32 { x ** 2.0 }'
w d_return 'fn next(n: u64): u64 { n + 1 }'
w e_async 'async fn load() -> u64 { 1 }'
w f_typeof 'fn is_int(n: u64) -> bool { typeof n == "u64" }'
w g_control 'fn up(n: u64) -> u64 { let i = n; i++; i }'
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
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (a_equal.blood) at a_equal.blood:2:39
 --> a_equal.blood:2:39
  |
2 | fn same(a: u64, b: u64) -> bool { a === b }
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (b_not_equal.blood) at b_not_equal.blood:2:41
 --> b_not_equal.blood:2:41
  |
2 | fn differ(a: u64, b: u64) -> bool { a !== b }
[load] rejected syntax_error: expected an unescaped identifier (1 to 128 bytes) (c_power.blood) at c_power.blood:2:31
 --> c_power.blood:2:31
  |
2 | fn square(x: f32) -> f32 { x ** 2.0 }
[load] rejected syntax_error: expected braced item body (d_return.blood) at d_return.blood:2:16
 --> d_return.blood:2:16
  |
2 | fn next(n: u64): u64 { n + 1 }
[load] rejected syntax_error: unsupported item (e_async.blood) at e_async.blood:2:1
 --> e_async.blood:2:1
  |
2 | async fn load() -> u64 { 1 }
[load] rejected syntax_error: expected a newline or ';' (f_typeof.blood) at f_typeof.blood:2:36
 --> f_typeof.blood:2:36
  |
2 | fn is_int(n: u64) -> bool { typeof n == "u64" }
[load] rejected syntax_error: Blood has no `++`: write `i += 1` (g_control.blood) at g_control.blood:2:37
 --> g_control.blood:2:37
  |
2 | fn up(n: u64) -> u64 { let i = n; i++; i }
[exit 1]
```

</details>

**Why it matters**
These forms come from TypeScript, JavaScript, Python and Rust. The hints for `await`, `if let`, `? :` and `++` already answer that kind of mistake very well. I tried these forms on purpose and did not count how often they come up, so please weigh them against your own evals.

**Workaround**
The forms in the last column of the table; `typeof` has none. No `blood guide` topic mentions `async`, `typeof` or `.pow`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#4287, #4166, #3257, #642

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
