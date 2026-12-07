import { describe, test } from "bun:test";
import assert from "node:assert/strict";

import {
  cliActiveRunOf,
  cliCatalogOf,
  cliRunErrorOf,
  cliStoppingRunIdOf,
  cliStore,
  dispatchCliRun,
  refreshCliCatalog,
  refreshCliTemplates,
  removeTemplate,
  restoreDeletedTemplate,
  stopCurrentRun,
} from "../app/cli/cli-store.ts";
import { openCliRunStream } from "../app/cli/client.ts";
import { CLI_CATEGORIES, CLI_COMMANDS } from "../src/cli-catalog.ts";

const urlStr = (u) => (typeof u === "string" ? u : u instanceof URL ? u.href : u.url);

const makeContext = (overrides = {}) => ({
  repoName: "gohans-monorepo-3js-mc",
  activeFilm: "demo-film",
  isDemo: false,
  films: ["demo-film", "second-film"],
  filmDirs: ["films/cell-break", "films/sealed-room"],
  runningFilms: [],
  choices: {
    films: ["demo-film", "second-film"],
    filmDirs: ["films/cell-break", "films/sealed-room"],
  },
  envStatus: {
    ELEVENLABS_API_KEY: true,
    GENVOICE_API_KEY: false,
    GEMINI_API_KEY: false,
    GOOGLE_API_KEY: false,
    OPENCODE_API_KEY: false,
    OPENROUTER_API_KEY: false,
  },
  ...overrides,
});

const withCliStore = async (fn) => {
  const origFetch = globalThis.fetch;
  const origES = globalThis.EventSource;
  const savedState = cliStore.getState();
  try {
    await fn();
  } finally {
    globalThis.fetch = origFetch;
    globalThis.EventSource = origES;
    cliStore.setState(savedState);
  }
};

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.closed = false;
    this.readyState = FakeEventSource.CONNECTING;
    this.onerror = null;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type, fn) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
}

test("network rejections release submission/stop so commands can be retried", async () => {
  await withCliStore(async () => {
    for (const mode of ["execute", "help"]) {
      let calls = 0;
      globalThis.fetch = async () => {
        if (++calls === 1) throw new TypeError("Failed to fetch");
        return Response.json({ error: "Retry request reached Studio" }, { status: 400 });
      };
      const req = { commandId: "help", targetFilm: "root", mode };
      await assert.doesNotReject(() => dispatchCliRun(req));
      assert.notEqual(cliStore.getState().runState.status, "submitting");
      assert.equal(cliRunErrorOf(cliStore.getState())?.message, "Failed to fetch");
      await dispatchCliRun(req);
      assert.equal(calls, 2);
      assert.equal(cliRunErrorOf(cliStore.getState())?.message, "Retry request reached Studio");
    }

    const running = { runId: "run-offline", status: "running", commandId: "render", output: [] };
    let stopCalls = 0;
    globalThis.fetch = async () => {
      if (++stopCalls === 1) throw new TypeError("Failed to fetch");
      return Response.json({ run: { ...running, status: "stopped" } });
    };
    cliStore.setState({ runState: { status: "running", run: running, error: null } });
    await assert.doesNotReject(() => stopCurrentRun("run-offline"));
    assert.equal(cliStoppingRunIdOf(cliStore.getState()), null);
    assert.equal(cliRunErrorOf(cliStore.getState())?.operation, "stop");
    await stopCurrentRun("run-offline");
    assert.equal(stopCalls, 2);
    assert.equal(cliActiveRunOf(cliStore.getState()), null);
    assert.equal(cliStore.getState().lastRun?.status, "stopped");

    cliStore.setState({ runState: { status: "running", run: running, error: null } });
    globalThis.fetch = async (url) =>
      urlStr(url).endsWith("/stop")
        ? Response.json({ error: "Stop service unavailable" }, { status: 503 })
        : Response.json({ active: running, last: null });
    await stopCurrentRun(running.runId);
    assert.deepEqual(cliRunErrorOf(cliStore.getState()), {
      operation: "stop",
      message: "Stop service unavailable",
    });
    assert.equal(cliActiveRunOf(cliStore.getState())?.runId, running.runId);
  });
});

