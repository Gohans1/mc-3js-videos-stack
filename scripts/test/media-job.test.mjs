import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { runMediaJob } from "../media/job.mjs";

test("media jobs isolate evidence across runs and record failures cleanly", async (t) => {
  const out = mkdtempSync(join(tmpdir(), "media-job-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const first = await runMediaJob({
    tool: "fixture",
    out,
    minutes: 1,
    command: [process.execPath, "-e", 'console.log("partial evidence"); process.exit(7)'],
  });
  assert.equal(first.status, "failed");
  assert.equal(first.exitCode, 7);
  assert.match(readFileSync(join(first.folder, "process.log"), "utf8"), /partial evidence/);
  const kept = readFileSync(join(first.folder, "job.json"), "utf8");

  const second = await runMediaJob({
    tool: "fixture",
    out,
    minutes: 1,
    command: [process.execPath, "-e", 'console.log("done")'],
  });
  assert.equal(second.status, "completed");
  assert.notEqual(first.folder, second.folder);
  assert.equal(readFileSync(join(first.folder, "job.json"), "utf8"), kept);

  const missing = await runMediaJob({
    tool: "fixture",
    out,
    minutes: 1,
    command: [join(out, "missing-executable")],
  });
  assert.equal(missing.status, "failed");
  assert.match(missing.error, /ENOENT|not found/i);
});
