import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createActivity } from "../src/activity.mjs";
import { createApi } from "../src/api.mjs";
import { openFilm, resolveFilmPython, STUDIO } from "../src/film.mjs";

const fixture = (t, config = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-film-"));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "src/timeline"));
  const audio = join(dir, "src/timeline/audio.json");
  writeFileSync(audio, '{"gain": 1}\n');
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        sound: ["sound.py", "src/timeline/audio.json"],
        ...config,
      },
    }),
  );
  writeFileSync(
    join(dir, "sound.py"),
    'import sys, pathlib\nout = pathlib.Path(sys.argv[1])\nout.write_bytes(b"")\nout.with_name("trials.json").write_text("{}")\n',
  );
  const events = new EventEmitter(),
    heard = [];
  const send = (event, data) => {
    heard.push(event);
    events.emit(event, data);
  };
  const activity = createActivity(send);
  const film = openFilm(dir, { send, activity });
  t.after(() => {
    film.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const mixed = (change) =>
    new Promise((done, fail) => {
      const complete = () => {
        clearTimeout(timer);
        done();
      };
      const timer = setTimeout(() => {
        events.off("sound", complete);
        fail(new Error(`No completed mix: ${heard.join(", ")}`));
      }, 20000);
      events.once("sound", complete);
      change();
    });
  return { film, audio, heard, mixed, dir, send, activity, events };
};

test("a change to a file package.json lists under live-studio.sound remixes, with no optional script in the film", async (t) => {
  const { film, audio, heard, mixed } = fixture(t);
  await mixed(() => film.start());
  await mixed(() => writeFileSync(audio, '{"gain": 2}\n'));
  assert.equal(heard.filter((e) => e === "sound").length, 2);
});

test(
  "saving the audio timeline in detached Studio remixes without showing a Windows console",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { dir, audio } = fixture(t, {
      soundTimeline: "src/timeline/audio.json",
      sfx: "sound/sfx",
    });
    writeFileSync(audio, '{"gain":1,"beds":[],"sfx":[]}\n');
    writeFileSync(
      join(dir, "sound.py"),
      `
import ctypes, pathlib, sys
console = ctypes.windll.kernel32.GetConsoleWindow
console.restype = ctypes.c_void_p
window = console()
visible = bool(window and ctypes.windll.user32.IsWindowVisible(ctypes.c_void_p(window)))
pathlib.Path(sys.argv[1]).write_text(str(visible))
`,
    );
    const program = `
    import assert from "node:assert/strict";
    import { EventEmitter, once } from "node:events";
    import { readFileSync } from "node:fs";
    import { createApi } from ${JSON.stringify(import.meta.resolve("../src/api.mjs"))};
    import { openFilm } from ${JSON.stringify(import.meta.resolve("../src/film.mjs"))};

    const events = new EventEmitter();
    const send = (event, data) => events.emit(event, data);
    const film = openFilm(${JSON.stringify(dir)}, { send });
    const mixed = () => once(events, "sound", { signal: AbortSignal.timeout(8000) });
    try {
      const boot = mixed();
      film.start();
      await boot;
      const app = createApi(film, { send, page: {}, events: new Set() });
      const current = await (await app.request("/api/sound?lanes=1")).json();
      const saved = mixed();
      const response = await app.request("/api/sound", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ base: current.version, data: { ...current.data, gain: 2 } }),
      });
      assert.equal(response.status, 200);
      await saved;
      assert.equal(readFileSync(film.MIX, "utf8"), "False");
    } finally {
      film.stop();
    }
  `;
    const studio = Bun.spawn([process.execPath, "--eval", program], {
      detached: true,
      windowsHide: true,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
    });
    const [code, stdout, stderr] = await Promise.all([
      studio.exited,
      new Response(studio.stdout).text(),
      new Response(studio.stderr).text(),
    ]);
    assert.equal(code, 0, stdout + stderr);
  },
);

test("a listed file deleted remixes too, and the studio keeps running", async (t) => {
  const { film, audio, heard, mixed } = fixture(t);
  await mixed(() => film.start());
  await mixed(() => rmSync(audio));
  assert.equal(heard.filter((e) => e === "sound").length, 2);
});

test("managed audio imports leave the live dry mix alone, while watched sounds still remix", async (t) => {
  const { film, dir, audio, heard, mixed } = fixture(t, {
    sound: ["sound.py", "sound/sfx"],
    sfx: "sound/sfx",
    soundTimeline: "src/timeline/audio.json",
    soundSources: { custom: "sound/sfx/bgm/imported/explicit.wav" },
    liveLanes: true,
  });
  writeFileSync(audio, '{"beds":[],"sfx":[]}\n');
  const explicit = join(dir, "sound/sfx/bgm/imported/explicit.wav");
  mkdirSync(join(dir, "sound/sfx/bgm/imported"), { recursive: true });
  writeFileSync(explicit, "source");
  await mixed(() => film.start());
  heard.length = 0;

  const staged = join(dir, "sound/sfx/voice/imported/.import-staging");
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(staged, "take.wav"), "import");
  renameSync(staged, join(dir, "sound/sfx/voice/imported/take"));
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(heard.includes("sound-start"), false);

  await mixed(() =>
    writeFileSync(join(dir, "sound/sfx/voice/ordinary.wav"), "ordinary"),
  );
  await mixed(() => writeFileSync(explicit, "updated source"));
});

