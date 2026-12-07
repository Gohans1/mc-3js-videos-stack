import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SYNC_TS = join(ROOT, "scripts/voice/sync.ts");

const temps = [];
const makeTemp = (prefix = "setup-voices-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
});

const runSync = async (args, cwd, envExtra = {}) => {
  const env = { ...process.env };
  for (const [k, v] of Object.entries(envExtra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const proc = Bun.spawn([process.execPath, SYNC_TS, ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, status] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { status, stdout, stderr };
};

const rawVoice = (id, name, language = "en", v4 = true) => ({
  voice_id: id,
  name,
  language,
  category: "professional",
  use_case: "narrative_story",
  verified_languages: v4 ? [{ language, model_id: "eleven_v4" }] : [],
});

describe("setup:voices CLI (scripts/voice/sync.ts)", () => {
  test("rejects film cwd, missing keys, invalid base URL, and malformed vault.json before network calls", async () => {
    const filmDir = makeTemp();
    mkdirSync(join(filmDir, "src"), { recursive: true });
    writeFileSync(join(filmDir, "src/scene.ts"), "export {};\n");
    const rFilm = await runSync([], filmDir, { GENVOICE_API_KEY: "gv_unused" });
    expect(rFilm.status).toBe(2);
    expect(rFilm.stderr).toContain("whole repo, not one film");

    const dir = makeTemp();
    writeFileSync(join(dir, "vault.json"), "{broken");
    const rBroken = await runSync([], dir, { GENVOICE_API_KEY: "gv_test", ELEVENLABS_API_KEY: "" });
    expect(rBroken.status).toBe(1);
    expect(rBroken.stderr).toContain("vault.json");

    writeFileSync(join(dir, "vault.json"), JSON.stringify({ root: "./vault" }));
    const rNoKey = await runSync([], dir, { GENVOICE_API_KEY: "   ", ELEVENLABS_API_KEY: "" });
    expect(rNoKey.status).toBe(1);
    expect(rNoKey.stderr).toMatch(/API key/i);

    const rBadUrl = await runSync([], dir, {
      GENVOICE_API_KEY: "gv_test",
      ELEVENLABS_API_KEY: "",
      GENVOICE_API_BASE: "not-a-url",
    });
    expect(rBadUrl.status).toBe(2);
    expect(rBadUrl.stderr).toContain("GENVOICE_API_BASE");
  });

  test("preflights read-only shared-en.json before calling the server", async () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "vault.json"), JSON.stringify({ root: "./vault" }));
    const voicesDir = join(dir, "vault/voices");
    mkdirSync(voicesDir, { recursive: true });
    const cacheFile = join(voicesDir, "shared-en.json");
    writeFileSync(cacheFile, "{}");
    chmodSync(cacheFile, 0o444);

    let hitServer = false;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hitServer = true;
        return Response.json({ has_more: false, voices: [] });
      },
    });
    try {
      const r = await runSync([], dir, {
        GENVOICE_API_KEY: "gv_test",
        ELEVENLABS_API_KEY: "",
        GENVOICE_API_BASE: `http://127.0.0.1:${server.port}/v1`,
      });
      expect(r.status).toBe(1);
      expect(hitServer).toBe(false);
      expect(r.stderr).toContain("shared-en.json");
    } finally {
      chmodSync(cacheFile, 0o666);
      server.stop(true);
    }
  });

  test("syncs paginated English voices atomically, selects provider by key over proxy URL, and redacts 401 secrets", async () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "vault.json"), JSON.stringify({ root: "./custom-vault" }));

    const hits = [];
    let mode = "paginated";
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const key = req.headers.get("xi-api-key") ?? "";
        const url = new URL(req.url);
        const page = Number(url.searchParams.get("page") ?? "0");
        hits.push({ path: url.pathname, key, page });
        if (mode === "401") {
          return new Response(`Rejected ${key}`, { status: 401 });
        }
        if (mode === "single") {
          return Response.json({
            has_more: false,
            voices: [rawVoice("p_1", "Proxy Voice", "en", true)],
          });
        }
        if (page === 0) {
          return Response.json({
            has_more: true,
            voices: [rawVoice("en_1", "Alpha", "en", true), rawVoice("fr_1", "French", "fr", true)],
          });
        }
        return Response.json({
          has_more: false,
          voices: [rawVoice("en_2", "Beta", "en", false)],
        });
      },
    });
    try {
      const r1 = await runSync([], dir, {
        GENVOICE_API_KEY: "gv_ok_key",
        ELEVENLABS_API_KEY: "",
        GENVOICE_API_BASE: `http://127.0.0.1:${server.port}/v1`,
      });
      expect(r1.status).toBe(0);
      const cacheFile = join(dir, "custom-vault/voices/shared-en.json");
      const saved = JSON.parse(readFileSync(cacheFile, "utf8"));
      expect(saved.source).toBe("genvoice");
      expect(saved.totalScanned).toBe(3);
      expect(saved.totalEnglish).toBe(2);
      expect(saved.totalEnglishV4).toBe(1);
      expect(saved.truncated).toBe(false);

      mode = "single";
      const rEl = await runSync([], dir, {
        ELEVENLABS_API_KEY: "el_secret_1",
        GENVOICE_API_KEY: "gv_ignored",
        ELEVENLABS_API_BASE: `http://127.0.0.1:${server.port}/genvoice-proxy/v1`,
      });
      expect(rEl.status).toBe(0);
      expect(JSON.parse(readFileSync(cacheFile, "utf8")).source).toBe("elevenlabs");
      expect(hits.at(-1)).toEqual({
        path: "/genvoice-proxy/v1/shared-voices",
        key: "el_secret_1",
        page: 0,
      });

      mode = "401";
      const r401 = await runSync([], dir, {
        ELEVENLABS_API_KEY: "el_secret_401",
        GENVOICE_API_KEY: "gv_other_401",
        ELEVENLABS_API_BASE: `http://127.0.0.1:${server.port}/genvoice-proxy/v1`,
      });
      expect(r401.status).toBe(1);
      expect(r401.stderr).toContain("[redacted]");
      expect(r401.stderr).toContain("ELEVENLABS_API_KEY");
      expect(r401.stderr).not.toContain("el_secret_401");
      expect(r401.stderr).not.toContain("gv_other_401");
    } finally {
      server.stop(true);
    }
  });

  test("exits 1 and saves truncated flag when pagination never finishes", async () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "vault.json"), JSON.stringify({ root: "./vault" }));
    const server = Bun.serve({
      port: 0,
      fetch() {
        return Response.json({
          has_more: true,
          voices: [rawVoice("loop_1", "Looping Voice", "en", true)],
        });
      },
    });
    try {
      const r = await runSync([], dir, {
        GENVOICE_API_KEY: "gv_loop",
        ELEVENLABS_API_KEY: "",
        GENVOICE_API_BASE: `http://127.0.0.1:${server.port}/v1`,
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/stopped early|truncated/i);
      const saved = JSON.parse(readFileSync(join(dir, "vault/voices/shared-en.json"), "utf8"));
      expect(saved.truncated).toBe(true);
      expect(existsSync(join(dir, "vault/voices/shared-en.json"))).toBe(true);
    } finally {
      server.stop(true);
    }
  });
});
