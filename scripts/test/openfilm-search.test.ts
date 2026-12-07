import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Entry } from "../find";
import { openFilmSearch } from "../search/openfilm";

const entry = (id: string, kind = "sfx", cat = "foley"): Entry => ({
  id,
  kind,
  cat,
  title: id,
  about: "",
  src: "openfilm",
  data: { upstreamId: id },
});

test("openFilmSearch maps categories, persists SQLite cache offline, and skips pure MC queries", async () => {
  const folder = mkdtempSync(join(tmpdir(), "of-search-"));
  const cache = join(folder, "cache.sqlite");
  const sound = { ...entry("local-sfx"), data: { upstreamId: "audio/hit.mp3" } };
  const mc = { ...entry("mc-zombie", "mc"), src: "minecraft" };
  try {
    const result = await openFilmSearch("hit", [sound, entry("music", "bgm"), mc], {
      cache,
      offline: false,
      fetch: async (_url, options) => {
        const { cat } = JSON.parse(typeof options?.body === "string" ? options.body : "{}");
        const id = { sound: "audio/hit.mp3", music: "music" }[cat as string];
        return Response.json({ found: [[id, 0.8], ["unknown", 0.9]] });
      },
    });
    expect(result.hits.map((h) => h.entry.id).sort()).toEqual(["local-sfx", "music"]);
    const restored = await openFilmSearch("hit", [sound, entry("music", "bgm")], { cache, offline: true });
    expect(restored.hits.map((h) => h.entry.id).sort()).toEqual(["local-sfx", "music"]);
    const mcOnly = await openFilmSearch("zombie", [mc], {
      fetch: async () => {
        throw new Error("unexpected network");
      },
    });
    expect(mcOnly.hits).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("openFilmSearch rejects malformed scores, 503 responses, >64KB payloads, and foreign SQLite files", async () => {
  const folder = mkdtempSync(join(tmpdir(), "of-search-bad-"));
  const foreign = join(folder, "existing.sqlite");
  const original = new Database(foreign, { create: true });
  original.run("CREATE TABLE valuable(value TEXT); INSERT INTO valuable VALUES ('keep')");
  original.close();
  try {
    for (const [i, res] of [
      Response.json({ found: [["hit", "0.8"]] }),
      new Response("no", { status: 503 }),
      new Response("x".repeat(65537)),
    ].entries()) {
      const r = await openFilmSearch("hit", [entry("hit")], {
        cache: join(folder, `${i}.sqlite`),
        offline: false,
        fetch: async () => res,
      });
      expect(r.hits).toEqual([]);
    }
    const clobber = await openFilmSearch("hit", [entry("hit")], { cache: foreign, offline: false });
    expect(clobber.notes.join(" ")).toContain("separate");
    const db = new Database(foreign);
    expect(db.query("SELECT value FROM valuable").get()).toEqual({ value: "keep" });
    db.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
