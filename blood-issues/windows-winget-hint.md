# [compiler] Windows: the `winget` command in the link hint leaves out the C++ workload that the same sentence asks for

- **Posted:** https://github.com/anomalyco/blood/issues/7585, 26 December 2026 20:33
- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **Not run:** 1 (the `winget` command, copied from the installer: nothing was installed)
- **On dev:** still there in `compiler/drive_core/toolchain/link_toolchain.blood:777,779` at `f5d52e8a` (read, not run). The end of the hint changed there; the command did not
- **Existing issues checked:** #1442 (asks for an archive that needs no Build Tools); searches: `winget`, `BuildTools`, `VCTools`, `Windows SDK or MSVC`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

On Windows without Visual Studio:

```sh
unset LIB INCLUDE
blood new demo
cd demo
```

**Command**

```sh
blood build
```

**Expected vs actual**

- Expected: the command that your installer prints (`tools/install/install.ps1:1649`):

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

- Actual: the hint has only the package name.

```text
$ blood build
error: native link failed for demo.main -> demo.exe
link demo.exe: exited 1
lld-link: error: could not open 'kernel32.lib': no such file or directory
lld-link: error: could not open 'synchronization.lib': no such file or directory
lld-link: error: could not open 'bcrypt.lib': no such file or directory
lld-link: error: could not open 'ws2_32.lib': no such file or directory
lld-link: error: could not open 'legacy_stdio_definitions.lib': no such file or directory
lld-link: error: could not open 'msvcrt.lib': no such file or directory
lld-link: error: could not open 'ucrt.lib': no such file or directory
lld-link: error: could not open 'vcruntime.lib': no such file or directory
clang: error: linker command failed with exit code 1 (use -v to see invocation)

hint: Windows SDK or MSVC CRT libraries were not found. Install Visual Studio Build Tools with the C++ desktop workload (`winget install Microsoft.VisualStudio.2022.BuildTools`) or run from a Visual Studio Developer Prompt.
[exit 1]
```

**Why it matters**
Someone who copies only the command may get Build Tools without the libraries, and then the same error again. I did not run the short command, so please check that part. The two texts in the repository differ either way.

**Workaround**
Use the installer's command.

**Kind**

- Rejected code that should be accepted, or a misleading diagnostic

**Related**
#1442

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
