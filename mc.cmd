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
set "VERSION="
set "FOUND="
pushd "%~dp0"
rem findstr cannot open a path with letters outside the code page, so it gets the bare name.
for /f "tokens=2 delims=: " %%v in ('findstr /c:"toolchain:" workspace.blood') do set "VERSION=%%~v"
popd
if not defined VERSION echo mc: no toolchain line in "%~dp0workspace.blood">&2& exit /b 1
set "TOOLS=E:\mc-webgpu\toolchain"
if not exist "%TOOLS%" set "TOOLS=%LOCALAPPDATA%\Programs\blood-toolchain"
set "BLOOD=%TOOLS%\blood-%VERSION%"
if not defined BLOOD_CACHE_DIR set "BLOOD_CACHE_DIR=%TOOLS%\cache"
set "HELP=(see install-later\blood-toolchain.md)"
if not exist "%BLOOD%\bin\blood.exe" echo mc: blood %VERSION% missing: %BLOOD%\bin\blood.exe %HELP%>&2& exit /b 1
if not exist "%BLOOD%\uninstall.ps1" echo mc: %BLOOD% is only half unpacked: delete it and unpack the zip again %HELP%>&2& exit /b 1
if not exist "%BLOOD%\share\blood\std-store" echo mc: %BLOOD% is only half unpacked: delete it and unpack the zip again %HELP%>&2& exit /b 1
for /f "tokens=2" %%v in ('""%BLOOD%\bin\blood.exe" --version"') do set "FOUND=%%v"
if not defined FOUND echo mc: %BLOOD%\bin\blood.exe does not run: delete the folder and unpack the zip again %HELP%>&2& exit /b 1
if not "%FOUND%"=="%VERSION%" echo mc: %BLOOD% holds blood %FOUND%, this checkout needs %VERSION% %HELP%>&2& exit /b 1
set "PATH=%USERPROFILE%\scoop\apps\llvm\current\bin;%BLOOD%\bin;%PATH%"
if not defined BLOOD_JOBS set BLOOD_JOBS=4
pushd "%~dp0"
if not exist dist\bin mkdir dist\bin
rem A build does not download the packages of package.lock. With all of them there this takes a moment and no network.
blood pkg fetch >&2
if errorlevel 1 echo mc: the packages of package.lock could not be fetched into %BLOOD_CACHE_DIR% %HELP%>&2& popd & exit /b 1
set /a TRIES=0
:memory
set FREE=3000
for /f %%m in ('powershell -NoProfile -Command "[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)"') do set FREE=%%m
if %FREE% geq 3000 goto build
if %TRIES% equ 0 echo waiting for 3000 MB of free memory (%FREE% MB now)>&2
set /a TRIES+=1
if %TRIES% geq 180 echo mc: less than 3000 MB of memory was free for 15 minutes>&2& popd & exit /b 1
ping -n 6 127.0.0.1 >nul
goto memory
:build
start "" /belownormal /b /wait blood build mc.main --release -o dist\bin\mc.exe >&2
if errorlevel 1 popd & exit /b 1
rem The second build is a cached one: it notes which source the program came from.
dist\bin\mc.exe blood build mc >&2
if errorlevel 1 popd & exit /b 1
popd
:run
"%~dp0dist\bin\mc.exe" %*
exit /b %errorlevel%
