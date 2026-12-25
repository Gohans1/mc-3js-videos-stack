# Source this before calling blood from Git Bash: clang, the MSVC CRT and the Windows SDK, as packages/blood-studio/build.ps1 finds them.
export PATH="$(cygpath "$USERPROFILE")/scoop/apps/llvm/current/bin:$(cygpath "$LOCALAPPDATA")/Programs/Blood/bin:$PATH"
export BLOOD_JOBS="${BLOOD_JOBS:-2}"
if [ -z "$LIB" ] || [ -z "$INCLUDE" ]; then
  _sys="$LOCALAPPDATA/xwin/winsysroot"
  _msvc="$(ls -d "$_sys"/VC/Tools/MSVC/* | tail -1)"
  _sdk="$(ls "$_sys/Windows Kits/10/Lib" | tail -1)"
  _lib="$_sys/Windows Kits/10/Lib/$_sdk"; _inc="$_sys/Windows Kits/10/Include/$_sdk"
  export LIB="$_msvc/lib/x64;$_lib/ucrt/x64;$_lib/um/x64"
  export INCLUDE="$_msvc/include;$_inc/ucrt;$_inc/shared;$_inc/um;$_inc/winrt"
fi
# Windows children inherit the Idle class, so everything started from here gives way to the person at the computer.
me=$BASHPID; powershell -NoProfile -c "(Get-Process -Id $(cat /proc/$me/winpid)).PriorityClass = 'Idle'"
