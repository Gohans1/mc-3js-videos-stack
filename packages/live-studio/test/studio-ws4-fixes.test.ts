import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { releaseSceneDraw } from "../app/picture/release-scene";
import { createApi } from "../src/api.mjs";
import { scanCliContext } from "../src/cli-runner.ts";
import { killProcessTreeAsync, matchBunScriptCmdline } from "../src/kill-process.mjs";
import { createLiteApi } from "../src/lite-api.mjs";
import { buildLitePage, computeLiteSignature, LITE_BUILD_LOCK_OPTS } from "../src/lite-page.mjs";
import { isLiteProcessCmdline } from "../src/lite.mjs";
import { isStudioProcessCmdline } from "../src/live.mjs";
import { applyChange, noteState } from "../src/note-state.mjs";
import { pruneStaleStudioPageDirs } from "../src/page.mjs";
import { parsePosixListeners, parseWindowsListeners, resolveStudioWorktree } from "../src/ports.mjs";
import { withFileLock } from "../src/safe-fs.mjs";
import { studioPort } from "../src/tell.mjs";

const STUDIO = resolve(import.meta.dir, "..");
const NOTE_BIN = join(STUDIO, "note.mjs");
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeFilmFixture = (prefix: string) => {
  const dir = makeTempDir(prefix);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  mkdirSync(join(dir, "notes"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ws4-test-film" }));
  return dir;
};

describe("WS-4 FIX-10 & FIX-47 server hygiene", () => {
  test("lite-api streams >4MB full-file downloads via ephemeral slices without locking renders/draft.mp4 and returns 202 when preview is pending", async () => {
    const dir = makeFilmFixture("ws4-lite-stream-");
    const target = join(dir, "renders/draft.mp4");
    const size = 5 * 1024 * 1024;
    const payload = Buffer.alloc(size, 0x41);
    writeFileSync(target, payload);

    const api = createLiteApi({
      projectDir: dir,
      page: { dir, html: () => null, error: () => null },
    });
    const catalog = await (await api.request("/api/compare-videos")).json();
    const item = catalog.videos[0];
    const pendingRes = await api.request(
      `/api/compare-videos/file?path=${item.path}&v=${item.size}-${item.mtimeMs}&preview=2`,
    );
    expect(pendingRes.status).toBe(202);
    expect((await pendingRes.json()).pending).toBe(true);

    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => api.fetch(req) });
    try {
      const res = await fetch(`${server.url}api/compare-videos/file?path=renders/draft.mp4&download=1`);
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const first = await reader.read();
      expect(first.done).toBe(false);
      await reader.cancel();

      const replacement = join(dir, "renders/draft.new.mp4");
      writeFileSync(replacement, Buffer.from("mix-replaced"));
      renameSync(replacement, target);
      expect(readFileSync(target, "utf8")).toBe("mix-replaced");
    } finally {
      server.stop(true);
    }
  });

  test("api.mjs boot injection preserves $& $' $` $$ patterns without corruption", async () => {
    const dir = makeFilmFixture("ws4-api-dollar-");
    const api = createApi(
      {
        PROJECT: dir,
        RENDERS: join(dir, "renders"),
        PUBLIC: join(dir, "assets/public"),
        NAME: "cost $& $' $` $$",
        ratio: () => "16:9",
      },
      {
        page: {
          dir,
          html: () => '<!doctype html><head><script type="module" src="/_studio/a.js"></script></head>',
          error: () => null,
        },
        events: new Set(),
        send: () => {},
      },
    );
    const html = await (await api.request("/")).text();
    const match = /window\.__STUDIO_BOOT=(\{[\s\S]*?\});\(\(\)=>/.exec(html);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!).film.name).toBe("cost $& $' $` $$");
  });

  test("pruneStaleStudioPageDirs removes aged studio-page-* dirs and keeps fresh ones", () => {
    const fakeStudio = makeTempDir("ws4-prune-");
    const oldDir = join(fakeStudio, ".studio/studio-page-old");
    const freshDir = join(fakeStudio, ".studio/studio-page-fresh");
    mkdirSync(oldDir, { recursive: true });
    mkdirSync(freshDir, { recursive: true });
    const oldTime = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(oldDir, oldTime, oldTime);

    expect(pruneStaleStudioPageDirs(fakeStudio, 60 * 60 * 1000)).toBe(1);
    expect(existsSync(oldDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);
  });

  test("scanCliContext derives workspace packages dynamically from repoRoot", async () => {
    const fakeRepo = makeTempDir("ws4-repo-");
    mkdirSync(join(fakeRepo, "films"), { recursive: true });
    mkdirSync(join(fakeRepo, "packages/alpha-pkg"), { recursive: true });
    mkdirSync(join(fakeRepo, "packages/camera-lab"), { recursive: true });
    mkdirSync(join(fakeRepo, "packages/not-a-pkg"), { recursive: true });
    writeFileSync(join(fakeRepo, "package.json"), JSON.stringify({ scripts: { "new-film": "x" } }));
    writeFileSync(join(fakeRepo, "packages/alpha-pkg/package.json"), "{}");
    writeFileSync(join(fakeRepo, "packages/camera-lab/package.json"), "{}");

    const ctx = await scanCliContext(null, { repoRoot: fakeRepo });
    expect(ctx.choices.packages).toEqual(["packages/alpha-pkg", "packages/camera-lab"]);
  });

  test("lite-page buildLitePage passes timeoutMs (not waitMs) to withFileLock and waits cleanly on lock contention", async () => {
    expect(LITE_BUILD_LOCK_OPTS).toEqual({ timeoutMs: 60_000 });
    expect("waitMs" in LITE_BUILD_LOCK_OPTS).toBe(false);

    const rootDir = makeTempDir("ws4-lite-root-");
    const outDir = join(makeTempDir("ws4-lite-out-"), "dist");
    writeFileSync(join(rootDir, "index.html"), "<!doctype html><title>lite</title>");
    const sig = computeLiteSignature({ studioDir: STUDIO, root: rootDir });

    let onAcquired!: () => void;
    let releaseLock!: () => void;
    const acquired = new Promise<void>((r) => {
      onAcquired = r;
    });
    const held = new Promise<void>((r) => {
      releaseLock = r;
    });
    const lockHolder = withFileLock(`${outDir}.lock`, async () => {
      onAcquired();
      await held;
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "index.html"), "<html>cached-under-lock</html>");
      writeFileSync(join(outDir, ".build-sig.json"), JSON.stringify({ sig }));
    });
    await acquired;
    const builtPromise = buildLitePage({ studioDir: STUDIO, root: rootDir, outDir });
    releaseLock();
    const [built] = await Promise.all([builtPromise, lockHolder]);
    expect(built.cached).toBe(true);
    expect(built.html()).toBe("<html>cached-under-lock</html>");
  });
});

