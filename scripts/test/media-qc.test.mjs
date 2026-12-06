import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";

const fixture = mediaFixture();
const CLI = fileURLToPath(new URL("../media.mjs", import.meta.url));
const run = (args) =>
  spawnSync(process.execPath, [CLI, "qc", ...args], { encoding: "utf8", timeout: 30000 });

test("QC accepts UTF-8 BOM requests, rejects filter injection, and detects PCM loop-seam clicks", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "media-qc-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));

  const subtitle = join(folder, "captions.srt");
  const bomRequest = join(folder, "bom.json");
  writeFileSync(subtitle, "1\n00:00:00,000 --> 00:00:02,000\nFirst\n\n2\n00:00:01,000 --> 00:00:03,000\nMột câu dài.\n\n");
  const raw = Buffer.from(
    "\uFEFF" +
      JSON.stringify({
        operation: "check",
        kind: "subtitle",
        input: subtitle,
      }),
  );
  writeFileSync(bomRequest, raw);
  const subRes = run([bomRequest, "--out", join(folder, "runs")]);
  assert.equal(subRes.status, 0, subRes.stdout + subRes.stderr);
  const subJob = JSON.parse(subRes.stdout);
  assert.deepEqual(readFileSync(join(subJob.folder, "request.json")), raw);
  const subReport = JSON.parse(readFileSync(join(subJob.folder, "result.json"), "utf8"));
  assert.ok(subReport.native.report.checks.some((c) => c.status === "FAIL"));

  const badReq = join(folder, "bad.json");
  writeFileSync(
    badReq,
    JSON.stringify({
      operation: "inspect",
      kind: "audio",
      input: "missing.wav",
      parameters: { shell: "evil" },
    }),
  );
  assert.equal(run([badReq, "--out", join(folder, "rejected")]).status, 2);
  assert.equal(existsSync(join(folder, "rejected")), false);

  for (const [duration, expected] of [
    [2, "PASS"],
    [2.003, "FAIL"],
  ]) {
    const source = join(folder, `loop-${duration}.wav`);
    const request = join(folder, `request-${duration}.json`);
    fixture(source, ["-f", "lavfi", "-i", `sine=f=250:r=16000:d=${duration}`, "-c:a", "pcm_s16le"]);
    writeFileSync(
      request,
      JSON.stringify({
        operation: "check",
        kind: "audio",
        input: source,
        rules: { audio: { loop_seam: { max_click_ratio: 3 } } },
      }),
    );
    const r = run([request, "--out", join(folder, "runs")]);
    assert.equal(r.status, 0, r.stderr);
    const job = JSON.parse(r.stdout);
    const report = JSON.parse(readFileSync(join(job.folder, "result.json"), "utf8"));
    const check = report.native.report.checks.find(
      (row) => row.check_id === "audio.loop_seam_click_within_limit",
    );
    assert.equal(check.status, expected);
  }
});
