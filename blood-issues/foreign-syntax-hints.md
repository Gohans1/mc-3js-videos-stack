# Four more spellings for the same function: `===`, `!==`, `): T {` and `typeof`

- **Comment:** `comment-on: #5817`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** still there in `compiler/syntax/parse/words.blood:139,151` and `compiler/syntax/parse/item.blood:83` at `v0.0.23`; on `f97bd0e1` the first two are at `:156,168`. `compiler/syntax/parse_foreign.blood` has no entry for these in either (read, not run)
- **Existing issues checked:** #5817 (open, with a patch, which has `**` and `async fn` but not these four), #4287, #4166, #3257 and #642 (merged PRs that added similar hints); searches: `===`, `typeof`, `return type`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

These four are not in the table above, and by reading the patch I found no case for them in it. They end in the same bare parser errors.

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

Each function goes in its own file, because a syntax error stops the rest of a file:

```sh
w() { printf 'namespace repro;\n%s\n' "$2" > "$1.blood"; }
w a_equal 'fn same(a: u64, b: u64) -> bool { a === b }'
w b_not_equal 'fn differ(a: u64, b: u64) -> bool { a !== b }'
w c_return 'fn next(n: u64): u64 { n + 1 }'
w d_typeof 'fn is_int(n: u64) -> bool { typeof n == "u64" }'
w e_control 'fn up(n: u64) -> u64 { let i = n; i++; i }'
```

**Command**

```sh
blood check
```

| You write | It says | It could say |
|---|---|---|
| `a === b` | expected an unescaped identifier (1 to 128 bytes) | `===` is `==` |
| `a !== b` | expected an unescaped identifier (1 to 128 bytes) | `!==` is `!=` |
| `fn next(n: u64): u64 {` | expected braced item body | the return type follows `->` |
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
[load] rejected syntax_error: expected braced item body (c_return.blood) at c_return.blood:2:16
 --> c_return.blood:2:16
  |
2 | fn next(n: u64): u64 { n + 1 }
[load] rejected syntax_error: expected a newline or ';' (d_typeof.blood) at d_typeof.blood:2:36
 --> d_typeof.blood:2:36
  |
2 | fn is_int(n: u64) -> bool { typeof n == "u64" }
[load] rejected syntax_error: Blood has no `++`: write `i += 1` (e_control.blood) at e_control.blood:2:37
 --> e_control.blood:2:37
  |
2 | fn up(n: u64) -> u64 { let i = n; i++; i }
[exit 1]
```

</details>

`): u64 {` and `===` are TypeScript. I tried these forms on purpose and did not count how often they come up. The first three have a direct answer; `typeof` has none.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