describe("WS-4 FIX-46 process matching & ports", () => {
  test("matchBunScriptCmdline allows bun flags before script and preserves strict script/flag checks", () => {
    expect(isLiteProcessCmdline("bun --smol --cwd=/tmp packages/live-studio/src/lite.mjs 5330", 5330)).toBe(true);
    expect(isLiteProcessCmdline(["bun", "--hot", "run", "src/lite.mjs", "5330", "--lan"], 5330)).toBe(true);
    expect(isStudioProcessCmdline("bun --cwd /tmp packages/live-studio/src/live.mjs 4321", 4321)).toBe(true);
    expect(matchBunScriptCmdline("bun --smol src/lite.mjs 5330 --detach", "lite.mjs", { expectedPort: 5330 })).toBe(false);
    expect(matchBunScriptCmdline("node src/lite.mjs 5330", "lite.mjs", { expectedPort: 5330 })).toBe(false);
  });

  test("ports.mjs tracks lite.mjs listeners and resolves worktrees via studio-lite.json", () => {
    const winRaw = JSON.stringify({
      conns: [{ LocalPort: 5325, OwningProcess: 9001 }],
      procs: [{ ProcessId: 9001, CommandLine: "bun node_modules/live-studio/src/lite.mjs 5325" }],
    });
    expect(parseWindowsListeners(winRaw)).toEqual([
      { pid: 9001, port: 5325, cmdline: "bun node_modules/live-studio/src/lite.mjs 5325" },
    ]);
    expect(
      parsePosixListeners(
        "p9001\nn127.0.0.1:5325",
        "9001 bun node_modules/live-studio/src/lite.mjs 5325",
        "lsof",
      ),
    ).toEqual([{ pid: 9001, port: 5325, cmdline: "bun node_modules/live-studio/src/lite.mjs 5325" }]);

    const attr = resolveStudioWorktree({
      port: 5325,
      cmdline: "",
      filmJson: { name: "demo-film" },
      worktrees: [{ path: "C:/repo", name: "repo", branch: "master", isMain: true }],
      platform: "win32",
      readdir: (p) => (p === "C:/repo/films" ? ["demo-film"] : null),
      readText: (p) => {
        if (p === "C:/repo/films/demo-film/package.json") return JSON.stringify({ name: "demo-film" });
        if (p === "C:/repo/films/demo-film/renders/live/studio-lite.json") {
          return JSON.stringify({ port: 5325 });
        }
        return null;
      },
    });
    expect(attr.matchConfidence).toBe("inferred");
    expect(attr.project).toBe("C:/repo/films/demo-film");
  });

  test("killProcessTreeAsync invokes fallbackKill and resolves cleanly on nonexistent pid", async () => {
    let fallbackCalled = false;
    await killProcessTreeAsync(99999999, () => {
      fallbackCalled = true;
    }, { timeoutMs: 2000 });
    expect(fallbackCalled).toBe(true);
  });
});

