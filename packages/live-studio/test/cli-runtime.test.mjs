import { afterEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApi } from "../src/api.mjs";
import {
  createCliRunner,
  readEnvStatus,
  scanCliContext,
  sliceUtf8ToByteLimit,
} from "../src/cli-runner.ts";
import { openCliTemplates } from "../src/cli-templates.ts";
import { openFavorites } from "../src/favorites.mjs";

const dirs = [];
const cleanups = [];

const tempDir = (prefix = "cli-runtime-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (cleanups.length) {
    try {
      cleanups.pop()();
    } catch {}
  }
  while (dirs.length) {
    rmSync(dirs.pop(), { recursive: true, force: true });
  }
});

function makeApiHarness(filmDir, { repoRoot, probeStudioPort, templatesFile, bashBin } = {}) {
  const events = new Set();
  const send = () => {};
  const noop = () => {};
  const film = {
    PROJECT: filmDir,
    PUBLIC: join(filmDir, "public"),
    ASSETS: join(filmDir, "assets"),
    LITE: join(filmDir, "lite"),
    WORK: join(filmDir, "renders/live"),
    RENDERS: join(filmDir, "renders"),
    EDIT: join(filmDir, "src/edit.json"),
    VOICE_MAP: join(filmDir, "src/voice_map.json"),
    favoritesDir: join(filmDir, "favorites"),
    sound: null,
    voice: null,
    lessonFiles: null,
    grades: null,
    readChoices: () => ({}),
    choose: noop,
    shotComments: () => [],
    trials: () => null,
    notes: {
      list: () => [],
      read: () => [],
      add: () => ({}),
      edit: () => ({}),
      remove: () => ({}),
      restore: () => ({}),
      flush: noop,
    },
    readEdit: () => ({}),
    timeline: () => ({}),
    openRead: () => {
      throw new Error("unused");
    },
  };
  const page = { dir: filmDir, html: () => "<html></html>", error: () => null };
  const lessons = {
    list: () => [],
    read: () => ({ error: "none" }),
    write: () => ({ error: "none" }),
    create: () => ({ error: "none" }),
  };
  const favorites = openFavorites(join(filmDir, "favorites", "default.json"));
  const cliContextOpts = {
    ...(repoRoot ? { repoRoot } : {}),
    ...(probeStudioPort ? { probeStudioPort } : {}),
    ...(bashBin ? { bashBin } : {}),
  };
  const cliRunner = createCliRunner(film, cliContextOpts);
  cleanups.push(() => cliRunner.stopActive());
  const cliTemplates = openCliTemplates(templatesFile ?? join(filmDir, "cli-templates.json"));
  const api = createApi(film, {
    page,
    events,
    send,
    lessons,
    favorites,
    cliRunner,
    cliTemplates,
    cliContextOpts,
  });
  return { api, cliRunner, cliTemplates };
}

