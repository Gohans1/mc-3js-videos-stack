import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROOT } from "../vault.mjs";
import { MC } from "./mc";

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("real-cast preflights MPFB assets and licenses before spawning Blender", () => {
  test("fails fast listing all missing and blocked assets without invoking Blender", () => {
    const mpfb = makeTempDir("real-cast-preflight-mpfb-");
    const film = makeTempDir("real-cast-preflight-film-");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src", "scene.ts"), "export {};\n");

    const writeAsset = (kind: string, name: string, ext: string, content: string) => {
      const dir = join(mpfb, kind, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.${ext}`), content);
    };
    writeAsset("skins", "good_skin", "mhmat", "# license CC0\n");
    writeAsset("skins", "blocked_skin", "mhmat", "# license AGPL3\n");
    writeAsset("clothes", "blocked_hat", "mhclo", "# license CC-BY-NC-SA\n");
    writeAsset("eyes", "high-poly", "mhclo", "# license CC0\n");

    const recipePath = join(film, "recipe.json");
    writeFileSync(
      recipePath,
      JSON.stringify({
        bad_person: {
          who: "tester",
          skin: "good_skin",
          assets: [
            ["eyes", "high-poly"],
            ["clothes", "missing_coat"],
            ["clothes", "blocked_hat"],
          ],
        },
        bad_skin_person: {
          who: "tester 2",
          skin: "blocked_skin",
          assets: [["hair", "missing_hair"]],
        },
      }),
    );

    const run = spawnSync(MC, ["real-cast", "--recipe", recipePath, "--film", film],
      {
        cwd: ROOT,
        env: { ...process.env, MPFB_DATA: mpfb, BLENDER: "definitely-not-called-blender" },
        encoding: "utf8",
      },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).not.toContain("Blender failed");
    expect(run.stderr).toContain("clothes/missing_coat");
    expect(run.stderr).toContain("clothes/blocked_hat");
    expect(run.stderr).toContain("skins/blocked_skin");
    expect(run.stderr).toContain("hair/missing_hair");
  });
});