describe("WS-4 FIX-48 notes CLI, state machine & tell", () => {
  test("note list/ls delegates to notes.mjs, multi-ID done never swallows IDs, and edit/--amend updates check state", () => {
    const dir = makeFilmFixture("ws4-note-cli-");
    const claimedAt = new Date().toISOString();
    writeFileSync(
      join(dir, "notes/notes.jsonl"),
      [
        { id: "n1", t: 1, time: "0:01.000", shot: 0, text: "first", at: "2026-11-01", state: "fixing", claimedAt },
        { id: "n2", t: 2, time: "0:02.000", shot: 0, text: "second", at: "2026-11-02", state: "fixing", claimedAt },
        { id: "n3", t: 3, time: "0:03.000", shot: 0, text: "still open", at: "2026-11-03", state: "open" },
      ]
        .map((n) => JSON.stringify(n))
        .join("\n") + "\n",
    );

    const listed = spawnSync(process.execPath, [NOTE_BIN, "list", "--json"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(listed.status, listed.stderr).toBe(0);
    expect(JSON.parse(listed.stdout).total).toBe(3);

    const multi = spawnSync(
      process.execPath,
      [NOTE_BIN, "done", "1", "2", "--rating", "8", "--no-after", "Audio tweak", "Fixed both"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(multi.status, multi.stderr).toBe(0);
    expect(multi.stderr).toContain("1 open note remaining");

    const afterMulti = readFileSync(join(dir, "notes/notes.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(afterMulti[0].state).toBe("check");
    expect(afterMulti[1].state).toBe("check");
    expect(afterMulti[0].fixes[0].what).toBe("Fixed both");
    expect(afterMulti[1].fixes[0].what).toBe("Fixed both");
    const origWork = afterMulti[0].fixes[0].work;

    const amended = spawnSync(
      process.execPath,
      [NOTE_BIN, "edit", "1", "--rating", "9", "Clarified fix"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(amended.status, amended.stderr).toBe(0);
    const afterAmend = readFileSync(join(dir, "notes/notes.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const [before, latest] = afterAmend[0].fixes;
    expect([before.what, before.rating, before.work]).toEqual(["Fixed both", 8, undefined]);
    expect([latest.what, latest.rating, latest.work]).toEqual(["Clarified fix", 9, origWork]);
    expect(latest.noAfterReason).toBe("Audio tweak");
  });

  test("STEPS.done blocks duplicate unrated entries in check state while studioPort checks studio-lite.json and PID/project", () => {
    const n: Record<string, unknown> = { id: "a", text: "check guard" };
    expect(applyChange(n, { claim: true }, "2026-11-01T00:00:00.000Z").ok).toBe(true);
    expect(applyChange(n, { fix: { rating: 8, what: "fixed" } }, "2026-11-01T00:01:00.000Z").ok).toBe(true);
    expect(noteState(n)).toBe("check");
    const dup = applyChange(n, { done: true }, "2026-11-01T00:02:00.000Z");
    expect(dup.ok).toBe(false);
    expect((n.fixes as unknown[]).length).toBe(1);

    const dir = makeFilmFixture("ws4-tell-");
    writeFileSync(
      join(dir, "renders/live/studio-lite.json"),
      JSON.stringify({ port: 5432, pid: process.pid, project: dir }),
    );
    expect(studioPort(dir)).toBe(5432);

    writeFileSync(
      join(dir, "renders/live/studio.json"),
      JSON.stringify({ port: 4444, pid: process.pid, project: join(dir, "other") }),
    );
    expect(studioPort(dir)).toBe(5432);
  });
});

describe("WS-4 FIX-49 scene resource disposal", () => {
  test("releaseSceneDraw disposes geometries, materials, textures, environment, shadow maps, and renderLists", () => {
    const disposed: string[] = [];
    const tex = { isTexture: true, dispose: () => disposed.push("tex") };
    const env = { isTexture: true, dispose: () => disposed.push("env") };
    const geo = { dispose: () => disposed.push("geo") };
    const mat = { map: tex, dispose: () => disposed.push("mat") };
    const shadowDepth = { dispose: () => disposed.push("shadowDepth") };
    const shadowMap = { depthTexture: shadowDepth, dispose: () => disposed.push("shadowMap") };
    const scene = {
      environment: env,
      background: null,
      traverse(cb: (o: unknown) => void) {
        cb({ geometry: geo, material: mat });
        cb({ shadow: { map: shadowMap } });
      },
    };
    const fakeDraw = Object.assign(() => {}, {
      tools: {
        scene,
        renderer: {
          renderLists: { dispose: () => disposed.push("renderLists") },
          dispose: () => disposed.push("renderer"),
          forceContextLoss: () => disposed.push("contextLoss"),
        },
      },
    });
    releaseSceneDraw(fakeDraw as unknown as Parameters<typeof releaseSceneDraw>[0]);
    expect(disposed).toEqual(
      expect.arrayContaining([
        "geo",
        "mat",
        "tex",
        "env",
        "shadowDepth",
        "shadowMap",
        "renderLists",
        "renderer",
        "contextLoss",
      ]),
    );
  });
});
