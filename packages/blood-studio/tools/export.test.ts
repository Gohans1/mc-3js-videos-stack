import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const slashed = (path: string) => path.replaceAll("\\", "/");
const repo = slashed(resolve(import.meta.dir, "../../.."));

function inputsOf(registry: string, out: string, env: Record<string, string> = {}): string[] {
  const run = Bun.spawnSync([process.execPath, `${import.meta.dir}/export.ts`, registry, out], {
    cwd: repo,
    env: { ...process.env, ...env },
  });
  expect(run.stderr.toString()).toBe("");
  return (JSON.parse(readFileSync(out, "utf8")) as { inputs: string[] }).inputs;
}

const scratch = () => {
  const dir = slashed(mkdtempSync(join(tmpdir(), "export-")));
  dirs.push(dir);
  return dir;
};

test("a mod pack, mob model or vault prop added later makes the Minecraft list stale", () => {
  const vault = scratch();
  for (const folder of ["packs", "props/barn", "mcasset/9.9/entity-models/minecraft/cow"]) {
    mkdirSync(`${vault}/${folder}`, { recursive: true });
  }
  writeFileSync(`${vault}/packs/mine.jar`, "");

  const inputs = inputsOf("minecraft", `${scratch()}/out.json`, { MC_VAULT_ROOT: vault });

  expect(inputs).toEqual(
    expect.arrayContaining(
      [
        "jar/client_assets.zip",
        "packs_index.json",
        "packs",
        "packs/mine.jar",
        "props",
        "props/barn",
        "mcasset/9.9/entity-models/minecraft",
        "mcasset/9.9/entity-models/minecraft/cow",
      ].map((place) => `${vault}/${place}`),
    ),
  );
}, 60_000);
