import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLiteApi } from "../src/lite-api.mjs";

const dir = mkdtempSync(join(tmpdir(), "studio-note-thumb-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("shrinks note pictures to the requested ?w= width without ever enlarging them", async () => {
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 10;\n");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "thumb-film" }));
  const source = join(dir, "source.jpg");
  const made = spawnSync(
    "ffmpeg",
    ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=540x960", "-frames:v", "1", source],
    { encoding: "utf8" },
  );
  expect(made.status, made.stderr).toBe(0);
  const api = createLiteApi({
    projectDir: dir,
    port: 5331,
    page: { dir, html: () => "<!doctype html><head></head>", error: () => null },
  });
  const posted = await api.request("/api/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      note: { id: "thumbnote1", at: "2026-12-08T09:00:00.000Z", t: 1, text: "thumb", done: false },
      img: `data:image/jpeg;base64,${readFileSync(source).toString("base64")}`,
    }),
  });
  expect(posted.status).toBe(200);

  const sizeOf = async (path: string) => {
    const res = await api.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const { width, height } = await new Bun.Image(await res.arrayBuffer()).metadata();
    return [width, height];
  };
  expect(await sizeOf("/api/note-img/thumbnote1.jpg?w=100")).toEqual([100, 178]);
  expect(await sizeOf("/api/note-img/thumbnote1.jpg?w=1024")).toEqual([540, 960]);
});
