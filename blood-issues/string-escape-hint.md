# [compiler] "unknown literal escape" for `"C:\Projects"` and `"\d+"` does not mention `\\` or raw strings

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `compiler/syntax/parse/string/scan.blood:71,90` at `efa5782b` (read, not run)
- **Existing issues checked:** none about this message; searches: `unknown literal escape`, `braced Unicode`, `raw string`, `backslash`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Each constant is in its own file, after `namespace repro`:

```blood
const DIR: str = "C:\Projects\demo"
const NUMBER: str = "\d+"
const E_ACUTE: str = "\u00e9"
const PRICE: str = "\$5"
```

**Command**

```sh
blood check
```

**Expected vs actual**

- Expected: the message names the escape and gives both answers, for example "`\P` is not an escape: write `\\` for a backslash, or use a raw string, `r"C:\Projects"`". For the third, "write `\u{e9}`".
- Actual: "unknown literal escape" and "expected braced Unicode scalar". The last constant is a control with a good message.

```text
$ blood check
[load] rejected syntax_error: `\$` is not an escape: write `$$` for a literal `$` in a string (`"$$name"` is `$name`), or `'$'` as a character (dollar.blood) at dollar.blood:3:21
 --> dollar.blood:3:21
  |
3 | const PRICE: str = "\$5"
[load] rejected syntax_error: expected braced Unicode scalar (json.blood) at json.blood:3:23
 --> json.blood:3:23
  |
3 | const E_ACUTE: str = "\u00e9"
[load] rejected syntax_error: unknown literal escape (path.blood) at path.blood:3:21
 --> path.blood:3:21
  |
3 | const DIR: str = "C:\Projects\demo"
[load] rejected syntax_error: unknown literal escape (regex.blood) at regex.blood:3:22
 --> regex.blood:3:22
  |
3 | const NUMBER: str = "\d+"
[exit 1]
```

**Why it matters**
Windows paths and regular expressions are where most people first type a backslash. Raw strings solve both, but the message does not say that Blood has them. The `\$` message comes from the same function and shows how helpful it can be.

**Workaround**
`r"C:\Projects\demo"` or `"C:\\Projects\\demo"`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
None.

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
