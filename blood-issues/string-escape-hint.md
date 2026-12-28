# [compiler] "unknown literal escape" for `"C:\Projects"` and `"\d+"` does not mention `\\` or raw strings

- **Posted:** https://github.com/anomalyco/blood/issues/7754, 26 December 2026 22:26
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/string/scan.blood:71,90`; `compiler/syntax/parse_string_tests.blood:214` asserts "unknown literal escape", at `f5d52e8a` (read, not run)
- **Existing issues checked:** none about this message; searches: `unknown literal escape`, `braced Unicode`, `raw string`, `backslash`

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

Each constant goes in its own file, because a syntax error stops the rest of a file:

```sh
w() { printf 'namespace repro;\n%s\n' "$2" > "$1.blood"; }
w path 'const DIR: str = "C:\Projects\demo"'
w regex 'const NUMBER: str = "\d+"'
w unicode 'const E_ACUTE: str = "\u00e9"'
w dollar 'const PRICE: str = "\$5"'
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the message names the escape and gives both answers, for example "`\P` is not an escape: write `\\` for a backslash, or use a raw string, `r"C:\Projects"`". For `\u00e9`: "write `\u{e9}`".
- Actual: "unknown literal escape" and "expected braced Unicode scalar". `\$` is a control: it has a good message.

```text
$ blood check
[load] rejected syntax_error: `\$` is not an escape: write `$$` for a literal `$` in a string (`"$$name"` is `$name`), or `'$'` as a character (dollar.blood) at dollar.blood:2:21
 --> dollar.blood:2:21
  |
2 | const PRICE: str = "\$5"
[load] rejected syntax_error: unknown literal escape (path.blood) at path.blood:2:21
 --> path.blood:2:21
  |
2 | const DIR: str = "C:\Projects\demo"
[load] rejected syntax_error: unknown literal escape (regex.blood) at regex.blood:2:22
 --> regex.blood:2:22
  |
2 | const NUMBER: str = "\d+"
[load] rejected syntax_error: expected braced Unicode scalar (unicode.blood) at unicode.blood:2:23
 --> unicode.blood:2:23
  |
2 | const E_ACUTE: str = "\u00e9"
[exit 1]
```

**Why it matters**
Windows paths and regular expressions need backslashes. Raw strings solve both, but the message does not say that Blood has them. The `\$` message comes from the same function and shows how helpful it can be.

**Workaround**
`r"C:\Projects\demo"` or `"C:\\Projects\\demo"`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
None.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
