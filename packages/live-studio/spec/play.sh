#!/usr/bin/env bash
# Plays scenarios one at a time and waits for free memory before each, so it can share the computer.
# SPEC_MAY_RUN: a powershell file that exits 0 when a heavy command may start, 1 when somebody is at the computer (the run
# ends) and anything else when it has to wait. Without it, 3 GB must be free.
# usage: play.sh record|replay [scenario...] [-- player options]
set -u
here="$(cd "$(dirname "$0")" && pwd)"; cd "$here"
# Windows children inherit the Idle class, so everything started from here gives way to the person at the computer.
me=$BASHPID; powershell -NoProfile -c "(Get-Process -Id $(cat /proc/$me/winpid)).PriorityClass = 'Idle'"
command="$1"; shift
names=(); options=()
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then shift; options=("$@"); break; fi
  names+=("$1"); shift
done
[ ${#names[@]} -eq 0 ] && for f in scenarios/*.json; do names+=("$(basename "$f" .json)"); done
may_run() {
  if [ -n "${SPEC_MAY_RUN:-}" ]; then powershell -NoProfile -ExecutionPolicy Bypass -File "$SPEC_MAY_RUN" >/dev/null; local code=$?
    [ $code -eq 1 ] && { echo "stopped: somebody is at the computer"; exit 4; }
    return $code
  fi
  [ "$(free_mb)" -ge "${SPEC_MIN_FREE_MB:-3072}" ]
}
free_mb() { powershell -NoProfile -c "[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1KB)" | tr -d '\r'; }
bad=0
for name in "${names[@]}"; do
  waited=0
  until may_run; do
    [ $waited -ge 1800 ] && { echo "SKIPPED  $name  the computer was too busy for 30 minutes"; bad=$((bad+1)); continue 2; }
    sleep 10; waited=$((waited+10))
  done
  timeout 1800 ./player/player.exe "$command" "$name" "${options[@]}" | grep -v ' scenarios the same$'
  [ "${PIPESTATUS[0]}" -eq 0 ] || bad=$((bad+1))
done
echo "$command: $((${#names[@]}-bad)) of ${#names[@]} good"
[ $bad -eq 0 ]
