# The same gap for a macOS target, on a Windows host

- **Posted:** https://github.com/anomalyco/blood/issues/2296#issuecomment-8096409817, 26 December 2026 22:20
- **Comment:** `comment-on: #2296`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** no hint in `compiler/drive_core/toolchain/link_toolchain.blood` covers a missing macOS SDK on another system, and `docs/targets.md:11-12` does not say that the macOS targets need one, while its iOS rows (`:21`) do say "on macOS (Xcode SDK)", at `f5d52e8a` (read, not run)
- **Existing issues checked:** #2296 (its suggested fix is for ELF targets only, and its patch only for a Mac without `ld.lld`), #1973 (Fedora with a sysroot installed), #3033 (`blood run --target` on Windows; already shows the Linux half of this), #2551 (native Linux without GCC's files), #1442 (a comment there has an experimental `BLOOD_CC` wrapper that links macOS builds from Linux without an Apple SDK); searches: `lSystem`, `ld64.lld`, `macos-arm64`. None has this error for a macOS target on another system

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

The same gap exists for a macOS target. The fix above is for ELF targets, so it would not cover this. On Windows, with `ld64.lld` found and no macOS SDK:

```sh
blood new demo
cd demo
```

**Command**

```sh
blood build --target macos-arm64 -o a
```

`...` stands for more undefined symbols.

```text
$ blood build --target macos-arm64 -o a
error: native link failed for demo.main -> a
link a: exited 1
ld64.lld: warning: directory not found for option -F/System/Library/Frameworks
ld64.lld: warning: directory not found for option -F/Library/Frameworks
ld64.lld: error: library not found for -lSystem
ld64.lld: error: undefined symbol: dprintf
...
clang: error: linker command failed with exit code 1 (use -v to see invocation)
[exit 1]
```

`docs/targets.md` says "Cross-compile on macOS (Xcode SDK)" for iOS, but nothing like it for `macos-arm64` and `macos-x64`. What do those two need on another system? A few words there and one line in the error would answer it. A comment in #1442 has an experimental `BLOOD_CC` wrapper that links macOS builds from Linux without an Apple SDK; I have not tried it. (`linux-x64` on Windows fails too, as #3033 shows.)

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