function makeFixtureRepo() {
  const root = tempDir("cli-repo-");
  const filmDir = join(root, "films", "test-film");
  const wf = (p, body) => {
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
  };
  for (const d of ["renders/live", "src"]) mkdirSync(join(filmDir, d), { recursive: true });
  for (const d of ["skills", "favorites"]) mkdirSync(join(root, d), { recursive: true });
  const ansiStub = `bun ${JSON.stringify(join(root, "emit_ansi.mjs"))}`;
  const wr = (rel, body) => wf(join(root, rel), body);
  wr(
    "packages/live-studio/init.mjs",
    'console.log("stub-init " + JSON.stringify(process.argv.slice(2)));\n',
  );
  // Bun under the name of mc: `mc.exe timeline:fmt` runs the film's script of that name.
  mkdirSync(join(root, "dist/bin"), { recursive: true });
  copyFileSync(process.execPath, join(root, "dist/bin/mc.exe"));
  wr("cwd.ts", 'console.log("timeline-cwd=" + process.cwd());\n');
  wr(
    "emit_render.mjs",
    'const a = process.argv.slice(2), f = (n) => (a.indexOf(n) < 0 ? "" : a[a.indexOf(n) + 1]);\nif (f("--lab") === "view=mb-overflow") process.stdout.write("a" + "😀".repeat(600000)); else { console.log("render-entry=" + f("--entry")); console.log("render-views=" + f("--views")); }\n',
  );
  wf(join(filmDir, "renders/draft_video.mp4"), "stub");
  wf(join(filmDir, "src/edit.json"), { scenes: [] });
  wr(
    "emit_ansi.mjs",
    'process.stdout.write("\\x1b[31mANSI-OUT\\x1b[0m " + JSON.stringify(process.argv.slice(2)) + "\\n");\nprocess.stderr.write("STDERR-LINE\\n");\nprocess.exit(2);\n',
  );
  wr(
    "long_tree.mjs",
    'import { spawn } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nconst gc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });\nwriteFileSync(process.argv[2], String(gc.pid), "utf8");\nprocess.stdout.write("READY\\n");\nsetInterval(() => {}, 1000);\n',
  );
  wr("package.json", {
    name: "fixture-repo",
    scripts: {
      "new-film": 'bun -e "process.exit(0)"',
      find: ansiStub,
      test: `bun ${JSON.stringify(join(root, "long_tree.mjs"))}`,
      help: "bun -e \"console.log('fixture-help')\"",
    },
  });
  wf(join(filmDir, "package.json"), {
    name: "test-film",
    scripts: {
      at: ansiStub,
      render: `bun ${JSON.stringify(join(root, "emit_render.mjs"))}`,
      "timeline:fmt": `bun ${JSON.stringify(join(root, "cwd.ts"))}`,
    },
  });
  return { root, filmDir };
}

test("Studio isolates active project and rejects other films or hidden spending flags", async () => {
  const { root, filmDir } = makeFixtureRepo();
  const { api, cliRunner } = makeApiHarness(filmDir, {
    repoRoot: root,
    probeStudioPort: async () => false,
  });
  const badFlag = await api.fetch(
    new Request("http://localhost/api/cli/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commandId: "voice:gen",
        targetFilm: "test-film",
        args: { ids: ["--yes"] },
      }),
    }),
  );
  expect([badFlag.status, (await badFlag.json()).code, cliRunner.getRuns().active]).toEqual([
    400,
    "INVALID_ARGS",
    null,
  ]);

  const project = tempDir("current-demo-");
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({ name: "current-demo", scripts: { help: "bun echo.mjs" } }),
  );
  writeFileSync(join(project, "echo.mjs"), 'console.log("CURRENT_PROJECT=" + process.cwd())');
  const context = await scanCliContext({ PROJECT: project }, { repoRoot: root });
  expect(context.films).toEqual([context.activeFilm]);

  const runner = createCliRunner({ PROJECT: project }, { repoRoot: root });
  cleanups.push(() => runner.stopActive());
  const started = await runner.start({ commandId: "help", targetFilm: "active" });
  await new Promise((resolve) => {
    cleanups.push(
      runner.subscribe(started.run.runId, -1, (ev) => ev.event === "done" && resolve()),
    );
  });
  const output = runner
    .getRuns()
    .last.output.map((c) => c.chunk)
    .join("");
  expect(output).toContain(`CURRENT_PROJECT=${project}`);
  expect(output).not.toContain(filmDir);

  const other = join(root, "films", "other-film");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "package.json"), JSON.stringify({ scripts: { help: "echo wrong" } }));
  const scoped = createCliRunner({ PROJECT: filmDir }, { repoRoot: root });
  cleanups.push(() => scoped.stopActive());
  await expect(scoped.start({ commandId: "help", targetFilm: "other-film" })).rejects.toThrow(
    "current Studio",
  );
});

function parseSseText(raw) {
  const events = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    if (!block.trim() || block.trim().startsWith(":")) continue;
    let event = "message";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) events.push({ event, data: JSON.parse(dataLines.join("\n")) });
  }
  return events;
}

