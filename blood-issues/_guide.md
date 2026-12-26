# How to write an issue for Blood

Rules for drafts in this folder. `README.md` says how the folder is organised, and `_index.md` maps what is already filed. Most drafts start from a friction note in `docs/port/friction/<category>.md`.

## What a good one looks like

One problem, short, with a reproduction the reader can paste. These are worth reading before you write:

- [#59](https://github.com/anomalyco/blood/issues/59): the linker error, then `readelf` output that shows the exact cause.
- [#60](https://github.com/anomalyco/blood/issues/60): a difference from ripgrep on the same folder, with the root cause.
- [#126](https://github.com/anomalyco/blood/issues/126): quotes the RFC that the behaviour breaks.
- [#220](https://github.com/anomalyco/blood/issues/220): checked on Windows, with a patch that was run.
- [#1309](https://github.com/anomalyco/blood/issues/1309): a benchmark with numbers for each variant.

[#1114](https://github.com/anomalyco/blood/issues/1114) shows what makes a good **comment**: a smaller reproduction for a problem already known. It was filed as an issue, and closed as a duplicate.

And two that went wrong:

- [#2131](https://github.com/anomalyco/blood/issues/2131): claimed an off-by-one. Running it would have shown the limit was right.
- [#2270](https://github.com/anomalyco/blood/issues/2270): posted by an AI before the person had read it, so the author closed it. So every draft says openly that an AI agent found it, a second agent reviews it, and nothing claims that a person checked it.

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
2. **Reproduce it three times**, each in a new folder with a new `.blood` store. `check.blood` does this from the draft itself (see "Prove the reproduction"). Run one control too: the nearest program that works, so that the fault is not in the setup.
3. **Look for a duplicate**, open and closed. Try the diagnostic code, the exact message, the function name and a plain description:

   ```sh
   cd E:/mc-webgpu/scratch/issue-writer
   node tools/q.mjs 'words|or a regex' -b    # titles, bodies and comments; -i issues only, -p pull requests only
   node tools/show.mjs 2412                  # one full thread
   ```

   The copy is from the time that `_index.md` gives. To refresh it, move `issues/` and `prs/` aside, make both again empty, and run `node tools/fetch.mjs` (about 8 minutes). Continuing from the old cursor would add new threads but keep old open and closed states. Look through open pull requests too: `-b` searches them, and in the round of 25 December two drafts were already covered by one. Then update the numbers in `index-head.md` from `node tools/stats.mjs` and run `node tools/index.mjs <path to _index.md>`. For a quick look at newer threads: `gh search issues --repo anomalyco/blood --include-prs "words"`. Check the issue→pull request list in `_index.md` too.
4. **Read every thread you cite in full**, including the comments and the patches. Two drafts of the first round repeated something that was only in a comment or in a patch. A title is not enough to say "this one is different".
5. **Check live `dev`.** `E:\mc-webgpu\ref\blood` is a copy of commit `efa5782b` and falls behind. Never write in it or run Blood there. Find the place in that copy, then read the same file on live `dev` and cite that commit:

   ```sh
   gh api repos/anomalyco/blood/commits/dev -q .sha
   gh api "repos/anomalyco/blood/contents/std/sys.blood?ref=<sha>" -H "Accept: application/vnd.github.raw"
   ```

   If you only read the source and did not run it, say so. Read the newest release tag as well (`?ref=v0.0.23`), because a fix there changes what the draft may claim. A new release means that every draft runs again before it is posted.
6. **Check it is not deliberate.** Read `docs/guide/traps.md`, `docs/style.md` (since 0.0.23; it replaced `docs/lexicon.md` and `docs/blood-style.md`), `skills/blood/references/`, and the planned and refused lists in `_index.md`. Then search the tests of that package on `dev` for the behaviour itself. If a test asserts it, cite the test and ask for a change of the rule with the feature template: two drafts about WAV files, since withdrawn, were first written as bugs, and tests asserted both refusals.

If an open issue already covers it but you have something new, such as a smaller case or another platform, write the draft as a comment. Put `comment-on: #1234` where the labels go.

## What not to draft

- **Security problems.** Blood takes these as private advisories. Tell the orchestrator and write nothing here. Their `.github/SECURITY.md` puts anything in the repository in scope, including:
  - **Compiler:** compiled code that breaks memory safety, missed ownership or `needs` errors, ways around `caps` or `ffi` checks, and crashes on untrusted source code.
  - **Standard library and packages:** memory-safety bugs, and mistakes in cryptography, TLS, certificate validation, native bindings or the parsing of untrusted input.
  - **Command-line tools:** the tools in `apps/`, their downloads and installers, and their Homebrew and AUR packages.
  - **Build and release tooling:** anything that lets untrusted code reach release credentials or change a published file.
  - It adds: "If safe code crashes or corrupts memory, please report it privately", and "Running native code or registering callbacks without permission is a vulnerability."

  When you are not sure, treat it as security and ask.
- Anything planned, refused or deliberate.
- Requests to keep an old name or form working. Blood is pre-alpha and removes them.
- A second way to do something that already has one.
- Problems caused by our own setup, unless Blood's message or docs led us there.
- Problems in third-party packages.

## Diagnostics and syntax hints

Blood's `AGENTS.md` asks for formatting, diagnostic and syntax changes to be tested on agent evals, and #4166 and #4287 chose their hints from 500 generated programs. So say how you met the problem. If you typed the forms on purpose, say that, and never write "common" without a count. File them as soon as they are fully checked, strongest first.

## Writing it

- Keep it under about 40 lines, not counting output. Put long output in `<details>`.
- Give the exact command, the full output and the exit code.
- Include every file the reader needs. That nearly always means a `package.blood`: without one, `blood check` stops at "no Blood workspace or package found".
- For every sentence that says why something happens or what `dev` does, keep the file and line or the run that proves it. Delete the sentence if there is none.
- Never guess a cause. Name the source line if you found it. Otherwise write "Hypothesis:" and say what would confirm it.
- For speed or size, give numbers, the machine, the compiler version and the commands.
- Describe the behaviour you want, and leave the design to them. Offer a patch only if it was built and tested.
- Remove user names and private paths from output. Replace a removed path with `...`. Do not name or describe the owner's project; where context is needed, "a three.js video project" is the most to say.
- Keep the note that says an AI agent found, ran and wrote it. Their pull request template asks for that disclosure, and the owner's earlier issues carry it.

## Prove the reproduction

A stranger must be able to paste the draft into an empty folder and see the same thing. `check.blood` takes the files and commands out of the finished Markdown, runs them in three new folders, and compares the output and the exit codes. Run it from the root of this repository, with `blood` and `clang` on `PATH` and `LIB` and `INCLUDE` set. A plain shell on this computer has none of these, so load them first. `env.sh` always sets `BLOOD_JOBS=4`; set a lower value after it if you need one.

```sh
. /e/mc-webgpu/scratch/issue-writer/tools/env.sh                         # Git Bash
blood run blood-issues/check.blood -- --write blood-issues/my-draft.md   # put the real output in the draft
blood run blood-issues/check.blood -- blood-issues/[a-z]*.md              # compare all drafts
```

It first builds and runs a new program, and stops if that fails. In a draft it reads only the part below the first `---`:

- A line such as `` `main.blood`: `` just before a fenced block makes that block a file.
- `sh` blocks before `**Command**` are setup. Their output is not compared, but every line has to succeed.
- The `sh` block after `**Command**` runs line by line in one Bash shell.
- One block starts with `$ ` and is the output. Each command is repeated as `$ command`, and `[exit N]` follows its output.
- A line with only `...` stands for any number of output lines of one command, never for a command or an exit code. Say in the draft what you cut.
- The Blood and clang versions have to be the ones that ran.
- Any other block is refused, unless `- **Not run:** N (what, and how you made it)` above the `---` counts it. The checker lists those blocks, so check them by hand.
- HTML comments, `<pre>` and indented code are refused, and so is a section with nothing in it.
- The operating system under **Platform** is not compared.

The same without compiling the checker, for this shared computer: `E:/mc-webgpu/scratch/issue-writer/run23`. `bash go.sh <slug>...` runs drafts and their controls (`controls.mjs`) as one light job with the pinned Blood, `node run.mjs show <slug>...` compares, and `node update.mjs <slug>...` puts the output in.

A draft that has not run yet has `(not run yet)` in place of every output, and says so after **Reproduced:**. It is not ready to post: run `--write`, compare the result with "Actual", and correct the text.

Then read the output yourself: a match proves that the text is what Blood prints, not that the text around it is right.

## Template

Name the file with a short slug, such as `run-file-without-main.md`. The part above the line is for the owner and is not posted.

````markdown
# [area] What happens, in one line

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `path/file.blood:123` at `f5d52e8a` (read, not run)
- **Existing issues checked:** #1234 (why it differs), #2345 (why it differs); searches: `words`, `words`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0", entry: "repro.main" }
```

`main.blood`:

```blood
namespace repro
```

**Command**

```sh
blood run
```

**Expected vs actual**

- Expected:
- Actual:

```text
$ blood run
[exit 0]
```

**Why it matters**

**Workaround**

**Kind**

**Related**
#1234

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
````

For a feature request, replace the sections from "Minimal reproduction" to "Kind" with Problem, Proposed behavior and Alternatives. Keep a reproduction if there is something to run.
