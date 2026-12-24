# How to write an issue for Blood

Rules for drafts in this folder. `README.md` says how the folder is organised, and `_index.md` maps what is already filed.

## What a good one looks like

One problem, short, with a reproduction the reader can paste. These are worth reading before you write:

- [#59](https://github.com/anomalyco/blood/issues/59): the linker error, then `readelf` output that shows the exact cause.
- [#60](https://github.com/anomalyco/blood/issues/60): a difference from ripgrep on the same folder, with the root cause.
- [#126](https://github.com/anomalyco/blood/issues/126): quotes the RFC that the behaviour breaks.
- [#220](https://github.com/anomalyco/blood/issues/220): checked on Windows, with a patch that was run.
- [#1309](https://github.com/anomalyco/blood/issues/1309): a benchmark with numbers for each variant.
- [#1114](https://github.com/anomalyco/blood/issues/1114): a smaller reproduction for a problem already known.

And two that went wrong:

- [#2131](https://github.com/anomalyco/blood/issues/2131): claimed an off-by-one. Running it would have shown the limit was right.
- [#2270](https://github.com/anomalyco/blood/issues/2270): posted by an AI before the person had read it, so the author closed it. This is why every draft waits for the owner.

## Which template

| Problem | Template | Title starts with | Labels |
|---|---|---|---|
| The compiler, language, `std` or a package, including a misleading message | `compiler_bug.md` | `[compiler] `, `[std] ` or `[<package>] ` | `bug, compiler` |
| A tool in `apps/` | `bug_report.md` | `[<tool>] ` | `bug` |
| Something missing | `feature_request.md` | the area in brackets, like the others | `enhancement` |
| Documentation | none; blank issues are allowed | `[docs] ` | `documentation` |

Maintainers add the `area/...` labels.

## Before you draft

1. **Reduce it.** Remove lines until removing one more makes the problem disappear. Then make the nearest version that works, because maintainers often ask for that comparison.
2. **Reproduce it three times**, each in a new folder with a new `.blood` store.
3. **Look for a duplicate**, open and closed. Try the diagnostic code, the exact message, the function name and a plain description:

   ```sh
   cd E:/mc-webgpu/scratch/issue-writer
   node tools/q.mjs 'words|or a regex' -b    # titles, bodies and comments; -i issues only, -p pull requests only
   node tools/show.mjs 2412                  # one full thread
   ```

   That copy is from 25 December 2026. Search GitHub for anything newer: `gh search issues --repo anomalyco/blood "words"`. Check the issue→pull request list in `_index.md` too.
4. **Check `dev`.** Find the code or text in `E:\mc-webgpu\ref\blood` and note the commit. If you could only read the source and not run it, say so.
5. **Check it is not deliberate.** Read `docs/guide/traps.md`, `docs/lexicon.md`, `skills/blood/references/`, and the planned and refused lists in `_index.md`.

If an open issue already covers it but you have something new, such as a smaller case or another platform, write the draft as a comment. Put `comment-on: #1234` where the labels go.

## What not to draft

- **Security problems.** Blood takes these as private advisories. Tell the orchestrator and write nothing here. That covers safe code that crashes or corrupts memory, a missed ownership or `needs` error, a way around `caps` or `ffi`, a crash on untrusted source, and mistakes in crypto, TLS, downloads or the installer. The full list is in their `.github/SECURITY.md`.
- Anything planned, refused or deliberate.
- Requests to keep an old name or form working. Blood is pre-alpha and removes them.
- A second way to do something that already has one.
- Problems caused by our own setup, unless Blood's message or docs led us there.
- Problems in third-party packages.

## Writing it

- Keep it under about 40 lines, not counting output. Put long output in `<details>`.
- Give the exact command, the full output and the exit code.
- Never guess a cause. Name the source line if you found it. Otherwise write "Hypothesis:" and say what would confirm it.
- For speed or size, give numbers, the machine, the compiler version and the commands.
- Describe the behaviour you want, and leave the design to them. Offer a patch only if it was built and tested.
- Remove user names and private paths from output. Replace a removed path with `...`.
- Keep the note that says an AI drafted it. Their pull request template asks for that disclosure, and the owner's earlier issues carry it.

## Template

Name the file with a short slug, such as `run-file-without-main.md`. The part above the line is for the owner and is not posted.

````markdown
# [area] What happens, in one line

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `path/file.blood:123` at `efa5782b` (read, not run)
- **Existing issues checked:** #1234 (why it differs), #2345 (why it differs); searches: `words`, `words`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

```blood
```

**Command**

```sh
```

**Expected vs actual**
- Expected:
- Actual (full output and exit code):

```text
```

**Why it matters**

**Workaround**

**Kind**

**Related**
#1234

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
````

For a feature request, replace the sections from "Minimal reproduction" to "Kind" with Problem, Proposed behavior and Alternatives. Keep a reproduction if there is something to run.