describe("cli-templates atomic persistence & integrity", () => {
  test("creates, updates, enforces limits, and refuses to overwrite corrupt files", () => {
    const file = join(tempDir(), "cli-templates.json");
    const store = openCliTemplates(file);
    expect(store.list()).toEqual([]);

    const base = { commandId: "render", args: { target: "stills" }, targetFilm: "active" };
    const created = store.upsert({
      ...base,
      name: "Quick Stills",
      flags: { "--at": "12,24" },
      pinned: true,
    });
    expect(created.templates).toHaveLength(1);
    const updated = store.upsert({
      ...base,
      id: created.template.id,
      name: "Quick Stills v2",
      flags: { "--at": "12,24,36" },
    });
    expect(updated.template.pinned).toBe(true);
    expect(() => store.upsert({ name: "Bad", commandId: "not-a-cmd" })).toThrow(
      "Unknown CLI command",
    );
    expect([store.remove("missing-id").removed, store.remove(created.template.id).removed]).toEqual(
      [false, true],
    );

    for (let i = 0; i < 100; i++) store.upsert({ name: `Tpl ${i}`, commandId: "help" });
    expect(() => store.upsert({ name: "Overflow", commandId: "help" })).toThrow(
      "Template limit reached",
    );

    writeFileSync(file, "{not json!!!", "utf8");
    expect(store.list()).toEqual([]);
    expect(() => store.upsert({ name: "X", commandId: "help" })).toThrow("refusing to overwrite");
    expect(() => store.remove("anything")).toThrow("refusing to overwrite");
    expect(readFileSync(file, "utf8")).toBe("{not json!!!");
  });
});

