import { describe, expect, test } from "bun:test";

import type { ViewerCommand, ViewerEvent, ViewerRecord } from "../src/messages";
import { createSession, type Kind, type Surfaces, type View, ViewerError } from "../src/session";

const record = (uid: string): ViewerRecord => ({ uid, kind: "model", title: uid });

function fakeView(log: string[], uid: string): View {
  return {
    snapshot: () => ({ duration: 2, time: 0, playing: false, loop: true, rate: 1, angle: "", angles: [], controls: [], facts: [] }),
    command: (c) => void log.push(`${uid}:${c.type}`),
    setTheme: (theme) => void log.push(`${uid}:theme ${theme}`),
    setActive: (active) => void log.push(`${uid}:active ${active}`),
    capture: () => ({ dataUrl: "data:,", width: 1, height: 1 }),
    dispose: () => void log.push(`${uid}:dispose`),
  };
}

function slowKind() {
  const log: string[] = [];
  const gates = new Map<string, { done: () => void; fail: (e: Error) => void }>();
  const kind: Kind = {
    id: "model",
    surface: "stage",
    matches: (r) => r.kind === "model",
    load: async () => (context) =>
      new Promise<View>((resolve, reject) => {
        gates.set(context.record.uid, {
          done: () => resolve(fakeView(log, context.record.uid)),
          fail: reject,
        });
      }),
  };
  return { log, gates, kind };
}

const surfaces: Surfaces = {
  prepare: async () => ({}) as never,
  setTheme: () => {},
  setVisible: () => {},
  notice: () => {},
  poster: () => {},
  stats: () => ({ geometries: 0, textures: 0, programs: 0, contexts: 0, frames: 0, pixelRatio: 1 }),
  dispose: () => {},
};

function start() {
  const slow = slowKind();
  const events: ViewerEvent[] = [];
  const session = createSession({ kinds: [slow.kind], surfaces, apiBase: "", emit: (e) => events.push(e) });
  const send = (c: ViewerCommand) => session.send(c);
  return { ...slow, events, send };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("viewer session", () => {
  test("a load the user has left is disposed and reports nothing", async () => {
    const { send, gates, log, events } = start();
    send({ type: "show", record: record("a") });
    await settle();
    send({ type: "show", record: record("b") });
    await settle();
    gates.get("b")!.done();
    await settle();
    gates.get("a")!.done();
    await settle();

    expect(log).toContain("a:dispose");
    expect(log).not.toContain("b:dispose");
    const shown = events.filter((e) => e.type === "state").map((e) => e.state?.uid);
    expect(shown).toEqual(["b"]);
  });

  test("commands sent while loading reach the item once it is shown", async () => {
    const { send, gates, log } = start();
    send({ type: "show", record: record("a") });
    send({ type: "pause" });
    send({ type: "angle", id: "front" });
    await settle();
    gates.get("a")!.done();
    await settle();

    expect(log.filter((l) => l === "a:pause" || l === "a:angle")).toEqual(["a:pause", "a:angle"]);
  });

  test("a failed load says why, in words", async () => {
    const { send, gates, events } = start();
    send({ type: "show", record: record("a") });
    await settle();
    gates.get("a")!.fail(new ViewerError("the server has no file for this item"));
    await settle();

    expect(events).toContainEqual({ type: "error", uid: "a", reason: "the server has no file for this item" });
  });

  test("a missing file and a page older than its server are named, not quoted", async () => {
    const { send, gates, events } = start();
    const said = async (message: string) => {
      send({ type: "show", record: record("a") });
      await settle();
      gates.get("a")!.fail(new Error(message));
      await settle();
      const last = events.at(-1);
      send({ type: "clear" });
      return last?.type === "error" ? last.reason : "";
    };
    expect(await said('fetch for "http://127.0.0.1:1/worlds/a%20b.glb" responded with 404: Not Found')).toBe("A file this item needs is not on this computer.\nworlds/a b.glb");
    expect(await said("Failed to fetch dynamically imported module: http://127.0.0.1:1/x.js")).toContain("Reload the page");
  });

  test("an item no viewer can show is an error that names the command to see it", async () => {
    const { send, events } = start();
    send({ type: "show", record: { uid: "p:1", kind: "prop", title: "Part", cli: "bun run find --show p:1" } });
    await settle();

    const error = events.find((e) => e.type === "error");
    expect(error?.type === "error" && error.reason).toContain("bun run find --show p:1");
  });
});
