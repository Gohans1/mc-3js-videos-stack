# [compiler] `test "x" needs { std.sys.Fs } {` says "expected braced item body" and does not mention `provide`

- **Posted:** https://github.com/anomalyco/blood/issues/7657, 26 December 2026 21:28
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/item.blood:83`; `compiler/syntax/parse_item_tests.blood:385` asserts this text at `f5d52e8a` (read, not run)
- **Existing issues checked:** #334 and #2573 (the same message in two other places, both fixed, by #642 and #3257); searches: `expected braced item body`, `test.*needs`, `provide.*test`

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

Each test goes in its own file, because a syntax error stops the rest of a file:

```sh
w() { printf 'namespace repro;\n%s\n' "$2" > "$1.blood"; }
w needs 'test "reads" needs { std.sys.Fs } { assert std.sys.Fs.exists("package.blood")? }'
w fails 'test "parses" fails { std.Malformed } { assert std.num.parse_i64("7")? == 7 }'
w control 'test "control" provide { std.sys.SystemFs } { assert std.sys.Fs.exists("package.blood")? }'
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: something like "a test has no `needs`: write `test "reads" provide { std.sys.SystemFs } { .. }`" and "a test has no `fails`: leave it out".
- Actual: "expected braced item body" for the first two. The third is accepted.

```text
$ blood check
[load] rejected syntax_error: expected braced item body (fails.blood) at fails.blood:2:15
 --> fails.blood:2:15
  |
2 | test "parses" fails { std.Malformed } { assert std.num.parse_i64("7")? == 7 }
[load] rejected syntax_error: expected braced item body (needs.blood) at needs.blood:2:14
 --> needs.blood:2:14
  |
2 | test "reads" needs { std.sys.Fs } { assert std.sys.Fs.exists("package.blood")? }
[exit 1]
```

**Why it matters**
A function that uses `std.sys.Fs` says `needs { std.sys.Fs }`, so I tried the same on a test. The answer is one word away, and nothing in the message leads there.

**Workaround**
`provide` in place of `needs`, as in the third test, and no `fails`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#334, #2573

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
