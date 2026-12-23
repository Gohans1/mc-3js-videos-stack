import assert from "node:assert/strict";
import { test } from "node:test";

import { filmConsole } from "../src/film-console.mjs";

test("a film's console.log prints each distinct line once, up to one budget, and counts the rest", () => {
  const film = filmConsole(60, 20);
  assert.equal(film.line("first"), "first");
  assert.equal(film.line("first"), "");
  assert.equal(film.line("x".repeat(25)), `${"x".repeat(20)}... (25 characters)`);
  assert.equal(film.note(), "");

  assert.equal(film.line("y".repeat(20)), "");
  assert.equal(film.line("z"), "");
  assert.equal(film.line("first"), "");
  assert.match(film.note(), /^2 more /);
});
