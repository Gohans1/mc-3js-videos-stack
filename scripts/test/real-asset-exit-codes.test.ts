import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validatePackManifest } from "../real-asset/pack.ts";
import { UsageError } from "../real-asset/usage-error.ts";

const CLI = join(import.meta.dir, "../real-asset.ts");
const CLIP = "c9c68c4c-b96c-11e4-a802-0aaa78deedf9";
const root = mkdtempSync(join(tmpdir(), "ra-exit-"));
const film = join(root, "film");
const clips = join(root, "vault", "motion", "mixamo");
const plain = join(root, "plain");
let server: ReturnType<typeof Bun.serve>;

const put = (path: string, text: string) => {
  writeFileSync(join(root, path), text);
  return join(root, path);
};

beforeAll(() => {
  mkdirSync(join(film, "src"), { recursive: true });
  put("film/src/scene.ts", "");
  expect(spawnSync("git", ["init", "-q", film], { timeout: 10_000 }).status).toBe(0);
  mkdirSync(clips, { recursive: true });
  put("vault/motion/mixamo/Walk_c9c68c4c.fbx", "clip");
  put(
    "vault/motion/mixamo/SOURCES.json",
    JSON.stringify({ "Walk_c9c68c4c.fbx": { id: CLIP, title: "Walk", inplace: false } }),
  );
  mkdirSync(join(plain, "src"), { recursive: true });
  put("plain/src/scene.ts", "");
  mkdirSync(join(plain, "assets/public/motion/mixamo"), { recursive: true });
  put("plain/assets/public/motion/mixamo/Walk_c9c68c4c.fbx", "placed by hand");
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    websocket: {
      message(socket, raw) {
        const { id, params } = JSON.parse(String(raw));
        const loaded = String(params?.expression).includes("readyState");
        socket.send(
          JSON.stringify({ id, result: { result: { value: loaded || { login: true } } } }),
        );
      },
    },
    fetch: (req, self) => {
      const path = new URL(req.url).pathname;
      if (path === "/json/version") return Response.json({});
      if (path === "/json/new")
        return Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${self.port}/tab` });
      if (path === "/tab" && self.upgrade(req, { data: null })) return;
      const answer = {
        "/models/bysa": { name: "Cabinet", license: { slug: "by-sa", label: "CC BY-SA" } },
        "/models/noglb": { name: "Chair", license: { slug: "cc0", label: "CC0" } },
        "/models/noglb/download": { usdz: {} },
      }[path];
      return answer ? Response.json(answer) : new Response("not found", { status: 404 });
    },
  });
});

afterAll(() => {
  server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

async function run(args: string[], env: Record<string, string> = {}) {
  const fake = `http://127.0.0.1:${server.port}`;
  const child = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: root,
    env: {
      ...process.env,
      MC_VAULT_ROOT: join(root, "vault"),
      MC_VAULT_EXTERNAL: join(root, "external"),
      POLYHAVEN_API_BASE: fake,
      SKETCHFAB_API_BASE: fake,
      SKETCHFAB_API_TOKEN: "test-token",
      REAL_BROWSER_PORT: String(server.port),
      REAL_BROWSER_CHROME: join(root, "no-chrome"),
      REAL_BROWSER_PROFILE: join(root, "profile"),
      ...env,
    },
    stdout: "ignore",
    stderr: "pipe",
    timeout: 30_000,
  });
  const stderr = await new Response(child.stderr).text();
  return { code: await child.exited, stderr };
}

describe("real-asset exits 2 for bad input and unmet preconditions", () => {
  test.each([
    ["a stock list that is not there", () => ["stock", join(root, "none.json")], "none.json"],
    ["a stock list that is not an array", () => ["stock", put("object.json", "{}")], "JSON array"],
    ["a stock list that is not JSON", () => ["stock", put("broken.json", "{")], "broken.json"],
    ["a pack export from no film", () => ["pack", "export", "x", "--from", "nowhere"], "nowhere"],
    ["an unknown pack", () => ["pack", "install", "no-such-pack", "--film", film], "no-such-pack"],
    ["an unknown Poly Haven id", () => ["info", "polyhaven:no_such_id"], "no_such_id"],
    ["an unknown Sketchfab id", () => ["info", "sketchfab:nosuchuid"], "nosuchuid"],
    ["a ShareAlike model not allowed", () => ["get", "sketchfab:bysa", "--film", film], "BY-SA"],
    ["a film that would commit the clip", () => ["get", `mixamo:${CLIP}`, "--film", film], "git"],
    ["a stock list that is a folder", () => ["stock", clips], "is a folder"],
    ["a model with no GLB", () => ["get", "sketchfab:noglb", "--film", film], "no GLB"],
    ["a hand-placed file in the way", () => ["get", `mixamo:${CLIP}`, "--film", plain], "--as"],
    [
      "a pack export from a film without its files",
      () => ["pack", "export", "mangrove-trees", "--from", plain],
      "missing required local asset",
    ],
    [
      "a pack install before its export",
      () => ["pack", "install", "mangrove-trees", "--film", plain],
      "pack export",
    ],
    ["a stock list holding null", () => ["stock", put("null.json", "[null]")], "JSON array"],
    [
      "no Mixamo sign-in",
      () => ["get", "mixamo:00000000-0000-4000-8000-000000000001", "--film", plain],
      "not logged into mixamo.com",
    ],
  ])("%s", async (_, args, says) => {
    const res = await run(args());
    expect(res.stderr).toContain(says);
    expect(res.code).toBe(2);
  }, 40_000);

  test("a pack manifest with a restricted local item", () => {
    const manifest = { name: "p", local: [{ relPath: "models/unlicensed.glb" }] };
    expect(() => validatePackManifest(manifest, "p")).toThrow(UsageError);
  });

  test("a vault folder that cannot be made", async () => {
    const list = put("list.json", JSON.stringify([{ id: "polyhaven:crate" }]));
    const res = await run(["stock", list], { MC_VAULT_EXTERNAL: join(put("a-file", ""), "vault") });
    expect(res.stderr).toContain("MC_VAULT_EXTERNAL");
    expect(res.code).toBe(2);
  }, 40_000);
});
