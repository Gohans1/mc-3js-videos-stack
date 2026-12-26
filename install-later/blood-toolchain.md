# Blood toolchain

**Recommendation: install.** The ported repository needs it to build and test Blood code.

Already installed on Jeff's computer on 2026-12-25, before the rule against installing there was known. It can be removed once the port no longer builds on that computer.

| Part | Where it is on Jeff's computer | Size |
| --- | --- | --- |
| LLVM 23.1.7 (clang, lld-link, wasm-ld), through Scoop | `%USERPROFILE%\scoop\apps\llvm` | 3.0 GB |
| Blood 0.0.22, no longer used by this repository | `%LOCALAPPDATA%\Programs\Blood` | 208 MB |
| Blood 0.0.23, unpacked only: no installer, no `Path` entry | `E:\mc-webgpu\toolchain\blood-0.0.23` | 207 MB |
| Build cache of 0.0.23, safe to delete; then run `mc blood pkg fetch`, which downloads the Git packages again (44 MB) | `E:\mc-webgpu\toolchain\cache` | kept below about 10 GB |
| Windows SDK and C runtime files, downloaded with xwin. Needs Microsoft's licence accepted | `%LOCALAPPDATA%\xwin\winsysroot` | not measured |
| xwin download cache, safe to delete | `%LOCALAPPDATA%\xwin\cache` | about 1.1 GB |

User environment changes: `LIBCLANG_PATH` = `...\llvm\current\bin`, `LLVM_LIB_DIR` = `...\llvm\current\lib`, and both `bin` folders added to the user `Path`.

## Install

`workspace.blood` names the version (`toolchain`). Take `blood-<version>-windows-x86_64.zip` and `SHA256SUMS.txt` from <https://github.com/anomalyco/blood/releases>, compare the sum with `certutil -hashfile <zip> SHA256`, and unpack the zip into `E:\mc-webgpu\toolchain\blood-<version>`. On a computer without `E:\mc-webgpu\toolchain`, use `%LOCALAPPDATA%\Programs\blood-toolchain\blood-<version>`, never `%LOCALAPPDATA%\Programs\Blood`, which belongs to Blood's own installer. A folder that was only half unpacked is refused: delete it and unpack again. `.\mc.cmd blood setup` then downloads the Git packages of `package.lock`, builds `mc` and says what is missing.

`blood/cmd/mc/toolchain.blood` shows how `LIB` and `INCLUDE` point to the Windows files. A computer with Visual Studio Build Tools may not need xwin; this was not tested.

## Check

`bin\blood.exe --version` in that folder, then `blood test` in a project made with `blood new hello`.

## Remove from Jeff's computer

Run `scoop uninstall llvm`, delete the Blood, cache and xwin folders above, remove the two environment variables and the two `Path` entries. Leave Scoop, aria2 and rubberband: they were there before. These steps were not run.
