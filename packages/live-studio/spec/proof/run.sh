#!/usr/bin/env bash
# Proves the replay notices small changes: plays one scenario through a proxy or a wrapped command that changes one thing.
# usage: proof/run.sh > proof/results.txt     exit 1 when `none` differs or any alteration goes unseen
# PROOF_KEEP: a folder for one answer per case. A case with an answer there is not played again, and after PROOF_SECONDS
# (default 240) the script stops with exit 10 so that something else can have the computer; start it again to go on.
cd "$(dirname "$0")/.." || exit 2
# Windows children inherit the Idle class, so everything started from here gives way to the person at the computer.
me=$BASHPID; powershell -NoProfile -c "(Get-Process -Id $(cat /proc/$me/winpid)).PriorityClass = 'Idle'"
via=4813; keep="${PROOF_KEEP:-$(mktemp -d)}"; mkdir -p "$keep"

cases() { # kind | studio port | scenario | alteration
  local a
  for a in none "one header missing" "one header's value" "one header more" "header order" "status 404 to 200" \
    "an error message" "a field renamed" "null instead of absent" "keys in another order" "JSON spacing" "two rows swapped" \
    "one byte of a file" "a number off by a hair"; do echo "answer|4811|full-wire|$a"; done
  for a in none "a number as text" "a time from the fixture"; do echo "answer|4811|full-state|$a"; done
  for a in none "an event's name" "a word in an event"; do echo "answer|4811|full-events|$a"; done
  for a in none "the Minecraft sounds missing" "a mod pack's sound as the game's" "a Minecraft sound not suggested" \
    "one byte of a Minecraft sound"; do echo "answer|4811|full-mc-sound|$a"; done
  for a in none "Include Minecraft missing"; do echo "answer|4811|ui-full-mc-sound|$a"; done
  for a in none "a button's name" "three pixels in the layout"; do echo "answer|5811|ui-lite-desktop|$a"; done
  bun proof/altering-command.mjs | tr -d '\r' | while read -r a; do echo "command|-|cli-notes|$a"; done
}
judge() { # kind, alteration, scenario, answer file, extra player options
  local kind="$1" name="$2" scenario="$3" to="$4"; shift 4
  timeout 900 ./player/player.exe replay "$scenario" "$@" > "$to.out" 2>&1; local code=$?
  local verdict="WRONG (exit $code)"
  if [ "$name" = none ]; then [ $code -eq 0 ] && verdict="clean pass"
  elif [ $code -eq 1 ] && grep -q '^DIFFERS ' "$to.out"; then verdict=noticed; fi
  { printf '%-8s %-36s %-17s %s\n' "$kind" "$name" "$scenario" "$verdict"
    grep -m2 '^  ' "$to.out" | cut -c1-200 | sed 's/^/         /'; } > "$to.part"
  mv "$to.part" "$to.txt"
}
play() { # kind, port, scenario, alteration, answer file
  if [ "$1" = answer ]; then
    bun proof/altering-proxy.mjs $via "$2" "$4" & local pid=$!; sleep 1
    judge "$1" "$4" "$3" "$5" --via $via
    kill $pid; wait $pid 2>/dev/null
  else
    bun -e '
      const [from, to, name] = process.argv.slice(1), s = JSON.parse(require("fs").readFileSync(from));
      for (const c of s.commands) if (c.name.startsWith("note")) c.argv = ["bun", s.spec + "/proof/altering-command.mjs", name, ...c.argv];
      require("fs").writeFileSync(to, JSON.stringify(s));' subjects/original.json subjects/altered.json "$4"
    judge "$1" "$4" "$3" "$5" --subject subjects/altered.json
    rm -f subjects/altered.json
  fi
}
cases > "$keep/cases"; files=()
while IFS='|' read -r -u 3 kind port scenario name; do
  file="$keep/$(echo "$scenario $name" | tr -c 'A-Za-z0-9\n' '-')"; files+=("$file.txt")
  [ -s "$file.txt" ] && continue
  [ -n "${PROOF_KEEP:-}" ] && [ $SECONDS -gt "${PROOF_SECONDS:-240}" ] && exit 10
  play "$kind" "$port" "$scenario" "$name" "$file"
done 3< "$keep/cases"
cat "${files[@]}"
bad=$(cat "${files[@]}" | grep -c 'WRONG (exit')
echo "$bad wrong of ${#files[@]}"; [ "$bad" -eq 0 ] && [ ${#files[@]} -ge 39 ]
