# [compiler] Let `blood guide` answer "what does this diagnostic code mean?"

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** `docs/guide/topics.tsv` at `v0.0.23` and `f028655c` has no such topic; the full table is in `skills/blood/references/errors.md`, still 92 rows (read, not run)
- **Existing issues checked:** #3980 (the setup prompt should point to the installed skill, which matches the compiler), #3048 (fixed; on Windows an older skill folder could stay after an upgrade); searches: `blood explain`, `explain`, `error code`, `diagnostic code`, `errors\.md`, `guide.*topic`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
A refusal from the compiler carries a code, such as `type_mismatch` or `argument_arity_mismatch`. Blood ships a good table of 92 codes, each with its meaning and fix: `share/blood/skill/references/errors.md` in the 0.0.22 Windows install. I found no command that shows it, and neither `blood --help-all` nor any `blood guide` topic says that it is there. All `blood guide` topics together name 32 of the 92 codes.

**Command**

```sh
blood explain type_mismatch
blood guide errors
```

`...` stands for the usage text.

```text
$ blood explain type_mismatch
unknown command 'explain'
...
[exit 2]
$ blood guide errors
guide wants topic 'overview', 'std', 'list', or a topic from 'blood guide list' (or omit for overview), not 'errors'
...
[exit 2]
```

**Proposed behavior**
A `blood guide errors` topic, generated from the same rows as `errors.md`. The guide is part of the program, so it always matches the compiler. If the table is too long for a guide card, `blood guide type_mismatch` could print one row.

**Alternatives**
The installed file, for someone who knows that it is there. A line in `blood guide list` that names its path would already help. A new `blood explain` command would work too, but a topic fits what exists.

**Related**
#3980

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
