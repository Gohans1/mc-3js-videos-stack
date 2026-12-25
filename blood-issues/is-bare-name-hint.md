# [compiler] `x is n && n < 9` says "n is not bound" and never shows the hint that `is` takes no bare name

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** not run yet. Met with 0.0.22 on a longer line, `word.find("=") ?? word.len() is eq && eq < word.len()`, which also had the precedence problem of #2548; the case below leaves that out
- **On dev:** still there at `v0.0.23` and `f028655c` (read, not run): the hint is in the checker (`compiler/check/pattern/refutable.blood:14,31`), and the unbound name is reported before that, while names are resolved
- **Existing issues checked:** #2548 (open; also an unbound name after `is`, but the pattern is a valid one inside `try` or `??`), #5541 (closed as its duplicate); searches: `tests a pattern`, `is not bound`, `bare name`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Two small packages, because an unbound name stops the check before the second message.

`used/package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`used/main.blood`:

```blood
namespace repro

fn short(word: str) -> u64 {
    if word.len() is n && n < 9 { n } else { 0 }
}
```

`unused/package.blood`:

```blood
Package { name: "repro", version: "0.1.0" }
```

`unused/main.blood`:

```blood
namespace repro

fn short(word: str) -> bool { word.len() is n }
```

**Command**

```sh
(cd used && blood check)
(cd unused && blood check)
```

**Expected vs actual**

- Expected: both say what the second one says, "`is` tests a pattern, not a binding", and the hint names `let`.
- Actual: the first says only that `n` is not bound.

```text
$ (cd used && blood check)
(not run yet)
$ (cd unused && blood check)
(not run yet)
```

**Why it matters**
I wrote this to give a value a name inside the condition, as `is .Some(x)` does. Whoever tries that also uses the name, so they get the first message and not the good one. When an unbound name is also a bare name after `is` in the same condition, the good hint could be shown.

**Workaround**
`let n = word.len()` before the `if`.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#2548

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
