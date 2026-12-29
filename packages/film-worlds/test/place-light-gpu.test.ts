import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "../../film-stage/test/gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/place-light-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test.each(["airport", "korea-border"])("%s: lamps of the film that are on while the place takes its light do not stay in it", async (place) => {
  const look = (filmLamps: boolean) => page.run<{ ball: number; given: boolean }>(`ballInRoom("${place}", ${filmLamps})`);
  const alone = await look(false);
  const withFilm = await look(true);
  expect(alone.ball).toBeGreaterThan(5);
  expect(withFilm.ball).toBe(alone.ball);
  expect(withFilm.given).toBe(true);
}, 60_000);
