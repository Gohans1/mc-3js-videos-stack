# [compiler] Let `blood guide` answer "what does this diagnostic code mean?"

- **Posted:** https://github.com/anomalyco/blood/issues/7813, 26 December 2026 23:00
- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** `docs/guide/topics.tsv` at `f5d52e8a` has no such topic; the full table is in `skills/blood/references/errors.md` (read, not run)
- **Existing issues checked:** #3980 (the setup prompt should point to the installed skill, which matches the compiler), #3048 (Windows: an older skill folder can stay after an upgrade or downgrade); searches: `blood explain`, `explain`, `error code`, `diagnostic code`, `errors\.md`, `guide.*topic`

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
A `blood guide errors` topic, generated from the same rows as `errors.md`. The guide is part of the program, so it matches the compiler even when the skill folder does not (#3048). If the table is too long for a guide card, `blood guide type_mismatch` could print one row.

**Alternatives**
The installed file, for someone who knows that it is there. A line in `blood guide list` that names its path would already help. A new `blood explain` command would work too, but a topic fits what exists.

**Related**
#3980, #3048

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
