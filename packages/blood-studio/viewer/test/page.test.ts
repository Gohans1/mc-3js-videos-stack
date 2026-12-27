import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { createPictures, LOADS_AT_ONCE } from "../../web/pictures.js";

const HOME = resolve(import.meta.dir, "../..");
const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Every module that has to be there before `entry` runs; what it imports later is not followed. */
function startOf(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (!existsSync(join(HOME, path))) return;
    for (const { kind, path: to } of transpiler.scanImports(readFileSync(join(HOME, path), "utf8"))) {
      if (kind !== "import-statement") continue;
      if (!to.startsWith(".")) visit(to);
      else visit(join(dirname(path), /\.\w+$/.test(to) ? to : `${to}.ts`).replaceAll("\\", "/"));
    }
  };
  visit(entry);
  return [...seen].sort();
}

test("the page starts with its own parts alone: no viewer, no 3D, no room", () => {
  expect(startOf("web/boot.js")).toEqual([
    "web/abi.js",
    "web/alive.js",
    "web/boot.js",
    "web/host.js",
    "web/input.js",
    "web/pictures.js",
    "web/portals.js",
  ]);
});

test("the page asks at once for what it starts with, and for nothing of the viewer", () => {
  const page = readFileSync(join(HOME, "web/index.html"), "utf8");
  const early = [...page.matchAll(/<link rel="(?:modulepreload|preload)" href="([^"]+)"/g)].map(([, href]) => href!);
  for (const path of startOf("web/boot.js")) expect(early).toContain(path.replace("web/", ""));
  expect(early.filter((href) => /viewer|pic\/|decoder|transcoder/.test(href))).toEqual([]);
});

test("a sound and a film play without three.js or a stage", () => {
  for (const entry of ["viewer/src/blood-viewer.ts", "viewer/src/kinds/media.ts"]) {
    const start = startOf(entry);
    expect(start.filter((path) => path.startsWith("three") || path.endsWith("/stage.ts"))).toEqual([]);
    expect(start.length).toBeGreaterThan(2);
  }
});

class FakeImage extends EventTarget {
  static all: FakeImage[] = [];
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  src = "";
  constructor() {
    super();
    FakeImage.all.push(this);
  }
  removeAttribute() {
    this.src = "";
  }
  remove() {}
  animate() {}
}

test("pictures that never arrive leave the server free, and one that fails makes room for the next", () => {
  const before = globalThis.Image;
  globalThis.Image = FakeImage as never;
  try {
    const pictures = createPictures({ append() {} } as never);
    const slots = new Set(Array.from({ length: 40 }, (_, i) => i));
    for (const slot of slots) pictures.at(slot, `p${slot}`);
    pictures.keepOnly(slots);
    const asked = () => FakeImage.all.filter((image) => image.src);
    expect(asked().length).toBe(LOADS_AT_ONCE);
    // Six connections: one hears the server's news, and a search and a sound need one each.
    expect(LOADS_AT_ONCE).toBeLessThanOrEqual(3);
    asked()[0]!.dispatchEvent(new Event("error"));
    expect(asked().length).toBe(LOADS_AT_ONCE + 1);
    // Cards that left the screen no longer hold a place.
    pictures.keepOnly(new Set());
    pictures.at(99, "late");
    pictures.keepOnly(new Set([99]));
    expect(FakeImage.all.at(-1)!.src).toBe("pic/late.webp");
  } finally {
    globalThis.Image = before;
  }
});
