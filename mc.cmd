@echo off
rem Runs `mc <command>` from a fresh checkout: builds dist\bin\mc.exe once, then hands over to it.
rem The library paths repeat blood\cmd\mc\toolchain.blood, which cannot run before this build.
setlocal
if exist "%~dp0dist\bin\mc.exe" goto run
for /d %%d in ("%LOCALAPPDATA%\xwin\winsysroot\VC\Tools\MSVC\*") do set "MSVC=%%d"
for /d %%d in ("%LOCALAPPDATA%\xwin\winsysroot\Windows Kits\10\Lib\*") do set "SDK=%%~nxd"
if not defined MSVC echo mc: Windows libraries missing: %LOCALAPPDATA%\xwin\winsysroot (see INSTALL.md)>&2& exit /b 1
set "KITS=%LOCALAPPDATA%\xwin\winsysroot\Windows Kits\10"
set "LIB=%MSVC%\lib\x64;%KITS%\Lib\%SDK%\ucrt\x64;%KITS%\Lib\%SDK%\um\x64"
set "INCLUDE=%MSVC%\include;%KITS%\Include\%SDK%\ucrt;%KITS%\Include\%SDK%\shared;%KITS%\Include\%SDK%\um"
set "PATH=%USERPROFILE%\scoop\apps\llvm\current\bin;%LOCALAPPDATA%\Programs\Blood\bin;%PATH%"
if not defined BLOOD_JOBS set BLOOD_JOBS=4
pushd "%~dp0"
if not exist dist\bin mkdir dist\bin
blood build mc.main --release -o dist\bin\mc.exe >&2
if errorlevel 1 popd & exit /b 1
popd
:run
"%~dp0dist\bin\mc.exe" %*
exit /b %errorlevel%
