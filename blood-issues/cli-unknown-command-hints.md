# [cli] Suggest the nearest command or flag after a typing mistake, and answer `install`, `remove`, `format` and `docs`

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **On dev:** `compiler/drive/cli_parse.blood:1331-1370` at `v0.0.23`, `:1456-1496` at `f97bd0e1` (`unknown_verb_hint` and the two error texts) has neither (read, not run)
- **Existing issues checked:** #321 (open: run `blood-<verb>` programs for unknown commands, keeping today's hints when there is none), #1166 (open: add `blood fmt`), #4508 (open: `blood build` errors that name a flag the user did not type), #2480 (fixed: a wrong suggestion from `std.cli`, so the matching exists there); searches: `unknown command`, `unknown flag`, `did you mean`, `typo`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
An unknown command or flag prints the error and then the usage text, so the reader has to find the difference. `add`, `init`, `doc` and `fmt` get a short, exact answer, but their closest neighbours do not.

**Command**

```sh
blood chekc
blood build --relase
blood build --output x.exe
blood install
blood remove
blood uninstall
blood format
blood docs
blood add
blood fmt
```

`...` stands for the usage text. The last two commands are controls.

```text
$ blood chekc
unknown command 'chekc'
...
[exit 2]
$ blood build --relase
unknown flag '--relase'
...
[exit 2]
$ blood build --output x.exe
unknown flag '--output'
...
[exit 2]
$ blood install
unknown command 'install'
...
[exit 2]
$ blood remove
unknown command 'remove'
...
[exit 2]
$ blood uninstall
unknown command 'uninstall'
...
[exit 2]
$ blood format
unknown command 'format'
...
[exit 2]
$ blood docs
unknown command 'docs'
...
[exit 2]
$ blood add
unknown command 'add'
did you mean 'blood pkg add'?
...
[exit 2]
$ blood fmt
unknown command 'fmt'
formatting is not implemented yet
...
[exit 2]
```

**Proposed behavior**
- One line before the usage when a known name is close: "did you mean `blood check`?", "did you mean `--release`?". Programs that use `std.cli` already get "a similar argument exists".
- For `--output`: "the output path is `-o`".
- Rows next to `add` and `fmt`. This is the small part, and it can be done alone:

| Command | Hint |
|---|---|
| `install` | did you mean `blood pkg add` (a dependency) or `blood toolchain install` (a compiler; not on Windows yet)? |
| `remove`, `uninstall` | did you mean `blood pkg remove`? |
| `format` | the same answer as `fmt` |
| `docs` | did you mean `blood guide` or `blood show --docs`? |

**Alternatives**
Reading the usage text, which works but is slower.

**Related**
#321, #1166, #4508, #2480

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
