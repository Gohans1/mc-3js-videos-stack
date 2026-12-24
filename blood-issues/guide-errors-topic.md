# [compiler] Let `blood guide` answer "what does this diagnostic code mean?"

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** `docs/guide/topics.tsv` at `6ac2b7e6` has no such topic; the full table is in `skills/blood/references/errors.md` (read, not run)
- **Existing issues checked:** none; searches: `blood explain`, `explain`, `error code`, `diagnostic code`, `errors\.md`, `guide.*topic`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
Every refusal carries a code, such as `type_mismatch` or `argument_arity_mismatch`. The repository has a good table of about 90 codes, each with its meaning and fix: `skills/blood/references/errors.md`, generated from `compiler/ir/codes.blood` and `apps/bdev/skill/errors.blood`. An installed `blood` can't show it. `blood guide effects` and `blood guide traps` explain only some of the codes.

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
A `blood guide errors` topic, generated from the same rows as `errors.md`, so there is one source and it always matches the installed compiler. If the table is too long for a guide card, `blood guide type_mismatch` could print one row.

**Alternatives**
Installing the skill, or reading the file on GitHub. Either can be from another version than the compiler. A new `blood explain` command would work too, but a topic fits what exists.

**Related**
None.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
