# Blood toolchain

**Recommendation: install.** The ported repository needs it to build and test Blood code.

Already installed on Jeff's computer on 2026-12-25, before the rule against installing there was known. It can be removed once the port no longer builds on that computer.

| Part | Where it is on Jeff's computer | Size |
| --- | --- | --- |
| LLVM 23.1.7 (clang, lld-link, wasm-ld), through Scoop | `%USERPROFILE%\scoop\apps\llvm` | 3.0 GB |
| Blood 0.0.22 | `%LOCALAPPDATA%\Programs\Blood` | 208 MB |
| Windows SDK and C runtime files, downloaded with xwin. Needs Microsoft's licence accepted | `%LOCALAPPDATA%\xwin\winsysroot` | not measured |
| xwin download cache, safe to delete | `%LOCALAPPDATA%\xwin\cache` | about 1.1 GB |

User environment changes: `LIBCLANG_PATH` = `...\llvm\current\bin`, `LLVM_LIB_DIR` = `...\llvm\current\lib`, and both `bin` folders added to the user `Path`.

## Install

Follow Blood's own instructions for the version the repository names. `packages/blood-studio/build.ps1` shows how `LIB` and `INCLUDE` point to the Windows files. A computer with Visual Studio Build Tools may not need xwin; this was not tested.

## Check

`blood --version`, then `blood test` in a project made with `blood new hello`.

## Remove from Jeff's computer

Run `scoop uninstall llvm`, delete the Blood and xwin folders above, remove the two environment variables and the two `Path` entries. Leave Scoop, aria2 and rubberband: they were there before. These steps were not run.
