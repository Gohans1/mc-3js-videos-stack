import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../real-asset.ts");

const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const runCliAsync = async (args: string[], env: Record<string, string | undefined> = {}) => {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) merged[k] = v;
  }
  const proc = Bun.spawn(["bun", CLI, ...args], { env: merged, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
};

const setupSketchfabShelf = () => {
  const ext = tempDir("ra-sa-shelf-");
  const shelf = join(ext, "real");
  mkdirSync(join(shelf, "sketchfab"), { recursive: true });
  writeFileSync(join(shelf, "sketchfab/sa0001.glb"), "");
  writeFileSync(join(shelf, "sketchfab/by0001.glb"), "");
  writeFileSync(
    join(shelf, "catalog.json"),
    JSON.stringify({
      "sketchfab:sa0001": {
        id: "sketchfab:sa0001",
        name: "Vintage Lamp",
        type: "model",
        categories: ["Furniture"],
        tags: ["lamp"],
        polycount: 1200,
        license: "CC Attribution-ShareAlike",
        author: "Maker",
        url: "https://sketchfab.com/3d-models/vintage-lamp-sa0001",
        files: ["sketchfab/sa0001.glb"],
        MB: 1.2,
      },
      "sketchfab:by0001": {
        id: "sketchfab:by0001",
        name: "Plain Lamp",
        type: "model",
        categories: ["Furniture"],
        tags: ["lamp"],
        polycount: 800,
        license: "CC Attribution",
        author: "Maker",
        url: "https://sketchfab.com/3d-models/plain-lamp-by0001",
        files: ["sketchfab/by0001.glb"],
        MB: 0.9,
      },
    }),
  );
  return { ext };
};

describe("CC BY-SA Sketchfab info and shelf advertise --allow-share-alike", () => {
  test("info offline shelf fallback prints --allow-share-alike in next and warns about ShareAlike", async () => {
    const { ext } = setupSketchfabShelf();
    const env = { MC_VAULT_EXTERNAL: ext, SKETCHFAB_API_TOKEN: "" };

    const text = await runCliAsync(["info", "sketchfab:sa0001"], env);
    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).toContain(
      "next: bun run real-asset get sketchfab:sa0001 --allow-share-alike",
    );
    expect(text.stdout).toContain("shareAlike: true");
    expect(text.stdout).toMatch(/--allow-share-alike.*Fab/i);

    const jsonRes = await runCliAsync(["info", "sketchfab:sa0001", "--json"], env);
    expect(jsonRes.exitCode, jsonRes.stderr).toBe(0);
    const data = JSON.parse(jsonRes.stdout);
    expect(data).toMatchObject({
      id: "sketchfab:sa0001",
      allowed: true,
      shareAlike: true,
    });
    expect(data.note).toMatch(/--allow-share-alike.*Fab/i);
  });

  test("info online Sketchfab branch prints --allow-share-alike for by-sa and omits next for disallowed by-nc-sa", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/v3/models/sa9999") {
          return Response.json({
            name: "Arcade Cabinet",
            license: {
              slug: "by-sa",
              label: "CC Attribution-ShareAlike",
              fullName: "Creative Commons Attribution-ShareAlike 4.0",
            },
            user: { displayName: "RetroMaker" },
            faceCount: 3400,
            animationCount: 0,
            viewerUrl: "https://sketchfab.com/3d-models/arcade-sa9999",
          });
        }
        if (path === "/v3/models/ncsa99") {
          return Response.json({
            name: "NonCommercial Prop",
            license: {
              slug: "by-nc-sa",
              label: "CC Attribution-NonCommercial-ShareAlike",
            },
            user: { displayName: "OtherMaker" },
            faceCount: 1000,
            animationCount: 0,
            viewerUrl: "https://sketchfab.com/3d-models/ncsa99",
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const env = {
        SKETCHFAB_API_TOKEN: "test-token",
        SKETCHFAB_API_BASE: `http://127.0.0.1:${server.port}/v3`,
      };

      const text = await runCliAsync(["info", "sketchfab:sa9999"], env);
      expect(text.exitCode, text.stderr).toBe(0);
      expect(text.stdout).toContain(
        "next: bun run real-asset get sketchfab:sa9999 --allow-share-alike",
      );
      expect(text.stdout).toContain("shareAlike: true");
      expect(text.stdout).toMatch(/--allow-share-alike.*Fab/i);

      const jsonRes = await runCliAsync(["info", "sketchfab:sa9999", "--json"], env);
      expect(jsonRes.exitCode, jsonRes.stderr).toBe(0);
      const data = JSON.parse(jsonRes.stdout);
      expect(data).toMatchObject({
        id: "sketchfab:sa9999",
        allowed: true,
        shareAlike: true,
      });
      expect(data.note).toMatch(/--allow-share-alike.*Fab/i);

      const disallowed = await runCliAsync(["info", "sketchfab:ncsa99"], env);
      expect(disallowed.exitCode, disallowed.stderr).toBe(0);
      expect(disallowed.stdout).not.toContain("next:");
      expect(disallowed.stdout).not.toContain("--allow-share-alike");
    } finally {
      server.stop(true);
    }
  });

  test("shelf appends --allow-share-alike in column 1 only for CC BY-SA Sketchfab entries", async () => {
    const { ext } = setupSketchfabShelf();
    const res = await runCliAsync(["shelf", "lamp"], {
      MC_VAULT_EXTERNAL: ext,
      REAL_ASSET_MEANING: "off",
    });
    expect(res.exitCode, res.stderr).toBe(0);
    const lines = res.stdout.split(/\r?\n/);
    const saLine = lines.find((l) => l.includes("Vintage Lamp"));
    const byLine = lines.find((l) => l.includes("Plain Lamp"));
    expect(saLine?.split(" | ")[0]).toBe("sketchfab:sa0001 --allow-share-alike");
    expect(byLine?.split(" | ")[0]).toBe("sketchfab:by0001");
  });
});