test("fresh and atomically replaced timelines announce the surface, including agent API saves", async (t) => {
  const { film, dir, send, activity, events, mixed } = fixture(t, {
    textTimeline: "src/timeline/text.json",
  });
  await mixed(() => film.start());
  const app = createApi(film, { send, activity, page: {}, events: new Set() });
  const path = join(dir, "src/timeline/text.json");
  const data = (text) => ({
    preset: "default",
    items: [{ kind: "text", from: 1, to: 2, text }],
  });
  const textEvent = () =>
    once(events, "text", { signal: AbortSignal.timeout(6000) });
  const first = textEvent();
  writeFileSync(path + ".new", JSON.stringify(data("First")));
  renameSync(path + ".new", path);
  await first;
  assert.equal(activity.state().lines.at(-1)?.surface, "text");

  const contractEvent = () =>
    once(events, "contract", { signal: AbortSignal.timeout(6000) });
  const broken = contractEvent();
  writeFileSync(path, "{");
  await broken;
  assert.match(film.contract().files.join("\n"), /text\.json.*not valid JSON/s);
  assert.equal(activity.state().lines.length, 1);
  const repaired = contractEvent();
  writeFileSync(path, JSON.stringify(data("First")));
  await repaired;
  assert.deepEqual(film.contract().files, []);
  assert.equal(activity.state().lines.length, 1);

  const save = async (route, text) => {
    const current = await (await app.request("/api/text")).json();
    const next = textEvent();
    const response = await app.request(route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base: current.version, data: data(text) }),
    });
    assert.equal(response.status, 200);
    await next;
  };
  await save("/api/collaboration/text", "Agent edit");
  assert.deepEqual(
    activity.state().lines.map((line) => line.surface),
    ["text", "text"],
  );
  await save("/api/text", "Studio edit");
  assert.deepEqual(
    activity.state().lines.map((line) => line.surface),
    ["text", "text"],
  );
});

test("resolveFilmPython prefers PYTHON env, project .venv, VIRTUAL_ENV, repo root .venv, then system fallback", () => {
  const winProject = "C:\\repo\\films\\demo";
  const winRoot = "C:\\repo";
  const winProjectPy = join(winProject, ".venv", "Scripts", "python.exe");
  const winVirtualEnv = "C:\\venvs\\active";
  const winVirtualPy = join(winVirtualEnv, "Scripts", "python.exe");
  const winRootPy = join(winRoot, ".venv", "Scripts", "python.exe");
  const winCustomPy = "C:\\custom\\python.exe";
  const makeExists = (set) => (p) => set.has(p);

  assert.equal(
    resolveFilmPython(winProject, {
      repoRoot: winRoot,
      env: { PYTHON: winCustomPy, VIRTUAL_ENV: winVirtualEnv },
      platform: "win32",
      exists: makeExists(
        new Set([winCustomPy, winProjectPy, winVirtualPy, winRootPy]),
      ),
    }),
    winCustomPy,
  );
  assert.equal(
    resolveFilmPython(winProject, {
      repoRoot: winRoot,
      env: { PYTHON: "C:\\missing\\python.exe", VIRTUAL_ENV: winVirtualEnv },
      platform: "win32",
      exists: makeExists(new Set([winProjectPy, winVirtualPy, winRootPy])),
    }),
    winProjectPy,
  );
  assert.equal(
    resolveFilmPython(winProject, {
      repoRoot: winRoot,
      env: { VIRTUAL_ENV: winVirtualEnv },
      platform: "win32",
      exists: makeExists(new Set([winVirtualPy, winRootPy])),
    }),
    winVirtualPy,
  );
  assert.equal(
    resolveFilmPython(winProject, {
      repoRoot: winRoot,
      env: {},
      platform: "win32",
      exists: makeExists(new Set([winRootPy])),
    }),
    winRootPy,
  );
  assert.equal(
    resolveFilmPython(winProject, {
      repoRoot: winRoot,
      env: {},
      platform: "win32",
      exists: makeExists(new Set()),
    }),
    "python",
  );

  const linuxRootPy = join("/repo", ".venv", "bin", "python");
  assert.equal(
    resolveFilmPython("/repo/films/demo", {
      repoRoot: "/repo",
      env: {},
      platform: "linux",
      exists: makeExists(new Set([linuxRootPy])),
    }),
    linuxRootPy,
  );
  assert.equal(
    resolveFilmPython("/repo/films/demo", {
      repoRoot: "/repo",
      env: {},
      platform: "linux",
      exists: makeExists(new Set()),
    }),
    "python3",
  );
});
