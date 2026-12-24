# [cli] Hints for `install`, `remove`, `uninstall`, `format`, `clean` and `docs`, next to `add`, `fmt` and `doc`

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** the table is `unknown_verb_hint`, `compiler/drive/cli_parse.blood:1331-1342` at `efa5782b`, and has none of these (read, not run)
- **Existing issues checked:** none about these words; searches: `unknown command`, `did you mean`, `blood clean`, `blood install`, `blood fmt`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
`init`, `add`, `doc` and `fmt` get a short, exact answer. Their closest neighbours get only the usage text, which is left out here:

```text
unknown command 'install'
unknown command 'remove'
unknown command 'uninstall'
unknown command 'format'
unknown command 'clean'
unknown command 'docs'
unknown command 'init'
did you mean 'blood new'?
unknown command 'add'
did you mean 'blood pkg add'?
unknown command 'doc'
did you mean 'blood show --docs'?
unknown command 'fmt'
formatting is not implemented yet
```

**Proposed behavior**
Rows in the same table:

| Command | Hint |
|---|---|
| `install` | did you mean `blood pkg add` (a dependency) or `blood toolchain install` (a compiler)? |
| `remove`, `uninstall` | did you mean `blood pkg remove`? |
| `format` | formatting is not implemented yet |
| `clean` | did you mean `blood cache prune`? |
| `docs` | did you mean `blood guide` or `blood show --docs`? |

**Alternatives**
Leaving it as it is: the usage text does list `pkg` and `toolchain`.

**Related**
None.

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
