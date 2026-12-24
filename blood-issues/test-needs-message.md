# [compiler] `test "x" needs { std.sys.Fs } {` says "expected braced item body" and does not mention `provide`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/item.blood:83`; `compiler/syntax/parse_item_tests.blood:385` asserts this text at `efa5782b` (read, not run)
- **Existing issues checked:** #334 and #2573 (the same message in two other places, both fixed); searches: `expected braced item body`, `test.*needs`, `provide.*test`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Each test is in its own file, after `namespace repro`:

```blood
test "reads a file" needs { std.sys.Fs } {
    assert std.sys.Fs.exists("package.blood")?
}
test "parses" fails { std.Malformed } {
    assert std.num.parse_i64("7")? == 7
}
test "wired" {
    provide { std.sys.SystemFs } { assert std.sys.Fs.exists("package.blood")? }
}
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: something like "a test has no `needs`: wrap the body in `provide { std.sys.SystemFs } { .. }`" and "a test has no `fails`: leave it out".
- Actual: "expected braced item body" for both. The third test is accepted.

```text
$ blood check
[load] rejected syntax_error: expected braced item body (fails.blood) at fails.blood:3:15
 --> fails.blood:3:15
  |
3 | test "parses" fails { std.Malformed } {
[load] rejected syntax_error: expected braced item body (needs.blood) at needs.blood:3:21
 --> needs.blood:3:21
  |
3 | test "reads a file" needs { std.sys.Fs } {
[exit 1]
```

**Why it matters**
Every function that reads a file says `needs { std.sys.Fs }`, so writing it on a test is a natural guess. The answer is a different construct, and nothing in the message leads there.

**Workaround**
`provide` inside the test, as in the third one, and no `fails`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#334, #2573

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
