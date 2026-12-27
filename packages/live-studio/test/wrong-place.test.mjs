import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const scripts = (rel) =>
  JSON.parse(readFileSync(new URL(`../../../${rel}`, import.meta.url), "utf8")).scripts;

test("every repo command has a stub in a new film, and every film command one at the root", () => {
  const root = scripts("package.json"),
    film = scripts("templates/real-film/package.json");
  expect(Object.keys(root).filter((k) => !(k in film))).toEqual([]);
  expect(Object.keys(film).filter((k) => !(k in root) && k !== "postinstall")).toEqual([]);
});

test("a film's command at the root says where it belongs", () => {
  const run = (...args) =>
    spawnSync(process.execPath, ["run", "check", ...args], {
      cwd: resolve(import.meta.dirname, "../../.."),
      encoding: "utf8",
      timeout: 10_000,
    });
  const refused = run();
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain("bun run --cwd films/<name> check");
  const helped = run("--help");
  expect(helped.status).toBe(0);
  expect(helped.stdout).toContain("bun run --cwd films/<name> check");
});
