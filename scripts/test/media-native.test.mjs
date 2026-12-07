import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../media/native.py", import.meta.url));
const cli = fileURLToPath(new URL("../media.mjs", import.meta.url));

test("CED normalization retains independent scores and multi-word labels", () => {
  const code =
    "import runpy,sys,json; m=runpy.run_path(sys.argv[1]); print(json.dumps(m['parse_ced']('# sample.wav (8s)\\n0.7268  Speech\\n0.0675  Inside, small room\\n')))";
  const r = spawnSync("python", ["-c", code, script], { encoding: "utf8", timeout: 15000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [
    { label: "Speech", score: 0.7268 },
    { label: "Inside, small room", score: 0.0675 },
  ]);
});

test("native workers and CLI reject overwrite flags, existing artifacts, and partial binaries", (t) => {
  const root = mkdtempSync(join(tmpdir(), "native-preserve-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "tool"),
    out = join(root, "out");
  mkdirSync(join(home, "denoise/bin"), { recursive: true });
  mkdirSync(out);
  writeFileSync(join(home, "denoise/bin/deep-filter.exe"), "incomplete");
  const source = join(out, "result.json");
  writeFileSync(source, "original media bytes");

  const r = spawnSync("python", [script, "denoise", source, "--out", out], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, MC_MEDIA_TOOL_HOME: join(home, "denoise") },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.equal(readFileSync(source, "utf8"), "original media bytes");

  const equalsOut = spawnSync(
    process.execPath,
    [cli, "ocr", source, `--out=${out}`, "--out", join(root, "fresh")],
    { encoding: "utf8", timeout: 15000, env: { ...process.env, MC_MEDIA_HOME: home } },
  );
  assert.equal(equalsOut.status, 2, equalsOut.stderr);
  assert.equal(existsSync(join(root, "fresh")), false);

  const doctor = spawnSync(process.execPath, [cli, "doctor", "denoise", "--json"], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, MC_MEDIA_HOME: home },
  });
  assert.equal(doctor.status, 1, doctor.stderr);
  assert.equal(JSON.parse(doctor.stdout)[0].installed, false);
});
