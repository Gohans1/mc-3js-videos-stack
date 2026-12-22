import { describe, expect, test } from "bun:test";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const STUDIO = resolve(import.meta.dir, "..");
const VAULT_CHROME = resolve(STUDIO, "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe");

const LAB_PAGE = `
import { partsSheet } from "live-studio/lab";

await partsSheet(
  ["plate", "cracked", "stuck", "frozen", "cup"],
  async (id) => {
    if (id === "cracked") throw new Error("the mesh is cracked");
    if (id === "stuck" || id === "frozen") await new Promise(() => {});
    const picture = document.createElement("canvas");
    picture.width = picture.height = 8;
    return { picture, note: id + " drawn", data: { size: [1, 1, 1] } };
  },
  { seconds: 20 },
);
`;

const LOOPING_PAGE = `
import { partsSheet } from "live-studio/lab";

await partsSheet(
  ["loop", "cup"],
  async () => {
    for (;;);
  },
  { seconds: 10 },
);
`;

const drawSheet = (page: string, check: (run: SpawnSyncReturns<string>, dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "parts-sheet-"));
  try {
    cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "lab"));
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(resolve(STUDIO, "../film-stage"), join(dir, "node_modules/film-stage"), "junction");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }));
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
    writeFileSync(join(dir, "lab/parts.ts"), page);
    const run = spawnSync("bun", [join(STUDIO, "render.mjs"), "stills", "--entry", "lab/parts.ts"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 280_000,
      env: { ...process.env, LIVE_CHROME_SWIFTSHADER: "1", LIVE_CHROME_CACHE_DIR: join(tmpdir(), "parts-sheet-chrome-cache") },
    });
    check(run, dir);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
  }
};

describe.skipIf(!existsSync(VAULT_CHROME))("partsSheet", () => {
  test("keeps what it drew and stops once two parts in a row give no answer", () => {
    drawSheet(LAB_PAGE, (run, dir) => {
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/ERROR parts sheet stopped.*stuck.*frozen.*cup/);
      expect(run.stderr.match(/^next:/gm)).toHaveLength(1);
      expect(existsSync(join(dir, "renders/parts_1.jpg"))).toBe(true);
      const records = JSON.parse(readFileSync(join(dir, "renders/parts_records.json"), "utf8"));
      expect(Object.keys(records)).toEqual(["plate", "cracked", "stuck", "frozen"]);
      expect(records.plate).toEqual({ note: "plate drawn", size: [1, 1, 1] });
      expect(records.cracked.error).toContain("the mesh is cracked");
    });
  }, 300_000);

  test("names the part that never gives the page back, at once and without a retry", () => {
    drawSheet(LOOPING_PAGE, (run) => {
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/ERROR .*part loop /);
      expect(run.stderr).toContain("--lab ids=cup --lab sheet=rest");
      expect(run.stderr).not.toContain("retry");
      expect(run.stderr.match(/^next:/gm)).toHaveLength(1);
    });
  }, 300_000);
});
