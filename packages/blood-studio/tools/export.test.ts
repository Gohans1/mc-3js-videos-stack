import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("a prop added in any film-props folder makes the list stale", () => {
  const src = `${repo}/packages/film-props/src`;
  const places = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.name.endsWith(".ts"))
    .map((entry) => slashed(join(entry.parentPath, entry.name)));

  const inputs = new Set(inputsOf("film-props", `${scratch()}/out.json`));

  expect([src, ...places].filter((place) => !inputs.has(place))).toEqual([]);
}, 60_000);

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
