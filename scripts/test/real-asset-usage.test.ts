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

const writeModel = (film: string, rel: string) => {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, meshes: [{}] }));
  const head = Buffer.alloc(20);
  head.write("glTF");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(head.length + json.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.write("JSON", 16);
  writeFileSync(join(film, "assets/public", rel), Buffer.concat([head, json]));
};

const short = (rows: { file: string }[]) => rows.map((r) => r.file.replace("assets/public/", ""));
const unusedIn = (film: string) => short(findUnusedFilmAssets(film).unused);
const unsureIn = (film: string) => short(findUnusedFilmAssets(film).unsure);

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
    expect(unusedIn(film)).toEqual([]);
    expect(unsureIn(film)).toEqual(["cast/Male_Adult_12.glb"]);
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

  it("keeps and credits every file of a place whose asset folder the code declares", () => {
    const film = makeFilm(
      { "src/world.ts": `export const asset = (path: string) => "worlds/shop/" + path;` },
      ["worlds/shop/textures/brick_diff_1k.jpg", "worlds/yard/fence.glb"],
    );
    expect(unusedIn(film)).toEqual(["worlds/yard/fence.glb"]);
    expect(short(collectUsedCredits(film, { used: true }).rows)).toEqual([
      "worlds/shop/textures/brick_diff_1k.jpg",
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

  it("keeps a name built on a short prefix or after a folder held in a constant", () => {
    const film = makeFilm(
      {
        "src/cast.ts": `export const as = (who: string) => \`bj_\${who}\`;
          const F = "models/food/";
          export const sushi = \`\${F}sushi-platter.glb\`;`,
      },
      ["cast/bj_vendor.glb", "models/food/sushi-platter.glb"],
    );
    expect(short(collectUsedCredits(film, { used: true }).rows)).toEqual([
      "cast/bj_vendor.glb",
      "models/food/sushi-platter.glb",
    ]);
  });

  it("cannot tell about a file a built path could reach, so asks for its credit", () => {
    const film = makeFilm(
      {
        "src/world.ts": `export const load = (who: string) => castPerson(\`cast/\${who}.glb\`);
          export const CLIPS = "motion/mixamo/";`,
      },
      ["cast/someone.glb", "motion/mixamo/Walk.fbx", "models/nobody.glb"],
    );
    expect(unusedIn(film)).toEqual(["models/nobody.glb"]);
    expect(unsureIn(film).sort()).toEqual(["cast/someone.glb", "motion/mixamo/Walk.fbx"]);
    const credits = collectUsedCredits(film, { used: true });
    expect(credits.rows).toEqual([]);
    expect(short(credits.maybe).sort()).toEqual(["cast/someone.glb", "motion/mixamo/Walk.fbx"]);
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

  it("keeps and asks credit for a possible source of a loaded model that has no source row", () => {
    const film = makeFilm({ "src/world.ts": `loadModel("models/tank.glb");` }, ["models/t62a.glb"]);
    writeModel(film, "models/tank.glb");
    expect(unusedIn(film)).toEqual([]);
    expect(unsureIn(film)).toEqual(["models/t62a.glb"]);

    const [kept] = findUnusedFilmAssets(film).unsure;
    const [asked] = collectUsedCredits(film, { used: true }).maybe;
    expect(asked.file).toBe("assets/public/models/t62a.glb");
    expect(asked.why).toBe(kept!.why);
    expect(asked.why).toContain("models/tank.glb");
  });

  it("keeps a possible source of a model that only a built path loads and that has no source row", () => {
    const film = makeFilm(
      { "src/world.ts": "export const wear = (k: string) => loadModel(`cast/wear/${k}.glb`);" },
      ["models/coat.glb"],
    );
    mkdirSync(join(film, "assets/public/cast/wear"), { recursive: true });
    writeModel(film, "cast/wear/red.glb");
    expect(unusedIn(film)).toEqual([]);
    expect(short(collectUsedCredits(film, { used: true }).maybe)).toEqual(["models/coat.glb"]);
  });

  it("warns about an import it cannot follow, and only about those", () => {
    const film = makeFilm(
      {
        "src/world.ts": `import * as THREE from "three";
          import { readFileSync } from "node:fs";
          import { buildLivingRoomHome } from "film-props/sets/living-room-home";
          import { compileTiming } from "live-studio/src/timing.mjs";
          import "film-nowhere/set";
          import clip from "./world.ts?url";`,
        "lab/old.ts": `import "./gone";`,
      },
      [],
    );
    const [warning, ...more] = findUnusedFilmAssets(film).warnings;
    expect(more).toEqual([]);
    expect(warning).toContain('src/world.ts "film-nowhere/set"');
    expect(warning).toContain('lab/old.ts "./gone"');
    expect(warning).not.toContain("three");
    expect(warning).not.toContain("live-studio");
    expect(warning).not.toContain("?url");
  });

  it("asks for the source of a model the code loads, apart from one a built path only may reach", () => {
    const film = makeFilm(
      {
        "src/world.ts": `export const clip = (n: string) => motionLibrary(\`motion/\${n}.fbx\`);
          loadModel("models/named.glb");`,
      },
      [],
    );
    mkdirSync(join(film, "assets/public/motion"), { recursive: true });
    mkdirSync(join(film, "assets/public/models"), { recursive: true });
    writeModel(film, "models/named.glb");
    writeFileSync(join(film, "assets/public/motion/Walk.fbx"), "stub");
    const { warnings } = collectUsedCredits(film, { used: true });
    const sure = warnings.find((w) => w.includes("models/named.glb"));
    const reached = warnings.find((w) => w.includes("motion/Walk.fbx"));
    expect(sure).toBeDefined();
    expect(reached).toBeDefined();
    expect(reached).not.toBe(sure);
  });

  it("warns that a path joined with + for the film's own loader is built at run time", () => {
    const film = makeFilm(
      { "src/world.ts": `export const truck = (k: string) => park("vehicles/truck_" + k + ".glb");` },
      [],
    );
    expect(findUnusedFilmAssets(film).warnings.join()).toContain("at run time");
  });

  it("does not take a loaded clip without a source row for a model built from another", () => {
    const film = makeFilm({ "src/world.ts": `motionLibrary("motion/Walk.fbx");` }, ["models/dog.glb"]);
    mkdirSync(join(film, "assets/public/motion"), { recursive: true });
    writeFileSync(join(film, "assets/public/motion/Walk.fbx"), "Kaydara FBX Binary AnimationStack");
    expect(unusedIn(film)).toEqual(["models/dog.glb"]);
    expect(collectUsedCredits(film, { used: true }).maybe).toEqual([]);
  });

  it("names the film file whose syntax it cannot read", () => {
    const film = makeFilm({ "src/broken.ts": "export const x = 1;\nconst y = ;\n" }, []);
    expect(() => findUnusedFilmAssets(film)).toThrow("broken.ts:2");
  });

  it("deletes nothing while paths are built at run time, until --force, and never what it cannot tell", () => {
    const film = makeFilm(
      { "src/kit.ts": "export const clip = (n: string) => `motion/mixamo/${n}.fbx`;" },
      ["models/nobody.glb", "motion/mixamo/Walk.fbx"],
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
    expect(refused.status).toBe(2);
    expect(JSON.parse(refused.stdout)).toMatchObject({ dryRun: false, refused: true, removed: [] });
    expect(existsSync(file)).toBe(true);

    const forced = prune("--force");
    expect(forced.status, forced.stderr).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(film, "assets/public/motion/mixamo/Walk.fbx"))).toBe(true);
  });
});
