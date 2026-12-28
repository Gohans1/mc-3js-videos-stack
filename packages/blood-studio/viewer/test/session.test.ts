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
  rest: () => {},
  stats: () => ({ geometries: 0, textures: 0, programs: 0, contexts: 0, frames: 0, pixelRatio: 1 }),
  dispose: () => {},
};

function start(apiBase = "") {
  const slow = slowKind();
  const events: ViewerEvent[] = [];
  const notices: { text: string | null; details?: string }[] = [];
  const seen: Surfaces = { ...surfaces, notice: (text, details) => void notices.push({ text, details }) };
  const session = createSession({ kinds: [slow.kind], surfaces: seen, apiBase, emit: (e) => events.push(e) });
  const send = (c: ViewerCommand) => session.send(c);
  return { ...slow, events, notices, send };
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

  test("a missing file, a page older than its server and a server that is gone are named, and what was thrown can be copied", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("") });
    const { send, gates, events, notices } = start(server.url.origin);
    const said = async (message: string) => {
      send({ type: "show", record: record("a") });
      await settle();
      gates.get("a")!.fail(new Error(message));
      while (events.at(-1)?.type !== "error") await settle();
      const last = events.at(-1);
      send({ type: "clear" });
      return last?.type === "error" ? last.reason : "";
    };
    expect(await said('fetch for "http://127.0.0.1:1/worlds/a%20b.glb" responded with 404: Not Found')).toBe("A file this item needs is not on this computer.");
    expect(notices.findLast((n) => n.details)?.details).toBe("worlds/a b.glb");
    const lost = "Failed to fetch dynamically imported module: http://127.0.0.1:1/x.js";
    expect(await said(lost)).toContain("Reload the page");
    expect(notices.findLast((n) => n.details)?.details).toBe(lost);
    await server.stop(true);
    expect(await said(lost)).toContain("Blood Studio is not running.");
  });

  test("an item no viewer can show says so in words and offers the command to copy", async () => {
    const { send, events, notices } = start();
    send({ type: "show", record: { uid: "p:1", kind: "prop", title: "Part", cli: "bun run find --show p:1" } });
    await settle();

    const error = events.find((e) => e.type === "error");
    expect(error?.type === "error" && error.reason).toBe("There is nothing to look at here yet.");
    expect(notices.at(-1)?.details).toContain("bun run find --show p:1");
  });

  test("leaving an item, or opening one that is only a picture, gives the graphics card back", async () => {
    const seen: string[] = [];
    const slow = slowKind();
    const session = createSession({
      kinds: [slow.kind],
      surfaces: { ...surfaces, rest: () => void seen.push("rest") },
      apiBase: "",
      emit: () => {},
    });
    session.send({ type: "show", record: record("a") });
    await settle();
    slow.gates.get("a")!.done();
    await settle();
    expect(seen).toEqual([]);
    session.send({ type: "clear" });
    expect(seen).toEqual(["rest"]);
    expect(slow.log).toContain("a:dispose");
    session.send({ type: "show", record: { uid: "p", kind: "look", title: "Picture" }, options: { poster: "p.webp" } });
    await settle();
    expect(seen).toEqual(["rest", "rest"]);
  });
});
