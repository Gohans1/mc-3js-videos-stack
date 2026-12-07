import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

import { LESSON_TEXT_MAX } from "../src/lesson-template.ts";

const was = { fetch: globalThis.fetch, localStorage: globalThis.localStorage },
  kept = new Map();
globalThis.localStorage ??= {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, v),
  removeItem: (k) => kept.delete(k),
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

localStorage.setItem(
  "lessonDrafts",
  JSON.stringify({
    "walk.md": { text: "# Walk\n\n## Feet stay planted\n", base: "t1" },
    "cam.md": { text: "# Camera, mine\n", base: "old" },
  }),
);

let getHandler = async () =>
  Response.json({
    dir: "lessons",
    projectDir: "films/demo/lessons",
    files: [
      { scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" },
      { scope: "all", path: "cam.md", tag: "t2", text: "# Camera, the AI's\n" },
    ],
  });
let postHandler = async () => Response.json({ tag: "t3" });
let deleteHandler = async () => Response.json({ removed: true });
const posted = [];
const deleted = [];

globalThis.fetch = async (url, init) => {
  if (init?.method === "POST") {
    const body = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    posted.push(body);
    return postHandler(body);
  }
  if (init?.method === "DELETE") {
    const body = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    deleted.push(body);
    return deleteHandler(body);
  }
  return getHandler(url);
};

after(() => {
  clearLessonTimers();
  for (const k of ["lessonDrafts", "lessonsSeen", "lessonView"]) localStorage.removeItem(k);
  globalThis.fetch = was.fetch;
  if (!was.localStorage) delete globalThis.localStorage;
});

const {
  LESSON_NAME,
  clearLessonTimers,
  deleteLesson,
  dismissAiNotice,
  lessons,
  loadLessons,
  markRead,
  newLesson,
  openLesson,
  saveLesson,
  setLessonView,
  takePick,
  typeLesson,
} = await import("../app/lessons/lessons.ts");

const resetHandlers = () => {
  posted.length = 0;
  deleted.length = 0;
  getHandler = async () =>
    Response.json({
      dir: "lessons",
      projectDir: "films/demo/lessons",
      files: [
        { scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" },
        { scope: "all", path: "cam.md", tag: "t2", text: "# Camera, the AI's\n" },
      ],
    });
  postHandler = async () => Response.json({ tag: "t3" });
  deleteHandler = async () => Response.json({ removed: true });
};

beforeEach(() => {
  clearLessonTimers();
  resetHandlers();
});

test("a draft a reload cut off is saved on its version; one the AI changed meanwhile yields automatically to the AI version", async () => {
  await loadLessons();
  await flushMicrotasks();
  assert.deepEqual(posted, [
    { scope: "all", path: "walk.md", text: "# Walk\n\n## Feet stay planted\n", base: "t1" },
  ]);
  const { edits, files, projectDir, aiNotice } = lessons.getState();
  assert.equal(projectDir, "films/demo/lessons");
  assert.equal(edits["all:walk.md"], undefined);
  assert.equal(edits["all:cam.md"], undefined);
  assert.equal(
    files.find((f) => f.key === "all:walk.md")?.text,
    "# Walk\n\n## Feet stay planted\n",
  );
  assert.equal(files.find((f) => f.key === "all:cam.md")?.text, "# Camera, the AI's\n");
  assert.equal(aiNotice?.key, "all:cam.md");
  dismissAiNotice();
  assert.equal(lessons.getState().aiNotice, null);
});

test("LESSON_NAME accepts valid names with or without a .md suffix and rejects unsafe paths", () => {
  assert.equal(LESSON_NAME.test("lighting"), true);
  assert.equal(LESSON_NAME.test("lighting.md"), true);
  assert.equal(LESSON_NAME.test("camera/framing.md"), true);
  assert.equal(LESSON_NAME.test("../escape.md"), false);
  assert.equal(LESSON_NAME.test("bad.txt"), false);
});

test("loadLessons preserves a saveLesson completion that landed while GET /api/lessons was in flight", async () => {
  let resolveGet;
  getHandler = () =>
    new Promise((res) => {
      resolveGet = () =>
        res(
          Response.json({
            dir: "lessons",
            files: [{ scope: "all", path: "walk.md", tag: "t3", text: "# Old before save\n" }],
          }),
        );
    });
  lessons.setState((s) => ({
    ...s,
    files: [
      { key: "all:walk.md", scope: "all", path: "walk.md", tag: "t3", text: "# Old before save\n" },
    ],
    edits: { "all:walk.md": { text: "# Saved mid-load\n", base: "t3", sync: { status: "dirty" } } },
  }));
  postHandler = async () => Response.json({ tag: "t9" });

  const loadPromise = loadLessons();
  await saveLesson("all:walk.md");
  resolveGet();
  await loadPromise;
  await flushMicrotasks();

  const walk = lessons.getState().files.find((f) => f.key === "all:walk.md");
  assert.equal(walk?.tag, "t9");
  assert.equal(walk?.text, "# Saved mid-load\n");
  assert.equal(lessons.getState().seen["all:walk.md"]?.tag, "t9");
  assert.equal(lessons.getState().edits["all:walk.md"], undefined);
});

test("saveLesson records API validation errors without retrying and schedules retry on network failure", async () => {
  const realSetTimeout = globalThis.setTimeout;
  const scheduled = [];
  globalThis.setTimeout = (fn, ms) => {
    const id = scheduled.length + 1;
    scheduled.push({ id, fn, ms });
    return id;
  };
  try {
    lessons.setState((s) => ({
      ...s,
      edits: { "all:bad.md": { text: "# Bad\n", base: null, sync: { status: "dirty" } } },
    }));
    postHandler = async () => Response.json({ error: "invalid name" }, { status: 400 });
    await saveLesson("all:bad.md");
    assert.deepEqual(lessons.getState().edits["all:bad.md"]?.sync, {
      status: "failed",
      error: "invalid name",
    });
    assert.equal(scheduled.length, 0);

    typeLesson("all:bad.md", "# Bad edited\n");
    assert.deepEqual(lessons.getState().edits["all:bad.md"]?.sync, { status: "dirty" });
    clearLessonTimers();
    scheduled.length = 0;

    postHandler = async () => {
      throw new Error("offline");
    };
    await saveLesson("all:bad.md");
    assert.deepEqual(lessons.getState().edits["all:bad.md"]?.sync, {
      status: "failed",
      error: "the studio didn't answer",
    });
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].ms, 3000);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("an oversized draft stays editable and is saved only after it fits the lesson limit", async () => {
  const key = "all:walk.md";
  const oversized = "a".repeat(LESSON_TEXT_MAX + 1);
  typeLesson(key, oversized);
  await saveLesson(key);
  assert.equal(posted.length, 0);
  assert.equal(lessons.getState().edits[key].text, oversized);

  const shortened = "# Walk\n";
  typeLesson(key, shortened);
  await saveLesson(key);
  assert.equal(posted[0].text, shortened);
  assert.equal(lessons.getState().edits[key], undefined);
});

test("saveLesson 409 adopts AI version while keeping prior seen snapshot for diffs, markRead, openLesson, setLessonView, and case-insensitive newLesson", async () => {
  lessons.setState((s) => ({
    ...s,
    files: [
      { key: "all:Walk.md", scope: "all", path: "Walk.md", tag: "w1", text: "# Walk\n" },
      { key: "all:cam.md", scope: "all", path: "cam.md", tag: "c1", text: "# Cam v1\n" },
      { key: "all:gone.md", scope: "all", path: "gone.md", tag: "g1", text: "# Gone v1\n" },
    ],
    seen: {
      "all:cam.md": { tag: "c1", text: "# Cam v1\n" },
      "all:gone.md": { tag: "g1", text: "# Gone v1\n" },
    },
    edits: {
      "all:cam.md": { text: "# Cam mine\n", base: "c1", sync: { status: "dirty" } },
      "all:gone.md": { text: "# Gone mine\n", base: "g1", sync: { status: "dirty" } },
      "all:ai-created.md": { text: "# Mine before list\n", base: null, sync: { status: "dirty" } },
    },
    open: "all:gone.md",
  }));

  postHandler = async (body) => {
    if (body.path === "cam.md")
      return Response.json({ conflict: true, tag: "c2", text: "# Cam v2\n" }, { status: 409 });
    if (body.path === "gone.md")
      return Response.json({ conflict: true, tag: null, text: null }, { status: 409 });
    if (body.path === "ai-created.md")
      return Response.json(
        { conflict: true, tag: "ai1", text: "# AI wrote first\n" },
        { status: 409 },
      );
    return Response.json({ tag: "t3" });
  };

  await saveLesson("all:cam.md");
  assert.equal(lessons.getState().edits["all:cam.md"], undefined);
  assert.equal(lessons.getState().files.find((f) => f.key === "all:cam.md")?.text, "# Cam v2\n");
  assert.equal(lessons.getState().seen["all:cam.md"]?.text, "# Cam v1\n");
  assert.equal(lessons.getState().aiNotice?.key, "all:cam.md");

  markRead("all:cam.md");
  assert.equal(lessons.getState().seen["all:cam.md"]?.tag, "c2");

  await saveLesson("all:gone.md");
  assert.equal(lessons.getState().edits["all:gone.md"], undefined);
  assert.equal(
    lessons.getState().files.some((f) => f.key === "all:gone.md"),
    false,
  );
  assert.equal(lessons.getState().seen["all:gone.md"], undefined);
  assert.equal(lessons.getState().open, null);
  assert.equal(lessons.getState().aiNotice?.removed, true);

  await saveLesson("all:ai-created.md");
  assert.equal(lessons.getState().edits["all:ai-created.md"], undefined);
  assert.deepEqual(
    lessons.getState().files.find((f) => f.key === "all:ai-created.md"),
    {
      key: "all:ai-created.md",
      scope: "all",
      path: "ai-created.md",
      tag: "ai1",
      text: "# AI wrote first\n",
    },
  );

  const countBefore = posted.length;
  newLesson("walk", "all");
  assert.equal(lessons.getState().open, "all:Walk.md");
  assert.equal(posted.length, countBefore);

  newLesson("timing/pacing", "film");
  await flushMicrotasks();
  assert.equal(lessons.getState().open, "film:timing/pacing.md");
  assert.deepEqual(posted.at(-1)?.scope, "film");
  assert.ok(takePick("film:timing/pacing.md"));
  assert.equal(takePick("film:timing/pacing.md"), null);

  openLesson("all:Walk.md");
  setLessonView("all:Walk.md", "edit");
  assert.equal(lessons.getState().viewByPath["all:Walk.md"], "edit");
});

test("deleteLesson deletes file with base tag, ignores stale in-flight GET, and restore recreates it", async () => {
  let resolveGet;
  getHandler = () =>
    new Promise((res) => {
      resolveGet = () =>
        res(
          Response.json({
            dir: "lessons",
            files: [
              { scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" },
              { scope: "all", path: "cam.md", tag: "t2", text: "# Camera\n" },
            ],
          }),
        );
    });
  lessons.setState((s) => ({
    ...s,
    files: [
      { key: "all:walk.md", scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" },
      { key: "all:cam.md", scope: "all", path: "cam.md", tag: "t2", text: "# Camera\n" },
    ],
    edits: {},
    seen: {
      "all:walk.md": { tag: "t1", text: "# Walk\n" },
      "all:cam.md": { tag: "t2", text: "# Camera\n" },
    },
    viewByPath: { "all:walk.md": "edit" },
    open: "all:walk.md",
  }));

  const staleLoad = loadLessons();
  const res = await deleteLesson("all:walk.md");
  assert.equal(res.kind, "removed");
  assert.deepEqual(deleted, [{ scope: "all", path: "walk.md", base: "t1" }]);
  assert.equal(lessons.getState().open, null);
  assert.equal(
    lessons.getState().files.some((f) => f.key === "all:walk.md"),
    false,
  );
  assert.equal(lessons.getState().seen["all:walk.md"], undefined);

  resolveGet();
  await staleLoad;
  assert.equal(
    lessons.getState().files.some((f) => f.key === "all:walk.md"),
    false,
  );

  postHandler = async () => Response.json({ tag: "t-restored" });
  const ok = await res.restore();
  assert.equal(ok, true);
  assert.deepEqual(posted[0], { scope: "all", path: "walk.md", text: "# Walk\n", base: null });
  const restored = lessons.getState().files.find((f) => f.key === "all:walk.md");
  assert.equal(restored?.tag, "t-restored");
  assert.equal(restored?.text, "# Walk\n");
  assert.equal(lessons.getState().open, "all:walk.md");
});

test("undo restores the latest text typed while deleting a lesson", async () => {
  const key = "all:walk.md";
  lessons.setState((s) => ({
    ...s,
    files: [{ key, scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" }],
    edits: {},
    seen: { [key]: { tag: "t1", text: "# Walk\n" } },
    open: key,
  }));
  const deleting = Promise.withResolvers();
  deleteHandler = () => deleting.promise;
  const removing = deleteLesson(key);
  typeLesson(key, "# Last edit before removal\n");
  deleting.resolve(Response.json({ removed: true }));
  const result = await removing;
  assert.equal(result.kind, "removed");
  postHandler = async () => Response.json({ tag: "restored" });
  assert.equal(await result.restore(), true);
  assert.equal(posted.at(-1).text, "# Last edit before removal\n");
});

test("undo restores the saved lesson and retains an oversized draft separately", async () => {
  const key = "all:walk.md";
  const saved = "# Walk\n";
  lessons.setState({
    files: [{ key, scope: "all", path: "walk.md", tag: "t1", text: saved }],
    edits: {},
    open: key,
  });
  const deletion = Promise.withResolvers();
  deleteHandler = () => deletion.promise;
  const removing = deleteLesson(key);
  const oversized = "x".repeat(LESSON_TEXT_MAX + 1);
  typeLesson(key, oversized);
  deletion.resolve(Response.json({ removed: true }));
  const result = await removing;
  assert.equal(result.kind, "removed");
  assert.equal(lessons.getState().edits[key]?.text.length, oversized.length);
  newLesson("Walk", "all");
  assert.equal(lessons.getState().open, key);
  assert.equal(lessons.getState().edits[key]?.text.length, oversized.length);
  assert.equal(posted.length, 0);
  postHandler = async ({ text }) =>
    text.length > LESSON_TEXT_MAX
      ? Response.json({ error: "too long" }, { status: 400 })
      : Response.json({ tag: "restored" });
  assert.equal(await result.restore(), true);
  assert.equal(posted.at(-1).text, saved);
  assert.equal(lessons.getState().edits[key]?.base, "restored");
  assert.equal(JSON.parse(localStorage.getItem("lessonDrafts"))[key].text, oversized);
});

test("deleteLesson surfaces 409 conflict without losing newer AI changes", async () => {
  lessons.setState((s) => ({
    ...s,
    files: [{ key: "all:walk.md", scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" }],
    edits: {},
    seen: { "all:walk.md": { tag: "t1", text: "# Walk\n" } },
    open: null,
  }));
  deleteHandler = async () =>
    Response.json({ conflict: true, tag: "t9", text: "# Updated by AI\n" }, { status: 409 });

  const res = await deleteLesson("all:walk.md");
  assert.deepEqual(res, { kind: "conflict" });
  const f = lessons.getState().files.find((x) => x.key === "all:walk.md");
  assert.equal(f?.tag, "t9");
  assert.equal(f?.text, "# Updated by AI\n");
  assert.equal(lessons.getState().open, "all:walk.md");
});

test("deleteLesson treats an already-missing file as an external removal and keeps its draft", async () => {
  lessons.setState((s) => ({
    ...s,
    files: [{ key: "all:walk.md", scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" }],
    edits: { "all:walk.md": { text: "# Draft\n", base: "t1", sync: { status: "dirty" } } },
    open: "all:walk.md",
  }));
  deleteHandler = async () => Response.json({ removed: false, missing: true });

  assert.deepEqual(await deleteLesson("all:walk.md"), { kind: "missing" });
  assert.equal(lessons.getState().open, null);
  assert.equal(lessons.getState().files.length, 0);
  assert.deepEqual(lessons.getState().aiNotice?.drafts, [{ path: "walk.md", text: "# Draft\n" }]);
});

test("deleteLesson 409 does not resurrect an edit committed while DELETE was in flight", async () => {
  lessons.setState((s) => ({
    ...s,
    files: [{ key: "all:walk.md", scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" }],
    edits: { "all:walk.md": { text: "# Walk v2\n", base: "t1", sync: { status: "saving" } } },
    seen: { "all:walk.md": { tag: "t1", text: "# Walk\n" } },
    open: "all:walk.md",
  }));
  deleteHandler = async () => {
    lessons.setState((s) => ({
      ...s,
      files: [
        { key: "all:walk.md", scope: "all", path: "walk.md", tag: "t2", text: "# Walk v2\n" },
      ],
      edits: {},
    }));
    return Response.json({ conflict: true, tag: "t2", text: "# Walk v2\n" }, { status: 409 });
  };

  const res = await deleteLesson("all:walk.md");
  assert.deepEqual(res, { kind: "conflict" });
  assert.equal(lessons.getState().edits["all:walk.md"], undefined);
  assert.equal(lessons.getState().aiNotice?.drafts, undefined);
});

test("deleteLesson 409 adopts the disk version and saves the rejected draft for download", async () => {
  lessons.setState((s) => ({
    ...s,
    files: [{ key: "all:walk.md", scope: "all", path: "walk.md", tag: "t1", text: "# Walk\n" }],
    edits: { "all:walk.md": { text: "# Old\n", base: "t1", sync: { status: "saving" } } },
    seen: { "all:walk.md": { tag: "t1", text: "# Walk\n" } },
    open: "all:walk.md",
  }));
  deleteHandler = async () =>
    Response.json({ conflict: true, tag: "t9", text: "# AI edit\n" }, { status: 409 });

  const res = await deleteLesson("all:walk.md");
  assert.deepEqual(res, { kind: "conflict" });
  assert.equal(lessons.getState().edits["all:walk.md"], undefined);
  assert.equal(lessons.getState().files.find((f) => f.key === "all:walk.md")?.text, "# AI edit\n");
  assert.equal(lessons.getState().seen["all:walk.md"]?.text, "# Walk\n");
  assert.deepEqual(lessons.getState().aiNotice?.drafts, [{ path: "walk.md", text: "# Old\n" }]);
});

const seedDualScopeCameraLessons = async () => {
  getHandler = async () =>
    Response.json({
      dir: "lessons",
      projectDir: "films/sealed-room/lessons",
      files: [
        { scope: "film", path: "camera.md", tag: "f1", text: "# Film Cam\n" },
        { scope: "all", path: "camera.md", tag: "a1", text: "# Global Cam\n" },
      ],
    });
  lessons.setState((s) => ({
    ...s,
    files: [],
    edits: {},
    seen: {},
    viewByPath: {},
    open: null,
    folder: [],
    scopeFilter: "both",
  }));
  await loadLessons();
};

test("saveLesson and deleteLesson operate independently on film vs global copies with identical paths", async () => {
  await seedDualScopeCameraLessons();

  typeLesson("all:camera.md", "# Global Cam Updated\n");
  clearLessonTimers();
  postHandler = async () => Response.json({ tag: "a2" });
  await saveLesson("all:camera.md");
  assert.deepEqual(posted.at(-1), {
    scope: "all",
    path: "camera.md",
    text: "# Global Cam Updated\n",
    base: "a1",
  });
  assert.equal(
    lessons.getState().files.find((f) => f.key === "film:camera.md")?.text,
    "# Film Cam\n",
  );

  const del = await deleteLesson("film:camera.md");
  assert.equal(del.kind, "removed");
  assert.deepEqual(deleted.at(-1), { scope: "film", path: "camera.md", base: "f1" });
  assert.equal(
    lessons.getState().files.some((f) => f.key === "all:camera.md"),
    true,
  );
});
