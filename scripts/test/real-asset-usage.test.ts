import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { collectUsedCredits, findUnusedFilmAssets } from "../real-asset.ts";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const temps: string[] = [];

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const makeFilm = (code: Record<string, string>, assets: string[]) => {
  const film = mkdtempSync(join(tmpdir(), "ra-usage-"));
  temps.push(film);
  for (const [file, text] of Object.entries({ "src/scene.ts": "", ...code })) {
    mkdirSync(dirname(join(film, file)), { recursive: true });
    writeFileSync(join(film, file), text);
  }
  const ledgers = new Map<string, Record<string, unknown>>();
  for (const asset of assets) {
    const file = join(film, "assets/public", asset);
    const dir = dirname(file);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, "stub");
    const name = asset.slice(asset.lastIndexOf("/") + 1);
    ledgers.set(dir, {
      ...ledgers.get(dir),
      [name]: { title: name, author: "A", url: "https://x", license: "CC BY 4.0" },
    });
  }
  for (const [dir, ledger] of ledgers)
    writeFileSync(join(dir, "SOURCES.json"), JSON.stringify(ledger));
  return film;
};

const unusedIn = (film: string) =>
  findUnusedFilmAssets(film).unused.map((u) => u.file.replace("assets/public/", ""));

describe("real-asset unused/prune/credits keep what a film loads", () => {
  it("keeps an asset the code names without its folder or extension", () => {
    const film = makeFilm(
      {
        "src/cast.ts": `
          const FACES = ["Male_Adult_11"];
          teachActor(body, { stand: ["Rifle_Idle_c9c1"] });
          castPerson(\`cast/\${FACES[0]}.glb\`);
        `,
        "lab/pose.ts": `held("canteen.glb");`,
        "tools/tailor.py": `kit.load(f"{PUBLIC}/models/greatcoat.glb")`,
      },
      [
        "cast/Male_Adult_11.glb",
        "cast/Male_Adult_12.glb",
        "motion/mixamo/Rifle_Idle_c9c1.fbx",
        "models/canteen.glb",
        "models/greatcoat.glb",
      ],
    );
    expect(unusedIn(film)).toEqual(["cast/Male_Adult_12.glb"]);
  });

  it("keeps and credits an asset that only an imported package set loads", () => {
    const film = makeFilm(
      { "src/world.ts": `import { buildLivingRoomHome } from "film-props/sets/living-room-home";` },
      ["models/android-phone.glb", "models/nobody.glb"],
    );
    expect(unusedIn(film)).toEqual(["models/nobody.glb"]);
    expect(collectUsedCredits(film, { used: true }).rows.map((r) => r.file)).toEqual([
      "assets/public/models/android-phone.glb",
    ]);
  });

  it("keeps and credits what a built name starts to spell, not all a suffix could reach", () => {
    const film = makeFilm(
      {
        "src/cast.ts":
          "export const paths = (o: string, dir: string) => [`cast/runner_${o}.glb`, `${dir}/${o}`, `${dir}_diff_2k.jpg`];",
      },
      ["cast/runner_hoodie.glb", "cast/runner_tee.glb", "cast/nobody.glb", "textures/sand_diff_2k.jpg"],
    );
    expect(unusedIn(film)).toEqual(["cast/nobody.glb", "textures/sand_diff_2k.jpg"]);
    expect(collectUsedCredits(film, { used: true }).rows.map((r) => r.file)).toEqual([
      "assets/public/cast/runner_hoodie.glb",
      "assets/public/cast/runner_tee.glb",
    ]);
  });

  it("says which loaded models the credits cannot list for want of a source row", () => {
    const film = makeFilm(
      { "src/world.ts": `loadModel("models/tank.glb"); loadModel("models/t62a.glb");` },
      ["models/t62a.glb"],
    );
    writeFileSync(join(film, "assets/public/models/tank.glb"), "stub");
    const warnings = collectUsedCredits(film, { used: true }).warnings.join("\n");
    expect(warnings).toContain("models/tank.glb");
    expect(warnings).not.toContain("t62a");
  });

  it("deletes nothing while paths are built at run time, until --force", () => {
    const film = makeFilm(
      { "src/kit.ts": "export const clip = (n: string) => `motion/mixamo/${n}.fbx`;" },
      ["models/nobody.glb"],
    );
    const prune = (...flags: string[]) =>
      spawnSync("bun", ["scripts/real-asset.ts", "prune", "--film", film, ...flags], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        windowsHide: true,
        timeout: 60_000,
      });
    const file = join(film, "assets/public/models/nobody.glb");

    const refused = prune("--json");
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ dryRun: false, refused: true, removed: [] });
    expect(existsSync(file)).toBe(true);

    const forced = prune("--force");
    expect(forced.status, forced.stderr).toBe(0);
    expect(existsSync(file)).toBe(false);
  });
});