describe("CLI store async state & SSE", () => {
  test("stopCurrentRun keeps SSE open on non-terminal /stop and finishes on SSE done with trailing chunk", async () => {
    await withCliStore(async () => {
      FakeEventSource.instances = [];
      const runningRun = {
        runId: "r-stop-1",
        commandId: "render",
        subcommandPath: [],
        mode: "execute",
        displayCommand: "bun run render",
        cwd: "/repo/films/cell-break",
        targetFilm: "cell-break",
        status: "running",
        startedAt: 1000,
        truncated: false,
        output: [{ seq: 0, stream: "stdout", chunk: "frame 1\n" }],
      };
      globalThis.EventSource = FakeEventSource;
      globalThis.fetch = async (url) =>
        urlStr(url).includes("/api/cli/runs/r-stop-1/stop")
          ? Response.json({ ok: true, run: runningRun })
          : Response.json({ active: null, last: null });

      cliStore.setState({
        runState: { status: "running", run: runningRun, error: null },
        lastRun: null,
      });
      await stopCurrentRun("r-stop-1");
      assert.equal(cliStoppingRunIdOf(cliStore.getState()), "r-stop-1");
      assert.equal(FakeEventSource.instances[0]?.closed ?? false, false);

      const es = FakeEventSource.instances.at(-1);
      if (es) {
        es.listeners.get("chunk")?.({
          data: JSON.stringify({ seq: 1, stream: "stderr", chunk: "cleanup complete\n" }),
        });
        es.listeners.get("done")?.({
          data: JSON.stringify({
            runId: "r-stop-1",
            status: "stopped",
            signal: "SIGTERM",
            durationMs: 250,
            truncated: false,
          }),
        });
        assert.equal(es.closed, true);
      }
      const after = cliStore.getState();
      assert.equal(cliStoppingRunIdOf(after), null);
      assert.equal(cliActiveRunOf(after), null);
      assert.equal(after.lastRun?.status, "stopped");
      assert.equal(after.lastRun?.signal, "SIGTERM");
    });
  });

  test("removeTemplate and restoreDeletedTemplate handle HTTP errors and success cleanly", async () => {
    await withCliStore(async () => {
      const sampleTpl = {
        id: "tpl-del",
        name: "Find SFX",
        commandId: "find",
        subcommandPath: [],
        args: {},
        flags: {},
        targetFilm: "active",
        createdAt: 1,
        updatedAt: 1,
      };
      globalThis.fetch = async () => Response.json({ error: "Disk read-only" }, { status: 500 });
      cliStore.setState({
        templatesState: { status: "ready", templates: [sampleTpl], error: null },
      });
      assert.equal(await removeTemplate("tpl-del"), false);
      assert.equal(cliStore.getState().templatesState.error, "Disk read-only");
      assert.equal(await restoreDeletedTemplate(sampleTpl), false);

      globalThis.fetch = async (_url, init) =>
        init?.method === "DELETE"
          ? Response.json({ templates: [] })
          : Response.json({ template: sampleTpl, templates: [sampleTpl] });
      assert.equal(await removeTemplate("tpl-del"), true);
      assert.equal(cliStore.getState().templatesState.templates.length, 0);
      assert.equal(await restoreDeletedTemplate(sampleTpl), true);
      assert.equal(cliStore.getState().templatesState.templates.length, 1);
    });
  });

  test("refreshCliCatalog ignores stale responses and refreshCliTemplates surfaces corrupt file warning", async () => {
    await withCliStore(async () => {
      let resolveSlow;
      const slow = new Promise((r) => {
        resolveSlow = r;
      });
      globalThis.fetch = async (url) => {
        if (urlStr(url).includes("cell-break")) {
          await slow;
          return Response.json({
            categories: CLI_CATEGORIES,
            commands: CLI_COMMANDS,
            context: makeContext({ activeFilm: "cell-break" }),
          });
        }
        return Response.json({
          categories: CLI_CATEGORIES,
          commands: CLI_COMMANDS,
          context: makeContext({ activeFilm: "sealed-room" }),
        });
      };
      const p1 = refreshCliCatalog("cell-break");
      await refreshCliCatalog("sealed-room");
      resolveSlow();
      await p1;
      assert.equal(cliCatalogOf(cliStore.getState())?.context.activeFilm, "sealed-room");

      globalThis.fetch = async () =>
        Response.json({
          templates: [],
          warning: "Saved templates file is corrupted; loaded empty list.",
        });
      cliStore.setState({ templatesState: { status: "loading", templates: [] } });
      await refreshCliTemplates();
      assert.equal(
        cliStore.getState().templatesState.error,
        "Saved templates file is corrupted; loaded empty list.",
      );
      globalThis.fetch = async () => Response.json({ templates: [], warning: null });
      await refreshCliTemplates();
      assert.equal(cliStore.getState().templatesState.error, null);
    });
  });

  test("openCliRunStream handles malformed done JSON, isolates onDone throws, preserves transient reconnects, and reattaches after terminal error", async () => {
    await withCliStore(async () => {
      FakeEventSource.instances = [];
      globalThis.EventSource = FakeEventSource;
      let doneCalled = 0;
      const errors = [];
      openCliRunStream("r-bad-done", -1, {
        onChunk: () => {},
        onDone: () => doneCalled++,
        onError: (t) => errors.push(t),
      });
      FakeEventSource.instances[0].listeners.get("done")?.({ data: "{bad-json" });
      assert.equal(doneCalled, 0);
      assert.deepEqual(errors, [true]);
      assert.equal(FakeEventSource.instances[0].closed, true);

      let shapeErr = 0;
      openCliRunStream("r-bad-shape", -1, {
        onChunk: () => {},
        onDone: () => doneCalled++,
        onError: (t) => {
          assert.equal(t, true);
          shapeErr++;
        },
      });
      FakeEventSource.instances[1].listeners.get("done")?.({
        data: JSON.stringify({ oops: true }),
      });
      assert.equal(shapeErr, 1);

      let throwErr = 0;
      openCliRunStream("r-done-throws", -1, {
        onChunk: () => {},
        onDone: () => {
          throw new Error("boom in onDone");
        },
        onError: () => throwErr++,
      });
      assert.throws(
        () =>
          FakeEventSource.instances[2].listeners.get("done")?.({
            data: JSON.stringify({ runId: "r-done-throws", status: "done" }),
          }),
        /boom in onDone/,
      );
      assert.equal(throwErr, 0);

      const activeRun = {
        runId: "r-reattach",
        commandId: "help",
        title: "help",
        displayCommand: "bun run help",
        cwd: ".",
        status: "running",
        startedAt: Date.now(),
        output: [],
      };
      let failSync = true;
      let resolveSync;
      const syncDone = new Promise((r) => {
        resolveSync = r;
      });
      globalThis.fetch = async (url) => {
        if (urlStr(url).endsWith("/api/cli/runs")) {
          if (failSync) throw new Error("transient offline");
          queueMicrotask(resolveSync);
          return Response.json({ active: activeRun, last: null });
        }
        return Response.json({ ok: true, run: activeRun });
      };
      await dispatchCliRun({ commandId: "help" });
      assert.equal(FakeEventSource.instances.length, 4);

      FakeEventSource.instances[3].readyState = FakeEventSource.CONNECTING;
      FakeEventSource.instances[3].onerror?.();
      await Promise.resolve();
      assert.equal(FakeEventSource.instances[3].closed, false);

      failSync = false;
      FakeEventSource.instances[3].listeners.get("done")?.({ data: "{corrupt" });
      await syncDone;
      for (let i = 0; i < 8 && FakeEventSource.instances.length < 5; i++) await Promise.resolve();
      assert.equal(FakeEventSource.instances[3].closed, true);
      assert.equal(FakeEventSource.instances.length, 5);
      FakeEventSource.instances[4].listeners.get("done")?.({
        data: JSON.stringify({ runId: "r-reattach", status: "done", exitCode: 0 }),
      });
    });
  });

  test("dispatchCliRun ignores concurrent re-entrant calls while submitting, running, or stopping", async () => {
    await withCliStore(async () => {
      let calls = 0;
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      cliStore.setState({ runState: { status: "idle", error: null } });
      globalThis.fetch = async () => {
        calls++;
        await gate;
        return Response.json({ error: "Done" }, { status: 400 });
      };
      const first = dispatchCliRun({ commandId: "help", targetFilm: "root", mode: "execute" });
      const second = dispatchCliRun({ commandId: "help", targetFilm: "root", mode: "execute" });
      assert.equal(calls, 1);
      release();
      await Promise.all([first, second]);
      assert.equal(calls, 1);
      assert.equal(cliRunErrorOf(cliStore.getState())?.message, "Done");

      const running = { runId: "r-active", status: "running", commandId: "render", output: [] };
      cliStore.setState({ runState: { status: "running", run: running, error: null } });
      await dispatchCliRun({ commandId: "help", targetFilm: "root", mode: "execute" });
      cliStore.setState({ runState: { status: "stopping", run: running } });
      await dispatchCliRun({ commandId: "help", targetFilm: "root", mode: "execute" });
      assert.equal(calls, 1);
    });
  });

  test("stale stopCurrentRun and 409 BUSY race preserve newer runState and active stream", async () => {
    await withCliStore(async () => {
      let rejectStop;
      const oldRun = { runId: "r-old", status: "running", commandId: "help", output: [] };
      const newRun = { runId: "r-new", status: "running", commandId: "render", output: [] };
      cliStore.setState({ runState: { status: "running", run: oldRun, error: null } });
      globalThis.fetch = () =>
        new Promise((_, r) => {
          rejectStop = r;
        });
      const stoppingOld = stopCurrentRun("r-old");
      cliStore.setState({ runState: { status: "running", run: newRun, error: null } });
      rejectStop(new Error("Stale stop timeout"));
      await stoppingOld;
      assert.equal(cliActiveRunOf(cliStore.getState())?.runId, "r-new");
      assert.equal(cliRunErrorOf(cliStore.getState()), null);

      const busyRun = { runId: "r-busy", status: "running", commandId: "render", output: [] };
      let syncSeenResolve;
      const syncSeen = new Promise((r) => {
        syncSeenResolve = r;
      });
      cliStore.setState({ runState: { status: "idle", error: null } });
      globalThis.fetch = (url) => {
        if (urlStr(url).endsWith("/api/cli/runs")) {
          queueMicrotask(syncSeenResolve);
          return Promise.resolve(Response.json({ active: busyRun, last: null }));
        }
        return Promise.resolve(
          Response.json(
            { ok: false, code: "BUSY", error: "Another command is running" },
            { status: 409 },
          ),
        );
      };
      await dispatchCliRun({ commandId: "help", targetFilm: "root", mode: "execute" });
      await syncSeen;
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(cliActiveRunOf(cliStore.getState())?.runId, "r-busy");
      assert.equal(cliRunErrorOf(cliStore.getState())?.message, "Another command is running");

      FakeEventSource.instances = [];
      globalThis.EventSource = FakeEventSource;
      let resolveStreamStop;
      const stopGate = new Promise((r) => {
        resolveStreamStop = r;
      });
      const oldS = { runId: "r-old-stream", status: "running", commandId: "help", output: [] };
      const newS = { runId: "r-new-stream", status: "running", commandId: "render", output: [] };
      cliStore.setState({ runState: { status: "running", run: oldS, error: null } });
      globalThis.fetch = (url) =>
        urlStr(url).endsWith("/stop")
          ? stopGate
          : Promise.resolve(Response.json({ ok: true, run: newS }));
      const stopStream = stopCurrentRun("r-old-stream");
      cliStore.setState({ runState: { status: "idle", error: null } });
      await dispatchCliRun({ commandId: "render", targetFilm: "root", mode: "execute" });
      resolveStreamStop(Response.json({ run: oldS }));
      await stopStream;
      assert.equal(FakeEventSource.instances.length, 1);
      assert.equal(FakeEventSource.instances[0].closed, false);
      assert.equal(cliActiveRunOf(cliStore.getState())?.runId, "r-new-stream");
      FakeEventSource.instances[0].listeners.get("done")?.({
        data: JSON.stringify({ runId: "r-new-stream", status: "done", exitCode: 0 }),
      });
    });
  });
});
