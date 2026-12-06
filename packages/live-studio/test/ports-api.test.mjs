import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApi } from "../src/api.mjs";
import { openFavorites } from "../src/favorites.mjs";
import { openVoiceLibrary } from "../src/voice-library.mjs";

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "ports-api-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

const makeHarness = (dir, opts = {}) => {
  const film = {
    NAME: opts.name ?? "cell-break",
    PROJECT: "project" in opts ? opts.project : dir,
    PUBLIC: join(dir, "public"),
    ASSETS: join(dir, "assets"),
    LITE: join(dir, "lite"),
    WORK: join(dir, "work"),
    RENDERS: join(dir, "renders"),
    EDIT: join(dir, "edit.json"),
    VOICE_MAP: join(dir, "voice_map.json"),
    sound: null,
    voice: null,
    keyFiles: [],
    ratio: () => opts.ratio ?? "16:9",
    videoSource: () => opts.video ?? null,
    readChoices: () => ({}),
    choose: () => {},
    shotComments: () => [],
    trials: () => null,
    notes: { read: () => [], add: () => ({}), change: () => ({ ok: true }), picture: () => null },
    openRead: () => {
      throw new Error("unused");
    },
  };
  const page = { dir, html: () => "<html><head></head><body></body></html>", error: () => null };
  const lessons = {
    dir: join(dir, "lessons"),
    list: () => [],
    read: () => ({ error: "none" }),
    write: () => ({ error: "none" }),
    remove: () => ({ error: "none" }),
  };
  const voiceLibrary = openVoiceLibrary({
    cacheFile: join(dir, "shared-en.json"),
    env: {},
    autoSync: false,
  });
  const favorites = openFavorites(join(dir, "favorites", "default.json"));
  const options = { page, events: new Set(), send: () => {}, lessons, voiceLibrary, favorites };
  if (opts.port !== undefined) options.port = opts.port;
  if (opts.ports !== undefined) options.ports = opts.ports;
  return createApi(film, options);
};

describe("/api/film.json and /api/ports", () => {
  test("GET /api/film.json exposes metadata and defaults project/port cleanly when omitted", async () => {
    const dir = tempDir();
    const withAll = makeHarness(dir, {
      name: "demo",
      ratio: "9:16",
      video: "/tmp/draft.mp4",
      project: dir,
      port: 4325,
    });
    const r1 = await withAll.request("/api/film.json");
    expect(r1.status).toBe(200);
    expect(r1.headers.get("cache-control")).toBe("no-store");
    expect(await r1.json()).toMatchObject({
      name: "demo",
      ratio: "9:16",
      video: true,
      project: dir,
      port: 4325,
    });

    const minimal = makeHarness(dir, {
      name: "min",
      ratio: "16:9",
      video: null,
      project: undefined,
    });
    const r2 = await minimal.request("/api/film.json");
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({
      name: "min",
      ratio: "16:9",
      video: false,
      project: null,
      port: null,
    });
  });

  test("GET /api/ports forwards refresh flags and sanitizes paths in 500 errors", async () => {
    const dir = tempDir();
    const calls = [];
    const api = makeHarness(dir, {
      port: 4325,
      ports: {
        getSnapshot: async (args) => {
          calls.push(args);
          return { currentPort: 4325, studios: [] };
        },
      },
    });
    expect((await api.request("/api/ports")).status).toBe(200);
    expect((await api.request("/api/ports?refresh=1")).status).toBe(200);
    expect((await api.request("/api/ports?refresh=0")).status).toBe(200);
    expect(calls).toEqual([
      { currentPort: 4325, forceRefresh: false },
      { currentPort: 4325, forceRefresh: true },
      { currentPort: 4325, forceRefresh: false },
    ]);

    const failing = makeHarness(dir, {
      port: 4325,
      ports: {
        getSnapshot: async () => {
          throw new Error("Port scan failed at C:\\secret\\path");
        },
      },
    });
    const errRes = await failing.request("/api/ports");
    expect(errRes.status).toBe(500);
    expect(errRes.headers.get("cache-control")).toBe("no-store");
    expect(await errRes.json()).toEqual({ error: "Port scan failed at <path>" });
  });
});
