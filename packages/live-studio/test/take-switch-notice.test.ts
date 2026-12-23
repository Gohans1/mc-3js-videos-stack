import { expect, test } from "bun:test";

const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.assign(globalThis, {
  window: globalThis.window ?? globalThis,
  localStorage: globalThis.localStorage ?? storage,
  sessionStorage: globalThis.sessionStorage ?? storage,
});

const { get, say, sayTakeSwitched } = await import("../app/core/store");

test("the words a take switch loses stay after the sound mix's notice, until the next switch", () => {
  const lost = ["WARN 2 of 3 words of the take are not heard"];

  sayTakeSwitched("Take 01 switched", lost);
  say("Sound updated");

  expect(get().takeWarnings).toEqual(lost);

  sayTakeSwitched("Take 01 switched", []);

  expect(get().takeWarnings).toEqual([]);
});
