import { expect, test } from "bun:test";
import { keywordSearch, kindFilter, presetEntries, run } from "../find";

test("find separates stock faces, intensity ramps, and manga marks", async () => {
  const faces = presetEntries().filter((entry) => entry.kind === "face");
  const ids = faces.map((entry) => entry.id);
  expect(ids).toEqual(expect.arrayContaining(["face/angry", "face/ramp/anger", "face/mark/question"]));
  const scope = kindFilter(["face/anger"], faces);
  expect(scope.bad).toEqual([]);
  expect(faces.filter(scope.test).map((entry) => entry.id)).toContain("face/pouty");
  const show = await run(["--show", "face/angry", "--offline"], faces);
  expect(show).toContain('wear.set("angry")');
});

test("intent and Vietnamese aliases beat emoji lookalikes while unrelated foreign text does not match", async () => {
  const faces = presetEntries().filter((entry) => entry.kind === "face");
  const pool = [
    ...faces,
    { kind: "asset", id: "emoji-angry", title: "Angry emoji face", cat: "sticker", about: "mad pissed" },
    { kind: "asset", id: "emoji-question", title: "question mark above head", cat: "sticker", about: "question mark above head" },
  ];
  for (const query of ["mad", "pissed", "giận"]) {
    const hits = keywordSearch(pool, query).matches.slice(0, 4).map(({ id }) => id);
    expect(hits[0]).toBe("face/angry");
    expect(hits.toSorted()).toEqual(["face/angry", "face/furious", "face/pouty", "face/tantrum"]);
  }
  expect(keywordSearch(pool, "question mark above head").matches[0]?.id).toBe("face/mark/question");
  expect(await run(["tức giận", "--kind", "face", "-n", "4", "--offline"], faces)).toContain("face/angry");

  const foreign = keywordSearch(faces, "une expression en colère");
  expect(foreign.foreign).toBe(true);
  expect(foreign.matches).toEqual([]);
});
