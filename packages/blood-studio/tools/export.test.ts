import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

test("a prop added to the vault makes the list stale", () => {
  const vault = scratch();
  mkdirSync(`${vault}/props/barn`, { recursive: true });

  const inputs = inputsOf("vault-props", `${scratch()}/out.json`, { MC_VAULT_ROOT: vault });

  expect(inputs).toEqual(expect.arrayContaining([`${vault}/props`, `${vault}/props/barn`]));
}, 60_000);
