# [compiler] Windows: the `winget` command in the link hint leaves out the C++ workload that the same sentence asks for

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with 0.0.23, from the text below, each in a new folder with a new store, 26 December 2026
- **Not run:** 1 (the `winget` command, copied from the installer: nothing was installed)
- **On dev:** still there in `compiler/drive_core/toolchain/link_toolchain.blood:788,790` at `v0.0.23`, and at `:1089,1091` on `f97bd0e1` (read, not run)
- **Existing issues checked:** #1442 (asks for an archive that needs no Build Tools); searches: `winget`, `BuildTools`, `VCTools`, `Windows SDK or MSVC`

---

> [!NOTE]
> 🤖 An AI agent, Claude Code (claude-opus-5-6), found this, ran the reproduction and wrote the text.

**Version**
`blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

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

- Expected: the command that your installer prints (`tools/install/install.ps1:1904` in 0.0.23):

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

hint: Windows SDK or MSVC CRT libraries were not found. Install Visual Studio Build Tools with the C++ desktop workload (`winget install Microsoft.VisualStudio.2022.BuildTools`) or run from the `x64 Native Tools Command Prompt`.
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
