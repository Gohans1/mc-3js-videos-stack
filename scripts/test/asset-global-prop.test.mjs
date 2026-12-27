import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ASSET_MJS = resolve(import.meta.dir, "../asset.mjs");
const root = mkdtempSync(join(tmpdir(), "asset-global-prop-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("use prop:global copies a prop, warns on missing imports, and refuses overwrites, bad ids and links out of the film", () => {
  const vault = join(root, "vault");
  const film = join(root, "film");
  mkdirSync(join(vault, "props/signs"), { recursive: true });
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "src/props"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "src/edit.json"), JSON.stringify({ end: 20 }));
  writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));
  writeFileSync(join(vault, "props/signs/neon_sign.ts"), 'import * as THREE from "three"; export const makeNeon = () => new THREE.Group();');
  writeFileSync(join(vault, "props/signs/neon_sign.glb"), new Uint8Array([103, 108, 84, 70]));
  writeFileSync(join(vault, "props/bad_dep.ts"), 'import { helper } from "./shared_helper"; export const bad = helper;');

  const run = (...args) =>
    spawnSync("bun", [ASSET_MJS, "use", ...args, "--film", film], { cwd: film, env: { ...process.env, MC_VAULT_ROOT: vault }, encoding: "utf8", timeout: 20000 });
  const json = (...args) => {
    const r = run(...args);
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout);
  };

  json("prop:global:signs/neon_sign");
  expect(existsSync(join(film, "src/props/signs/neon_sign.glb"))).toBe(true);
  expect(run("prop:global:signs/neon_sign").status).toBe(1);
  expect(run("prop:global:C:bad").status).toBe(2);
  expect(json("prop:global:bad_dep").warnings.join("\n")).toContain("shared_helper");

  const outside = join(film, "outside-props");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "secret.ts"), "keep");
  rmSync(join(film, "src/props/signs"), { recursive: true, force: true });
  symlinkSync(outside, join(film, "src/props/signs"), "junction");
  expect(run("prop:global:signs/neon_sign", "--force").status).toBe(1);
  expect(readFileSync(join(outside, "secret.ts"), "utf8")).toBe("keep");
});
