#!/usr/bin/env bash
# Proves the replay notices small changes: plays one scenario through a proxy or a wrapped command that changes one thing.
# usage: proof/run.sh > proof/results.txt     exit 1 when `none` differs or any alteration goes unseen
cd "$(dirname "$0")/.." || exit 2
# Windows children inherit the Idle class, so everything started from here gives way to the person at the computer.
me=$BASHPID; powershell -NoProfile -c "(Get-Process -Id $(cat /proc/$me/winpid)).PriorityClass = 'Idle'"
via=4813; bad=0; tmp="$(mktemp -d)"
may_run() { [ -z "${SPEC_MAY_RUN:-}" ] || powershell -NoProfile -ExecutionPolicy Bypass -File "$SPEC_MAY_RUN" >/dev/null; }
judge() { # kind, alteration, scenario, extra player options
  local kind="$1" name="$2" scenario="$3"; shift 3
  until may_run; do sleep 10; done
  timeout 600 ./player/player.exe replay "$scenario" "$@" > "$tmp/out" 2>&1; local code=$?
  local want=1; [ "$name" = none ] && want=0
  local verdict=noticed; [ "$name" = none ] && verdict="clean pass"
  [ $code -eq $want ] || { verdict="WRONG (exit $code)"; bad=$((bad+1)); }
  printf '%-8s %-36s %-15s %s\n' "$kind" "$name" "$scenario" "$verdict"
  grep -m2 '^  ' "$tmp/out" | cut -c1-200 | sed 's/^/         /'
}
proxied() { # studio port, alteration, scenario
  bun proof/altering-proxy.mjs $via "$1" "$2" & local pid=$!; sleep 1
  judge answer "$2" "$3" --via $via
  kill $pid; wait $pid 2>/dev/null
}
for name in none "one header missing" "one header's value" "one header more" "header order" "status 404 to 200" \
  "an error message" "a field renamed" "null instead of absent" "keys in another order" "JSON spacing" "two rows swapped" \
  "one byte of a file" "a number off by a hair"; do proxied 4811 "$name" full-wire; done
for name in none "a number as text" "a time from the fixture"; do proxied 4811 "$name" full-state; done
for name in none "an event's name" "a word in an event"; do proxied 4811 "$name" full-events; done
for name in none "a button's name" "three pixels in the layout"; do proxied 5811 "$name" ui-lite-desktop; done
bun proof/altering-command.mjs | while read -r name; do
  bun -e '
    const [from, to, name] = process.argv.slice(1), s = JSON.parse(require("fs").readFileSync(from));
    for (const c of s.commands) if (c.name.startsWith("note")) c.argv = ["bun", s.spec + "/proof/altering-command.mjs", name, ...c.argv];
    require("fs").writeFileSync(to, JSON.stringify(s));' subjects/original.json subjects/altered.json "$name"
  judge command "$name" cli-notes --subject subjects/altered.json
  echo $bad > "$tmp/bad"
done
bad=$(cat "$tmp/bad"); rm -f subjects/altered.json
echo "$bad wrong"; [ "$bad" -eq 0 ]
