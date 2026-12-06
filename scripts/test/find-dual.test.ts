import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { type Entry, run } from "../find";
import type { OpenFilmLookup } from "../search/openfilm";

const pool: Entry[] = [
  { id: "mc-step-stone", kind: "mc", cat: "blocks", title: "Stone step", about: "footsteps", secs: 0.5, src: "minecraft", data: { license: "Minecraft 26.3 Assets", source: "minecraft" } },
  { id: "of-step", kind: "sfx", cat: "foley", title: "Footsteps on stone", about: "", src: "openfilm", secs: 1, data: { upstreamId: "audio/step.mp3", license: "CC0 1.0" } },
  { id: "of-theme", kind: "bgm", cat: "calm", title: "Gentle strings", about: "", src: "openfilm", secs: 60, data: { upstreamId: "audio/theme.mp3", license: "CC0 1.0" } },
];
const noJev = async (): Promise<never> => {
  throw new Error("Jev must not run");
};
const favorites = favoriteLists(join(tmpdir(), "find-hybrid-no-stars"));
const lookup: OpenFilmLookup = async (_query, eligible) => ({
  hits: eligible.filter((entry) => entry.src === "openfilm").map((entry) => ({ entry, score: 0.8 })),
  categories: ["sound", "music"],
  notes: [],
});

type OutputHit = Partial<Entry> & { key: string; alsoKeyword?: boolean; rank?: number };
const semanticEntries = (output: { keyword: { results: OutputHit[] }; semantic: { results: OutputHit[] } }) =>
  output.semantic.results.map((hit) =>
    hit.alsoKeyword ? output.keyword.results.find((word) => word.key === hit.key)! : hit,
  );

test("dual search returns independent keyword/semantic blocks, honors pre-filters, and skips MC-only lookups", async () => {
  const dual = JSON.parse(await run(["stone", "--kind", "sound", "--json"], pool, noJev, undefined, favorites, lookup));
  expect(dual.mode).toBe("dual");
  expect(dual.schemaVersion).toBe(2);
  expect(dual.keyword.results.map((x: Entry) => x.id)).toEqual(["mc-step-stone", "of-step"]);
  expect(semanticEntries(dual).map((x) => x.id)).toEqual(["of-step", "of-theme"]);
  expect(dual.semantic.results[0].alsoKeyword).toBe(true);
  expect(dual.semantic.results[1].alsoKeyword).toBe(false);

  const mc = JSON.parse(
    await run(["stone", "--kind", "mc", "--json"], pool, noJev, undefined, favorites, async () => {
      throw new Error("unexpected network");
    }),
  );
  expect(mc.keyword.results.map((x: Entry) => x.id)).toEqual(["mc-step-stone"]);
  expect(mc.semantic.results).toEqual([]);

  const dur = JSON.parse(await run(["stone", "--kind", "sound", "--dur", "0-2", "--json"], pool, noJev, undefined, favorites, lookup));
  expect(semanticEntries(dur).map((e) => e.id)).toEqual(["of-step"]);
  const lic = JSON.parse(await run(["stone", "--license", "free", "--json"], pool, noJev, undefined, favorites, lookup));
  expect(lic.keyword.results.every((e: Entry) => e.src === "openfilm")).toBe(true);
});

test("dual JSON keeps distinct sources, offset/limit isolation, and non-representative family takes", async () => {
  const local = { ...pool[1]!, id: "shared", src: "kenney", title: "Stone step", data: { license: "CC0" } };
  const remote = { ...pool[1]!, id: "shared", title: "Air whoosh" };
  const distinct = JSON.parse(await run(["stone", "--json"], [local, remote], noJev, undefined, favorites, lookup));
  expect(distinct.keyword.results.map((h: Entry) => h.src)).toEqual(["kenney"]);
  expect(distinct.semantic.results[0]).toMatchObject({ id: "shared", src: "openfilm", alsoKeyword: false });

  const paged = JSON.parse(await run(["stone", "--offset", "1", "-n", "1", "--json"], pool, noJev, undefined, favorites, lookup));
  expect(paged.keyword.results.map((h: Entry) => h.id)).toEqual(["of-step"]);
  expect(semanticEntries(paged).map((h) => h.id)).toEqual(["of-theme"]);
  expect([paged.keyword.results[0].rank, paged.semantic.results[0].rank]).toEqual([2, 2]);

  const takes: Entry[] = [1, 2].map((variant) => ({
    ...pool[1]!,
    id: `take-${variant}`,
    data: { ...pool[1]!.data, family: "footsteps", variant },
  }));
  const nonRep = JSON.parse(
    await run(["stone", "--json"], takes, noJev, undefined, favorites, async (_q, eligible) => ({
      hits: eligible.filter((e) => e.id === "take-2").map((e) => ({ entry: e, score: 0.9 })),
      categories: ["sound"],
      notes: [],
    })),
  );
  expect(semanticEntries(nonRep).map((h) => h.id)).toEqual(["take-2"]);
});

test("OpenFilm failure falls back to keyword without Jev, and explicit --semantic refuses OpenFilm fallback", async () => {
  const failed: OpenFilmLookup = async () => ({ hits: [], categories: ["sound"], notes: ["OpenFilm unavailable"] });
  const fb = JSON.parse(await run(["stone", "--json"], pool, noJev, undefined, favorites, failed));
  expect(fb.mode).toBe("keyword-fallback");
  expect(fb.keyword.results.map((x: Entry) => x.id)).toEqual(["mc-step-stone", "of-step"]);
  expect(fb.semantic.results).toEqual([]);

  const text = await run(
    ["stone", "--semantic", "--db", join(tmpdir(), `missing-vector-${process.pid}.sqlite`)],
    pool,
    noJev,
    undefined,
    favorites,
    async () => {
      throw new Error("OpenFilm must not replace explicit vector search");
    },
  );
  expect(text).toContain("semantic unavailable");
  expect(text).toContain("mc-step-stone");
});
