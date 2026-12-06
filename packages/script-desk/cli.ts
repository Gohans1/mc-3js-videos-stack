import { z } from "zod";

import { scriptText } from "./model";
import { openDesk } from "./store";
import { deskChange } from "./validation";

const help = `bun packages/script-desk/cli.ts <command>

  list                         List scripts as JSON
  read <script-id>             Read the current beats, drafts, notes, proposals and snapshots as JSON
  draft <script-id> <json|->   Add a draft from a JSON file or stdin
  propose <script-id> <json|->  Submit an edit for review
  export <script-id>           Print the current spoken text for TTS

Draft JSON: { "name": "Bản 2", "segments": [{ "beatId": "...", "text": "..." }] }
Proposal JSON: { "beatId": "...", "baseText": "...", "text": "...", "reason": "..." }
Use the exact beat ID and current text returned by read.
Beat highlights use start/end text offsets and green (approved), yellow (unsure), or red (not approved or unchecked).
Use beats[].originalText to compare with the original or earliest saved wording.
Use Script Desk in the browser to delete a script or one of its items.
Set SCRIPT_DESK_DB to use a different SQLite file.
`;

async function run() {
  const [command, id, file] = process.argv.slice(2);
  if (!command || command === "--help") {
    process.stdout.write(help);
    return;
  }
  using desk = openDesk();
  if (command === "list") return desk.list();
  if (!id) throw new Error("Missing script ID. See --help.");
  if (command === "read") return desk.get(id);
  if (command === "export") {
    process.stdout.write(`${scriptText(desk.get(id))}\n`);
    return;
  }
  if (command === "draft" || command === "propose") {
    if (!file) throw new Error("Provide a JSON file or - for stdin.");
    const raw = file === "-" ? await Bun.stdin.text() : await Bun.file(file).text();
    const input = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
    return desk.change(id, deskChange.parse({ ...input, type: command }));
  }
  throw new Error("Unknown command. See --help.");
}

try {
  const result = await run();
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
