import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loginNeeded, type Tab } from "../real-asset/browser";
import { heldMixamo, mixamoFile, onMixamo, searchMixamo } from "../real-asset/mixamo";

const CLI = join(import.meta.dir, "../real-asset.ts");
const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const ID = "c9c68c4c-b96c-11e4-a802-0aaa78deedf9";

describe("heldMixamo finds a held clip only in the variant asked for", () => {
  const ledger = { "Female_Start_Walking_c9c68c4c.fbx": { id: ID, inplace: false } };

  test("the travelling clip for a travelling request", () => {
    expect(heldMixamo(ledger, ID, false)).toBe("Female_Start_Walking_c9c68c4c.fbx");
  });

  test("nothing for an in-place request, so the in-place version gets exported", () => {
    expect(heldMixamo(ledger, ID, true)).toBeUndefined();
  });
});

describe("mixamoFile names a new clip without overwriting the other variant", () => {
  test("the plain name when it is free", () => {
    expect(mixamoFile("Female Start Walking", ID, true, () => false)).toBe(
      "Female_Start_Walking_c9c68c4c.fbx",
    );
  });

  test("a variant suffix when the other variant already has the plain name", () => {
    const taken = (f: string) => f === "Female_Start_Walking_c9c68c4c.fbx";
    expect(mixamoFile("Female Start Walking", ID, true, taken)).toBe(
      "Female_Start_Walking_c9c68c4c_inplace.fbx",
    );
    expect(mixamoFile("Female Start Walking", ID, false, taken)).toBe(
      "Female_Start_Walking_c9c68c4c_travel.fbx",
    );
  });
});

type PageRead = { origin: string; token?: string; refused?: boolean; navigating?: boolean };
const HOME: PageRead = { origin: "https://www.mixamo.com", token: "t" };
const ADOBE: PageRead = { origin: "https://auth.services.adobe.com" };

const fakeMixamo = async (url: string) =>
  Response.json(url.includes("/primary") ? { primary_character_id: "c" } : { results: [] });
const refusing = async () => new Response(null, { status: 401 });

const fakePage = (...reads: PageRead[]): Tab => {
  let read = 0;
  return {
    evaluate: async <T>(fn: string, ...args: unknown[]) => {
      const at = reads[Math.min(read++, reads.length - 1)]!;
      if (at.navigating) throw new Error("Execution context was destroyed");
      const script = new Function("location", "localStorage", "fetch", `return (${fn})`);
      const storage = {
        get access_token() {
          if (at.origin === "null") throw new Error("SecurityError: localStorage is not available");
          return at.token;
        },
      };
      return script({ origin: at.origin }, storage, at.refused ? refusing : fakeMixamo)(...args) as T;
    },
    close: async () => {},
  };
};

const searchWithin = (waitMs: number, ...pages: Tab[]) =>
  onMixamo(
    async (fresh) => pages[fresh ? 1 : 0]!,
    (tab) => searchMixamo(tab, "walk", 1),
    waitMs,
  );
const search = (...pages: Tab[]) => searchWithin(50, ...pages);

describe("a Mixamo sign-in is not judged from one early read of the page", () => {
  test("waits for a token the site writes after the page has loaded", async () => {
    const late = fakePage({ origin: HOME.origin }, { origin: HOME.origin }, HOME);
    expect(await searchWithin(5_000, late)).toEqual([]);
  });

  test("tries a fresh tab when the first one is left on another site", async () => {
    expect(await search(fakePage(ADOBE), fakePage(HOME))).toEqual([]);
  });

  test("keeps polling when the page navigates during the token check", async () => {
    const moving = fakePage(HOME, { ...HOME, navigating: true }, HOME);
    expect(await searchWithin(5_000, moving)).toEqual([]);
  });

  test("tries a fresh tab when Mixamo refuses the first one's token", async () => {
    expect(await search(fakePage({ ...HOME, refused: true }), fakePage(HOME))).toEqual([]);
  });

  test.each([
    ["no token on Mixamo", { origin: HOME.origin }],
    ["a refused token", { ...HOME, refused: true }],
    ["Adobe's sign-in page", ADOBE],
    ["Adobe's older sign-in page", { origin: "https://ims-na1.adobelogin.com" }],
  ])("asks for a login when both tabs have %s", async (_, at) => {
    await expect(search(fakePage(at), fakePage(at))).rejects.toThrow(
      /not logged into mixamo\.com in the Chrome profile .+--user-data-dir/,
    );
  });

  test.each([
    ["an error page", { origin: "null" }],
    ["another site", { origin: "https://www.adobe.com" }],
  ])("says mixamo.com did not load when both tabs are on %s", async (_, at) => {
    await expect(search(fakePage(at), fakePage(at))).rejects.toThrow(
      `mixamo.com did not load (the tab was on ${at.origin})`,
    );
  });

  test.each([
    ["the export fails", new Error("Mixamo failed the export")],
    ["Mixamo refuses the token mid-job", loginNeeded("mixamo.com")],
  ])("runs the job once when %s, so nothing is exported twice", async (_, fault) => {
    let runs = 0;
    const job = onMixamo(
      async () => fakePage(HOME),
      async () => {
        runs++;
        throw fault;
      },
      50,
    );
    await expect(job).rejects.toBe(fault);
    expect(runs).toBe(1);
  });
});