describe("/api/cli routes, security & process runtime", () => {
  const req = (api, path, init) => api.fetch(new Request(`http://localhost${path}`, init));

  test("GET /api/cli/catalog exposes context, booleans-only envStatus, and never leaks secrets", async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "TOP_SECRET_VALUE_MUST_NOT_LEAK";
    cleanups.push(() => {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    });
    const { root, filmDir } = makeFixtureRepo();
    const { api } = makeApiHarness(filmDir, { repoRoot: root, probeStudioPort: async () => false });
    const text = await (await req(api, "/api/cli/catalog")).text();
    expect(text).not.toContain("TOP_SECRET_VALUE_MUST_NOT_LEAK");
    const data = JSON.parse(text);
    expect([data.context.activeFilm, data.context.envStatus.GEMINI_API_KEY]).toEqual([
      "test-film",
      true,
    ]);
    expect(Object.values(data.context.envStatus).every((v) => typeof v === "boolean")).toBe(true);
    expect(data.context.choices.renders).toContain("renders/draft_video.mp4");
    const demoDir = tempDir("demo-outside-");
    expect(
      (
        await scanCliContext(
          { PROJECT: demoDir },
          { repoRoot: root, probeStudioPort: async () => false },
        )
      ).isDemo,
    ).toBe(true);
  });

  test("rejects unknown commands, traversal paths, disallowed env, null bytes, guards, confirms & bad JSON", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const { api } = makeApiHarness(filmDir, { repoRoot: root, probeStudioPort: async () => false });
    const postRun = (body) =>
      req(api, "/api/cli/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });

    expect((await postRun("{bad")).status).toBe(400);
    for (const [body, status, code] of [
      [{ commandId: "does-not-exist" }, 404, "UNKNOWN_COMMAND"],
      [{ commandId: "at", targetFilm: "../escape" }, 400, "INVALID_ARGS"],
      [
        {
          commandId: "render",
          args: { target: "stills" },
          flags: { "--entry": "../../etc/passwd" },
        },
        400,
        "INVALID_ARGS",
      ],
      [{ commandId: "find", env: { NODE_OPTIONS: "--require=/tmp/evil.js" } }, 400, "INVALID_ARGS"],
      [{ commandId: "find", args: { words: "a\0b" } }, 400, "INVALID_ARGS"],
      [{ commandId: "studio" }, 400, "GUARDED"],
      [
        { commandId: "earshot", subcommandPath: ["mcp"], flags: { "--tools": "false" } },
        400,
        "GUARDED",
      ],
      [
        { commandId: "earshot", subcommandPath: ["mcp"], flags: { "--tools": "0" } },
        400,
        "GUARDED",
      ],
      [
        { commandId: "render", args: { target: "final" }, confirmed: false },
        400,
        "CONFIRM_REQUIRED",
      ],
      [{ commandId: "voice:genvoice", mode: "help" }, 400, "NO_HELP"],
    ]) {
      const res = await postRun(body);
      expect([res.status, (await res.json()).code]).toEqual([status, code]);
    }
    expect((await req(api, "/api/cli/runs/missing/stream")).status).toBe(404);
    expect((await req(api, "/api/cli/runs/missing/stop", { method: "POST" })).status).toBe(404);
  });

  async function runSse(api, body) {
    const startRes = await req(api, "/api/cli/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (startRes.status !== 202) return { status: startRes.status, body: await startRes.json() };
    const run = await startRes.json();
    const streamRes = await api.fetch(
      new Request(`http://localhost/api/cli/runs/${run.runId}/stream`),
    );
    const events = parseSseText(await streamRes.text());
    const chunks = events.filter((e) => e.event === "chunk").map((e) => e.data);
    return {
      status: 202,
      run,
      streamRes,
      events,
      chunks,
      done: events.find((e) => e.event === "done")?.data,
      text: chunks.map((c) => c.chunk).join(""),
    };
  }

  test("streams ANSI-stripped stdout/stderr, preserves exit code 2, and replays SSE by afterSeq", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const { api } = makeApiHarness(filmDir, { repoRoot: root, probeStudioPort: async () => false });

    const r = await runSse(api, {
      commandId: "find",
      targetFilm: "root",
      args: { words: "door creak" },
    });
    const byStream = (s) =>
      r.chunks
        .filter((c) => c.stream === s)
        .map((c) => c.chunk)
        .join("");
    expect(r.status).toBe(202);
    expect(r.streamRes.headers.get("cache-control")).toBe("no-store");
    expect([r.done?.status, r.done?.exitCode]).toEqual(["done", 2]);
    expect(byStream("stdout")).toContain('ANSI-OUT ["door","creak"]');
    expect(byStream("stderr")).toContain("STDERR-LINE");
    expect(r.text).not.toContain("\u001b[");

    const firstSeq = r.chunks[0].seq;
    const replayRes = await api.fetch(
      new Request(`http://localhost/api/cli/runs/${r.run.runId}/stream?afterSeq=${firstSeq}`),
    );
    const replayEvents = parseSseText(await replayRes.text());
    expect(
      replayEvents.filter((e) => e.event === "chunk").every((e) => e.data.seq > firstSeq),
    ).toBe(true);
    expect(replayEvents.some((e) => e.event === "done")).toBe(true);
  });

  test("enforces 409 BUSY while active and kills process tree on /stop", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const { api } = makeApiHarness(filmDir, { repoRoot: root, probeStudioPort: async () => false });
    const pidFile = join(root, "grandchild.pid");

    const startRes = await api.fetch(
      new Request("http://localhost/api/cli/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId: "test", args: { filter: pidFile } }),
      }),
    );
    expect(startRes.status).toBe(202);
    const { runId } = await startRes.json();

    const streamRes = await api.fetch(new Request(`http://localhost/api/cli/runs/${runId}/stream`));
    const reader = streamRes.body.getReader();
    const dec = new TextDecoder();
    let collected = "";
    while (!collected.includes("READY")) {
      const { value, done } = await reader.read();
      if (done) break;
      collected += dec.decode(value, { stream: true });
    }
    expect(collected).toContain("READY");

    const busyRes = await api.fetch(
      new Request("http://localhost/api/cli/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId: "find" }),
      }),
    );
    expect(busyRes.status).toBe(409);
    expect((await busyRes.json()).activeRunId).toBe(runId);
    expect(
      (await (await api.fetch(new Request("http://localhost/api/cli/runs"))).json()).active?.runId,
    ).toBe(runId);
    expect(
      (
        await api.fetch(
          new Request(`http://localhost/api/cli/runs/${runId}/stop`, { method: "POST" }),
        )
      ).status,
    ).toBe(200);

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      collected += dec.decode(value, { stream: true });
    }
    expect(parseSseText(collected).find((e) => e.event === "done")?.data?.status).toBe("stopped");

    const gcPid = Number(readFileSync(pidFile, "utf8").trim());
    expect(Number.isInteger(gcPid) && gcPid > 0).toBe(true);
    let alive = true;
    for (let i = 0; i < 40; i++) {
      try {
        process.kill(gcPid, 0);
      } catch {
        alive = false;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(alive).toBe(false);
  });

  test("enforces studio:init path containment (including symlinks) and eval:load --film validation", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const outsideDir = tempDir("cli-outside-");
    symlinkSync(outsideDir, join(root, "films", "escape-link"), "junction");
    const { api } = makeApiHarness(filmDir, { repoRoot: root });

    for (const badProject of [
      "../outside",
      "/tmp/evil",
      "C:\\tmp\\evil",
      ".",
      "films",
      "packages/live-studio",
      "films/escape-link",
      "films/escape-link/nested",
    ]) {
      const res = await runSse(api, {
        commandId: "studio:init",
        mode: "execute",
        args: { project: badProject },
        flags: { "--dry": true },
        confirmed: true,
      });
      expect([res.status, res.body.code]).toEqual([400, "INVALID_ARGS"]);
    }
    for (const goodProject of ["films/test-film", "films/brand-new"]) {
      const res = await runSse(api, {
        commandId: "studio:init",
        mode: "execute",
        args: { project: goodProject },
        flags: { "--dry": true },
        confirmed: true,
      });
      expect([res.status, res.done?.exitCode]).toEqual([202, 0]);
      expect(res.text).toContain(goodProject);
    }
    for (const badFilm of ["../evil", "missing-film", "escape-link"]) {
      const res = await runSse(api, {
        commandId: "eval:load",
        mode: "execute",
        flags: { "--film": badFilm },
      });
      expect([res.status, res.body.code]).toEqual([400, "INVALID_ARGS"]);
    }
  });

  test("readEnvStatus detects bare token keys and KEY=val while ignoring empty/comment/other keys", () => {
    const fakeHome = tempDir("cli-home-");
    const secretsDir = join(fakeHome, ".secrets");
    mkdirSync(secretsDir, { recursive: true });
    const prev = {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    };
    cleanups.push(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    delete process.env.OPENCODE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    writeFileSync(
      join(secretsDir, "opencode_zen.env"),
      "\n# sk-comment\nOPENCODE_API_KEY=\nOTHER_KEY=secret\n",
    );
    writeFileSync(join(secretsDir, "openrouter.env"), "# comment\nexport OPENROUTER_API_KEY=   \n");
    expect(readEnvStatus().OPENCODE_API_KEY).toBe(false);
    expect(readEnvStatus().OPENROUTER_API_KEY).toBe(false);

    writeFileSync(join(secretsDir, "opencode_zen.env"), "# comment\n\nsk-zen-bare-token-123\n");
    writeFileSync(join(secretsDir, "openrouter.env"), "export OPENROUTER_API_KEY=sk-or-export-1\n");
    expect(readEnvStatus().OPENCODE_API_KEY).toBe(true);
    expect(readEnvStatus().OPENROUTER_API_KEY).toBe(true);
  });

  test("enforces --entry symlink/drive/empty containment inside resolvedCwd and runs film-cwd bun-file from repoRoot", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const outsideDir = tempDir("cli-entry-outside-");
    symlinkSync(outsideDir, join(filmDir, "escape-link"), "junction");
    symlinkSync(join(outsideDir, "missing-dir"), join(filmDir, "broken-link"), "junction");
    const { api } = makeApiHarness(filmDir, { repoRoot: root });
    const runRender = (args, flags) => runSse(api, { commandId: "render", args, flags });

    for (const badEntry of [
      "",
      ".",
      "C:\\prop.ts",
      "/etc/passwd",
      "../other.ts",
      "escape-link/prop.ts",
      "broken-link/prop.ts",
    ]) {
      for (const flags of [{ "--entry": badEntry }, { "--views": `@${badEntry}` }]) {
        const res = await runRender({ target: "stills" }, flags);
        expect([res.status, res.body.code]).toEqual([400, "INVALID_ARGS"]);
      }
    }
    for (const [target, views] of [
      ["stills", "  @../other.ts"],
      ["stills", 123],
      ["clip", "@../other.ts"],
    ]) {
      const res = await runRender({ target }, { "--views": views });
      expect([res.status, res.body.code]).toEqual([400, "INVALID_ARGS"]);
    }
    for (const okViews of ["front:0,2,5,0,1,0,50", "@views.json"]) {
      const res = await runRender({ target: "stills" }, { "--views": okViews });
      expect(res.done?.exitCode).toBe(0);
      expect(res.text).toContain(`render-views=${okViews}`);
    }
    const okRender = await runRender({ target: "stills" }, { "--entry": "lab/custom.ts" });
    expect([okRender.done?.exitCode, okRender.text.includes("render-entry=lab/custom.ts")]).toEqual(
      [0, true],
    );

    const okFmt = await runSse(api, { commandId: "timeline:fmt" });
    expect(okFmt.run.displayCommand).toBe(
      join(root, "dist/bin/mc.exe").replaceAll("\\", "/") + " timeline:fmt",
    );
    expect([
      okFmt.done?.exitCode,
      okFmt.text.includes(`timeline-cwd=${realpathSync(filmDir)}`),
    ]).toEqual([0, true]);
  });

  test("truncates multibyte UTF-8 stdout strictly within 2 MB without splitting surrogate pairs", async () => {
    expect([0, 4, 5, 10].map((n) => sliceUtf8ToByteLimit("a😀b😀", n))).toEqual([
      "",
      "a",
      "a😀",
      "a😀b😀",
    ]);
    expect(sliceUtf8ToByteLimit("你好世界", 5)).toBe("你");

    const { root, filmDir } = makeFixtureRepo();
    const { api } = makeApiHarness(filmDir, { repoRoot: root });
    const r = await runSse(api, {
      commandId: "render",
      args: { target: "stills" },
      flags: { "--entry": "lab/custom.ts", "--lab": ["view=mb-overflow"] },
    });
    expect(r.done?.truncated).toBe(true);
    const contentText = r.chunks
      .filter((c) => !c.chunk.includes("[live-studio] Output truncated"))
      .map((c) => c.chunk)
      .join("");
    expect(Buffer.byteLength(contentText, "utf8")).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(contentText).not.toContain("\uFFFD");
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(contentText),
    ).toBe(false);
  });

  test("prevents TOCTOU concurrent run spawns during async scanCliContext and surfaces corrupt templates warning on GET", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const corruptFile = join(filmDir, "corrupt-templates.json");
    writeFileSync(corruptFile, "{broken json", "utf8");
    mkdirSync(join(root, "films/other-film/renders/live"), { recursive: true });
    writeFileSync(join(root, "films/other-film/package.json"), '{"name":"other-film"}');
    writeFileSync(join(root, "films/other-film/renders/live/studio.json"), '{"port":45123}');

    let signalProbing;
    const probing = new Promise((r) => {
      signalProbing = r;
    });
    let releaseProbe;
    const probeGate = new Promise((r) => {
      releaseProbe = r;
    });
    let calls = 0;

    const { api } = makeApiHarness(filmDir, {
      repoRoot: root,
      templatesFile: corruptFile,
      probeStudioPort: async () => {
        if (++calls === 1) {
          signalProbing();
          await probeGate;
        }
        return false;
      },
    });

    const tBody = await (await req(api, "/api/cli/templates")).json();
    expect([tBody.templates, readFileSync(corruptFile, "utf8")]).toEqual([[], "{broken json"]);
    expect(tBody.warning).toContain("Malformed cli-templates.json");

    const fireRun = () =>
      req(api, "/api/cli/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"commandId":"help"}',
      });

    const firstPromise = fireRun();
    await probing;
    const secondRes = await fireRun();
    releaseProbe();
    const firstRes = await firstPromise;

    expect([firstRes.status, secondRes.status].toSorted((a, b) => a - b)).toEqual([202, 409]);
    const [winnerRes, loserRes] =
      firstRes.status === 202 ? [firstRes, secondRes] : [secondRes, firstRes];
    expect((await loserRes.json()).code).toBe("BUSY");
    const winner = await winnerRes.json();
    await (await req(api, `/api/cli/runs/${winner.runId}/stream`)).text();
  });

  test("supports bash-file runner validation, forward-slash script args on win32, and bashBin execution", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const { api: missingApi } = makeApiHarness(filmDir, { repoRoot: root, bashBin: "python" });
    const missingRes = await runSse(missingApi, { commandId: "catalog:tag-sh" });
    expect([missingRes.status, missingRes.body.code]).toEqual([404, "UNKNOWN_COMMAND"]);

    const outsideDir = tempDir("cli-bash-outside-");
    writeFileSync(join(outsideDir, "catalog.sh"), 'print("escape")\n');
    symlinkSync(outsideDir, join(root, "packages", "clip-catalog"), "junction");
    expect((await runSse(missingApi, { commandId: "catalog:tag-sh" })).status).toBe(404);

    rmSync(join(root, "packages", "clip-catalog"), { recursive: true, force: true });
    mkdirSync(join(root, "packages", "clip-catalog"), { recursive: true });
    const bashRel = "packages/clip-catalog/catalog.sh";
    writeFileSync(
      join(root, bashRel),
      'import os, sys\nprint("MOCK-BASH-SCRIPT=" + sys.argv[0])\nprint("MOCK-BASH-ARGS=" + ",".join(sys.argv[1:]))\nprint("MOCK-BASH-CWD=" + os.getcwd())\n',
    );
    const { api } = makeApiHarness(filmDir, { repoRoot: root, bashBin: "python" });
    const r = await runSse(api, { commandId: "catalog:tag-sh", args: { libs: "mixamo ual1" } });
    expect(r.run.displayCommand).toBe(
      "bash " + join(root, bashRel).replaceAll("\\", "/") + " mixamo ual1",
    );
    expect([r.run.cwd, r.done?.exitCode]).toEqual(["films/test-film", 0]);
    expect(r.text).toContain("MOCK-BASH-ARGS=mixamo,ual1");
    if (process.platform === "win32")
      expect(r.text).not.toContain("packages\\clip-catalog\\catalog.sh");
    expect(r.text).toContain(`MOCK-BASH-CWD=${realpathSync(filmDir)}`);
  });

  test("strips inherited LIVE_PROJECT so child CLIs resolve targetFilm from authoritative cwd", async () => {
    const { root, filmDir } = makeFixtureRepo();
    const otherFilm = join(root, "films", "other-film");
    mkdirSync(join(otherFilm, "renders/live"), { recursive: true });
    writeFileSync(
      join(root, "check_env_cwd.mjs"),
      'console.log("LIVE_PROJECT=" + String(process.env.LIVE_PROJECT) + "|CWD=" + process.cwd());\n',
    );
    writeFileSync(
      join(otherFilm, "package.json"),
      JSON.stringify({
        name: "other-film",
        scripts: { check: `bun ${JSON.stringify(join(root, "check_env_cwd.mjs"))}` },
      }),
    );

    const prevLiveProject = process.env.LIVE_PROJECT;
    process.env.LIVE_PROJECT = filmDir;
    try {
      const { api } = makeApiHarness(otherFilm, { repoRoot: root });
      const r = await runSse(api, { commandId: "check", targetFilm: "other-film" });
      expect([
        r.done?.exitCode,
        r.text.includes("LIVE_PROJECT=undefined"),
        r.text.includes(`CWD=${realpathSync(otherFilm)}`),
      ]).toEqual([0, true, true]);
    } finally {
      if (prevLiveProject === undefined) delete process.env.LIVE_PROJECT;
      else process.env.LIVE_PROJECT = prevLiveProject;
    }
  });
});
