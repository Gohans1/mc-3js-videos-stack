import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");
const colors = (text: string) => [...text.matchAll(/(?:#|0x)([0-9a-f]{6})\b/gi)].map((m) => m[1]!.toLowerCase());
const palette = new Set(colors(read("app/flexoki.blood")));

test("the page and the viewer use the app's colours", () => {
  expect(palette.size).toBeGreaterThan(20);
  for (const path of ["web/index.html", "web/icon.svg", "web/app.webmanifest", "viewer/src/look.ts"]) {
    const used = colors(read(path));
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((color) => !palette.has(color))).toEqual([]);
  }
});

test("no other file of the viewer's interface names a colour", () => {
  for (const path of ["toolbar.ts", "transport.ts", "blood-viewer.ts", "stage.ts", "kinds/media.ts"])
    expect(read(`viewer/src/${path}`).match(/#[0-9a-f]{6}\b/gi) ?? []).toEqual([]);
});
