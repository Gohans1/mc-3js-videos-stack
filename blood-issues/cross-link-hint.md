# A Windows host with `ld.lld` but no sysroot, for Linux and macOS targets

- **Comment:** `comment-on: #2296`
- **Template:** none (a comment)
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** `compiler/drive_core/toolchain/link_toolchain.blood` has no hint for this, and `docs/targets.md:11-14` does not say what these targets need, at `6ac2b7e6` (read, not run)
- **Existing issues checked:** #2296 (asks for this error, a glibc sysroot variable and a list of what each target needs; its patch is only for a Mac without `ld.lld`), #1973 (Fedora with a sysroot installed; a maintainer is looking at the error and the docs, and it has a `BLOOD_CC` wrapper), #3033 (`blood run --target` on Windows; shows the same Linux output), #2551 (native Linux without GCC's files), #1442 and #1476; searches: `cross`, `Scrt1`, `sysroot`, `--target linux`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

The same gap on a Windows host, for part 2 of the fix above: here `ld.lld` is found, and only the target's files are missing. The Linux half matches what #3033 shows. The macOS half may be new.

```sh
blood new demo
cd demo
```

**Command**

```sh
blood build --target linux-x64 -o a
blood build --target macos-arm64 -o a
```

`...` stands for more undefined symbols.

<details><summary>Output</summary>

```text
$ blood build --target linux-x64 -o a
error: native link failed for demo.main -> a
link a: exited 1
ld.lld: error: cannot open Scrt1.o: no such file or directory
ld.lld: error: cannot open crti.o: no such file or directory
ld.lld: error: cannot open crtbeginS.o: no such file or directory
ld.lld: error: unable to find library -lm
ld.lld: error: unable to find library -ldl
ld.lld: error: unable to find library -lpthread
ld.lld: error: unable to find library -lgcc
ld.lld: error: unable to find library -lgcc_s
ld.lld: error: unable to find library -lc
ld.lld: error: unable to find library -lgcc
ld.lld: error: unable to find library -lgcc_s
ld.lld: error: cannot open crtendS.o: no such file or directory
ld.lld: error: cannot open crtn.o: no such file or directory
clang: error: linker command failed with exit code 1 (use -v to see invocation)
[exit 1]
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

</details>

The patch above would not change this, because it checks only a macOS host without `ld.lld`. A line that names the missing sysroot would help for both targets, and so would the list of what each target needs in `docs/targets.md`. #1973 has a `BLOOD_CC` wrapper that works on Fedora; I have not tried one on Windows.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
