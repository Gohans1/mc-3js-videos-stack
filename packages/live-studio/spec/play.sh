#!/usr/bin/env bash
# Plays scenarios one at a time and waits for 3 GB of free memory before each, so it can share the computer.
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
free_mb() { powershell -NoProfile -c "[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1KB)" | tr -d '\r'; }
bad=0
for name in "${names[@]}"; do
  waited=0
  while [ "$(free_mb)" -lt "${SPEC_MIN_FREE_MB:-3072}" ]; do
    [ $waited -ge 1800 ] && { echo "SKIPPED  $name  less than 3 GB free for 30 minutes"; bad=$((bad+1)); continue 2; }
    sleep 10; waited=$((waited+10))
  done
  timeout 1800 ./player/player.exe "$command" "$name" "${options[@]}" | grep -v ' scenarios the same$'
  [ "${PIPESTATUS[0]}" -eq 0 ] || bad=$((bad+1))
done
echo "$command: $((${#names[@]}-bad)) of ${#names[@]} good"
[ $bad -eq 0 ]
