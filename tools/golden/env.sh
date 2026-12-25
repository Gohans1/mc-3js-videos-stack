# Source before using `blood` here: `. tools/golden/env.sh`.
export PATH="$HOME/AppData/Local/Programs/Blood/bin:$HOME/scoop/apps/llvm/current/bin:$PATH"
root="$HOME/AppData/Local/xwin/winsysroot"
msvc=$(ls -d "$root"/VC/Tools/MSVC/* | tail -1)
sdk=$(ls "$root/Windows Kits/10/Lib" | tail -1)
kit="$root/Windows Kits/10"
export LIB="$(cygpath -w "$msvc/lib/x64");$(cygpath -w "$kit/Lib/$sdk/ucrt/x64");$(cygpath -w "$kit/Lib/$sdk/um/x64")"
export INCLUDE="$(cygpath -w "$msvc/include");$(cygpath -w "$kit/Include/$sdk/ucrt");$(cygpath -w "$kit/Include/$sdk/shared");$(cygpath -w "$kit/Include/$sdk/um");$(cygpath -w "$kit/Include/$sdk/winrt")"
export BLOOD_JOBS=2
# Builds stay out of the way of the person at the computer: this shell and what it starts run at idle priority.
powershell -NoProfile -Command "(Get-Process -Id $(cat /proc/$$/winpid)).PriorityClass = 'Idle'"
