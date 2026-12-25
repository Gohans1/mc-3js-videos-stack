// Runs a command of the subject and changes one thing it does, to prove that a replay notices.
// usage: bun proof/altering-command.mjs <alteration> <command...>
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

const [name, ...argv] = process.argv.slice(2);
const notes = "notes/notes.jsonl";
const onNotes = (change) => (r) => existsSync(notes) && change(r);
const ALTERATIONS = {
  none: () => {},
  "exit code": (r) => { if (r.status === 1) r.status = 2; },
  "a printed word": (r) => { r.stdout = r.stdout.replace("claimed", "taken"); },
  "a line on the wrong stream": (r) => { r.stdout += r.stderr; r.stderr = ""; },
  "a missing last line": (r) => { r.stdout = r.stdout.trimEnd().split("\n").slice(0, -1).join("\n") + "\n"; },
  "spacing in a stored file": onNotes(() => writeFileSync(notes, readFileSync(notes, "utf8").replace('"t":', '"t": '))),
  "a blank line more in a stored file": onNotes(() => appendFileSync(notes, "\n")),
  "a stray file": () => writeFileSync("notes/.spare", "x"),
  "a file missing": onNotes(() => unlinkSync(notes)),
};
const alter = ALTERATIONS[name];
if (!alter) {
  console.log(Object.keys(ALTERATIONS).join("\n"));
  process.exit(name ? 2 : 0);
}
const r = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", windowsHide: true });
alter(r);
process.stdout.write(r.stdout);
process.stderr.write(r.stderr);
process.exitCode = r.status;