describe("Mixamo CLI offline info and in-place loop speed hint", () => {
  const setupVault = () => {
    const local = tempDir("ra-mixamo-vault-");
    const dir = join(local, "motion", "mixamo");
    mkdirSync(join(dir, "_tools"), { recursive: true });
    writeFileSync(join(dir, "Female_Normal_Walk_c9c68c4c.fbx"), "travel");
    writeFileSync(join(dir, "Female_Normal_Walk_c9c68c4c_inplace.fbx"), "inplace");
    writeFileSync(
      join(dir, "SOURCES.json"),
      JSON.stringify({
        "Female_Normal_Walk_c9c68c4c.fbx": {
          id: ID,
          title: "Female Normal Walk",
          author: "Mixamo",
          inplace: false,
          license: "Adobe Mixamo (royalty-free)",
          url: "https://www.mixamo.com/#/?query=Female%20Normal%20Walk",
        },
        "Female_Normal_Walk_c9c68c4c_inplace.fbx": {
          id: ID,
          title: "Female Normal Walk",
          author: "Mixamo",
          inplace: true,
          license: "Adobe Mixamo (royalty-free)",
          url: "https://www.mixamo.com/#/?query=Female%20Normal%20Walk",
        },
      }),
    );
    writeFileSync(
      join(dir, "_tools", "facts.json"),
      JSON.stringify({
        "Female_Normal_Walk_c9c68c4c.fbx": {
          seconds: 1.17,
          moves: "forward",
          speed: 1.25,
          loops: true,
          pose: false,
          from: "stand",
          to: "stand",
          turn: 0,
        },
        "Female_Normal_Walk_c9c68c4c_inplace.fbx": {
          seconds: 1.17,
          moves: "in place",
          speed: 0,
          loops: true,
          pose: false,
          from: "stand",
          to: "stand",
          turn: 0,
        },
      }),
    );
    return local;
  };

  test("a get that needs the login names the other variant the shelf already holds", () => {
    const film = tempDir("ra-mixamo-film-");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    for (const [held, ask, hint] of [
      ["_inplace", [], "add --in-place"],
      ["", ["--in-place"], "drop --in-place"],
    ] as const) {
      const local = setupVault();
      const dir = join(local, "motion", "mixamo");
      const ledger = JSON.parse(readFileSync(join(dir, "SOURCES.json"), "utf8"));
      for (const file of Object.keys(ledger))
        if (file !== `Female_Normal_Walk_c9c68c4c${held}.fbx`) delete ledger[file];
      writeFileSync(join(dir, "SOURCES.json"), JSON.stringify(ledger));
      const run = Bun.spawnSync(["bun", CLI, "get", `mixamo:${ID}`, ...ask, "--film", film], {
        env: {
          ...process.env,
          MC_VAULT_ROOT: local,
          REAL_BROWSER_PORT: "59871",
          REAL_BROWSER_CHROME: join(local, "no-chrome.exe"),
        },
      });
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr.toString()).toContain(hint);
    }
  });

  test("get --in-place on a looping in-place clip hints speed: <m/s> in next", () => {
    const local = setupVault();
    const film = tempDir("ra-mixamo-film-");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");

    const inPlace = Bun.spawnSync(
      ["bun", CLI, "get", `mixamo:${ID}`, "--in-place", "--film", film, "--json"],
      { env: { ...process.env, MC_VAULT_ROOT: local } },
    );
    expect(inPlace.exitCode, inPlace.stderr.toString()).toBe(0);
    const report = JSON.parse(inPlace.stdout.toString());
    expect(report.next).toContain("speed: <m/s>");
    expect(report.next).toContain("--in-place");

    const travel = Bun.spawnSync(["bun", CLI, "get", `mixamo:${ID}`, "--film", film, "--json"], {
      env: { ...process.env, MC_VAULT_ROOT: local },
    });
    expect(travel.exitCode, travel.stderr.toString()).toBe(0);
    expect(JSON.parse(travel.stdout.toString()).next).not.toContain("speed: <m/s>");
  });

  test("info mixamo:<uuid> serves offline vault metadata for both travelling and in-place variants", () => {
    const local = setupVault();
    const env = { ...process.env, MC_VAULT_ROOT: local };

    const jsonRes = Bun.spawnSync(["bun", CLI, "info", `mixamo:${ID}`, "--json"], { env });
    expect(jsonRes.exitCode, jsonRes.stderr.toString()).toBe(0);
    const info = JSON.parse(jsonRes.stdout.toString());
    expect(info.name).toBe("Female Normal Walk");
    expect(info.type).toBe("motion");
    expect(info.variants).toHaveLength(2);
    expect(info.variants[0]).toMatchObject({
      command: `mixamo:${ID}`,
      inplace: false,
      clip: "1.17 s, forward 1.25 m/s, loops, stand",
    });
    expect(info.variants[1]).toMatchObject({
      command: `mixamo:${ID} --in-place`,
      inplace: true,
      clip: "1.17 s, in place, loops, stand",
    });

    const textRes = Bun.spawnSync(["bun", CLI, "info", `mixamo:${ID}`], { env });
    expect(textRes.exitCode, textRes.stderr.toString()).toBe(0);
    const out = textRes.stdout.toString();
    expect(out).toContain("1.17 s, forward 1.25 m/s, loops, stand");
    expect(out).toContain("1.17 s, in place, loops, stand");
    expect(out).toContain(`${ID} --in-place`);

    const missing = Bun.spawnSync(
      ["bun", CLI, "info", "mixamo:00000000-0000-4000-8000-000000000000"],
      { env },
    );
    expect(missing.exitCode).toBe(2);
  });
});
