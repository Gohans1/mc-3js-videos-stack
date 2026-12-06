import { afterEach, expect, test } from "bun:test";

import {
  cliStore,
  dispatchCliRun,
  hideConsoleRun,
  refreshCliTemplates,
  removeTemplate,
  stopCurrentRun,
  syncCliRuns,
} from "../app/cli/cli-store";

const originalFetch = globalThis.fetch;
const initialState = cliStore.getInitialState();
afterEach(() => {
  globalThis.fetch = originalFetch;
  cliStore.setState(initialState, true);
});

const finishedRun = (id) => ({
  runId: id,
  commandId: "find",
  subcommandPath: [],
  mode: "execute",
  displayCommand: "bun run find",
  cwd: ".",
  targetFilm: null,
  startedAt: 1,
  finishedAt: 2,
  status: "done",
  truncated: false,
  output: [],
});

test("a delayed CLI run list cannot replace a newer run list", async () => {
  const old = Promise.withResolvers();
  const recent = Promise.withResolvers();
  let calls = 0;
  globalThis.fetch = () => (++calls === 1 ? old : recent).promise;

  const first = syncCliRuns();
  const second = syncCliRuns();
  recent.resolve(Response.json({ active: null, last: finishedRun("new") }));
  await second;
  old.resolve(Response.json({ active: null, last: finishedRun("old") }));
  await first;
  expect(cliStore.getState().lastRun.runId).toBe("new");
});

test.each(["refresh", "stop"])(
  "a delayed CLI %s cannot reopen a dismissed console",
  async (operation) => {
    const old = Promise.withResolvers();
    const originalEvents = globalThis.EventSource;
    let stream;
    globalThis.EventSource = class extends EventTarget {
      constructor() {
        super();
        stream = this;
      }
      close() {}
    };
    globalThis.fetch = (url) =>
      url === "/api/cli/run"
        ? Promise.resolve(Response.json({ run: { ...finishedRun("current"), status: "running" } }))
        : old.promise;
    try {
      cliStore.setState({ lastRun: finishedRun("previous") });
      const refreshing = operation === "refresh" ? syncCliRuns() : null;
      await dispatchCliRun({ commandId: "find", mode: "execute" });
      const pending = refreshing ?? stopCurrentRun("current");
      stream.dispatchEvent(
        new MessageEvent("done", { data: JSON.stringify({ runId: "current", status: "done" }) }),
      );
      expect(cliStore.getState().lastRun?.runId).toBe("current");
      hideConsoleRun("find");
      expect(cliStore.getState().lastRun).toBeNull();
      old.resolve(
        Response.json(
          operation === "refresh"
            ? { active: null, last: finishedRun("previous") }
            : { run: finishedRun("current") },
        ),
      );
      await pending;
      expect(cliStore.getState().lastRun).toBeNull();
    } finally {
      globalThis.EventSource = originalEvents;
    }
  },
);

test("a delayed template list cannot restore a template that was deleted", async () => {
  const template = {
    id: "favorite",
    name: "Favorite",
    commandId: "find",
    subcommandPath: [],
    args: {},
    flags: {},
    targetFilm: "active",
  };
  const old = Promise.withResolvers();
  cliStore.setState({ templatesState: { status: "ready", templates: [template], error: null } });
  globalThis.fetch = (url, init) =>
    init?.method === "DELETE" && url === "/api/cli/templates/favorite"
      ? Promise.resolve(Response.json({ templates: [] }))
      : old.promise;

  const refreshing = refreshCliTemplates();
  expect(await removeTemplate("favorite")).toBe(true);
  old.resolve(Response.json({ templates: [template] }));
  await refreshing;
  expect(cliStore.getState().templatesState.templates).toEqual([]);
});
