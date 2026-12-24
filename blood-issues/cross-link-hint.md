# [compiler] `--target linux-x64` and `--target macos-arm64` on Windows fail with raw linker errors, with no word about a sysroot

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** the hints in `compiler/drive_core/toolchain/link_toolchain.blood:618-779` have none for this, and `docs/targets.md:11-14` does not mention it, at `efa5782b` (read, not run)
- **Existing issues checked:** #1973 (Fedora to `linux-arm64` picks up the host's files), #2296 (macOS to Linux passes the wrong flags), #2551 (native Linux without GCC's files), #1476 (static musl); searches: `cross`, `Scrt1`, `sysroot`, `--target linux`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

```sh
blood new demo
cd demo
```

**Command**

```sh
blood build --target linux-x64 -o a
blood build --target macos-arm64 -o a
```

**Expected vs actual**

- Expected: one line that says what is missing and how to give it, or that this host can't build for that target. For musl, `docs/targets.md` does say it: "needs `musl-dev` or `BLOOD_MUSL_SYSROOT`".
- Actual: a list of missing files. `linux-arm64` gives the same list as `linux-x64`.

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
```

<details><summary>macos-arm64, shortened</summary>

```text
$ blood build --target macos-arm64 -o a
error: native link failed for demo.main -> a
link a: exited 1
ld64.lld: warning: directory not found for option -F/System/Library/Frameworks
ld64.lld: warning: directory not found for option -F/Library/Frameworks
ld64.lld: error: library not found for -lSystem
ld64.lld: error: undefined symbol: dprintf
>>> referenced by .blood/store-main/k2-objects/o78a48621cad169bb8b54bae5cfecb558a05cfde5f86a07927ce8d58c8d4a73e2.o:(symbol __blood_blame+0x20)
>>> referenced by .blood/store-main/k2-objects/o78a48621cad169bb8b54bae5cfecb558a05cfde5f86a07927ce8d58c8d4a73e2.o:(symbol l___blood_trap_common+0x1e4)
>>> referenced by .blood/store-main/k2-objects/o78a48621cad169bb8b54bae5cfecb558a05cfde5f86a07927ce8d58c8d4a73e2.o:(symbol l___blood_trap_common+0x1c4)
>>> referenced 2 more times
(more undefined symbols from the same missing library)
[exit 1]
```

</details>

**Why it matters**
`docs/targets.md` lists these targets with `exe`, and `--target` accepts them, so it looks as if any machine can build them. One sentence there about which hosts can link which targets would already help.

**Workaround**
Build on the target system.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#1973, #2296, #2551, #1476

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
