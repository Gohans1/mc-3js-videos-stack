import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LOCAL } from "../../../scripts/vault.mjs";

type Voice = { id: string; previewUrl?: string };

const AT_ONCE = 16;
const TRIES = 4;
const list = join(LOCAL, "voices/shared-en.json");
const target = join(LOCAL, "voices/silent.json");

if (process.argv.slice(2).some((arg) => arg === "--help" || arg === "-h")) {
  console.log(`Ask for the sample of every ElevenLabs voice and list the voices whose sample is gone.

Usage: bun packages/blood-studio/tools/voices.ts

  Reads   ${list}
  Writes  ${target}, which the dashboard reads to say "no sample" instead of offering a dead player
`);
  process.exit(0);
}
if (!existsSync(list)) throw new Error(`no voice list at ${list}`);

const { voices } = JSON.parse(readFileSync(list, "utf8")) as { voices: Voice[] };
const queue = voices.map((voice) => ({ ...voice, tries: 0 }));
const silent: string[] = [];
let unsure = 0;

async function ask(): Promise<void> {
  for (let voice = queue.shift(); voice; voice = queue.shift()) {
    const status = voice.previewUrl
      ? await fetch(voice.previewUrl, { headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(15_000) }).then(
          (answer) => (void answer.body?.cancel(), answer.status),
          () => 0,
        )
      : 404;
    if (status === 200 || status === 206) continue;
    if (status === 404 || status === 410) silent.push(voice.id);
    else if (++voice.tries < TRIES) queue.push(voice);
    else unsure++;
  }
}

await Promise.all(Array.from({ length: AT_ONCE }, ask));
writeFileSync(target, `${JSON.stringify({ silent: silent.toSorted() }, null, 1)}\n`);
console.log(`${voices.length} voices, ${silent.length} without a sample, ${unsure} gave no clear answer and are kept`);
