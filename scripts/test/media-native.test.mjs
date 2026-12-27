import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const MEDIA = fileURLToPath(new URL("../../dist/bin/media.exe", import.meta.url));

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

  const r = spawnSync(MEDIA, ["work", "denoise", source], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, MC_MEDIA_HOME: home, MC_MEDIA_RUN_DIR: out },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.equal(readFileSync(source, "utf8"), "original media bytes");

  const equalsOut = spawnSync(
    MEDIA,
    ["ocr", source, `--out=${out}`, "--out", join(root, "fresh")],
    { encoding: "utf8", timeout: 15000, env: { ...process.env, MC_MEDIA_HOME: home } },
  );
  assert.equal(equalsOut.status, 2, equalsOut.stderr);
  assert.equal(existsSync(join(root, "fresh")), false);

  const doctor = spawnSync(MEDIA, ["doctor", "denoise", "--json"], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, MC_MEDIA_HOME: home },
  });
  assert.equal(doctor.status, 1, doctor.stderr);
  assert.equal(JSON.parse(doctor.stdout)[0].installed, false);
});
