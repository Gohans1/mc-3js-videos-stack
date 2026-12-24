# [cli] Suggest the nearest command or flag for a typing mistake, as `std.cli` does

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** `compiler/drive/cli_parse.blood:1331-1370` at `efa5782b` has no such suggestion (read, not run)
- **Existing issues checked:** #2480 (fixed, a wrong suggestion from `std.cli`, so the matching exists there); searches: `unknown command`, `unknown flag`, `did you mean`, `typo`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
A mistyped command or flag prints the error and then the usage text, so the reader has to find the difference:

```text
$ blood chekc
unknown command 'chekc'
$ blood tset
unknown command 'tset'
$ blood biuld
unknown command 'biuld'
$ blood build --output x.exe
unknown flag '--output'
$ blood build --out x.exe
unknown flag '--out'
$ blood build --relase
unknown flag '--relase'
$ blood test --relase
unknown flag '--relase'
```

The usage is left out here; each command exits 2. `--output` and `--out` are common guesses for `-o`.

**Proposed behavior**
One extra line before the usage, such as "did you mean `blood check`?" or "did you mean `--release`?". Programs that use `std.cli` already get this. For `--output` and `--out`: "the output path is `-o`".

**Alternatives**
Reading the usage text, which works but is slower.

**Related**
#2480

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
