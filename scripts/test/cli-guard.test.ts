import { expect, test } from "bun:test";

import { verdict } from "../../.claude/hooks/cli-guard";

test("cli-guard blocks piping, redirection, subshells, and direct script invocation across film commands", () => {
  for (const cmd of [
    "bun run find door | head -20",
    "bun run find door 2>&1 | tail -5",
    "cd films/x && bun run find --kind sfx | grep impact",
    "bun run find door > out.txt",
    "bun run find door >> notes.txt",
    "bun run find door | Select-Object -First 5",
    "bun run render stills 2>&1 | tee log.txt | tail -5",
    "bun run check 2>/dev/null",
    "bun run check 2>$null",
    "out=$(bun run at 12)",
    "x=`bun run check`",
    "(bun run check) | tail -1",
    "bun ../../scripts/voice/cues.ts | grep line",
    "python -I ../../scripts/sound/mix.py renders/draft_video.mp4 > mix.txt",
    "sed -i s/a/b/ src/scene.ts && bun run render stills | tail",
  ]) {
    expect(verdict(cmd), cmd).toBeTruthy();
  }
  expect(verdict("sed -i s/a/b/ src/scene.ts && bun run render stills | tail")).toStartWith(
    "Nothing in this command ran",
  );
});

test("cli-guard allows static docs, --help/-h lookups, JSON stdout pipes, tee alone, and unrelated commands", () => {
  for (const cmd of [
    "bun run help | head",
    "bun run skills get core --ref sound | grep -i mix",
    "bun run render --help | head",
    "out=$(bun run check -h)",
    "bun run find door",
    "bun run check --json | python -c 'import json,sys; print(json.load(sys.stdin)[\"ok\"])'",
    "bun ../../scripts/voice/cues.ts --json > cues.json",
    "bun run render clip 2>&1 | tee renders/log.txt",
    "bun test scripts/test | tail -5",
    'echo "bun run render | head"',
    "cat <<'EOF' > note.txt\nbun run find door | head\nEOF",
    "bun run finder | head",
  ]) {
    expect(verdict(cmd), cmd).toBeUndefined();
  }
});
