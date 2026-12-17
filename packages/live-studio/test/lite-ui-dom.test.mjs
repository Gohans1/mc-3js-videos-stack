import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ensureLitePage } from "../src/lite-page.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const compare = "renders/reference/ref_vs_draft.mp4";
const compareClip = "renders/reference/ref_vs_draft_0-2.mp4";
const draft = "renders/draft.mp4";
const reference = "references/ref.mp4";
const span = "renders/span_0-3.mp4";
const videos = [
  [compareClip, "compare"],
  ["renders/reference/ref_vs_draft_video.mp4", "compare"],
  [compare, "compare"],
  [draft, "render"],
  ["renders/draft_video.mp4", "render"],
  [span, "render"],
  [reference, "reference"],
  ["references/ref-source.mp4", "reference"],
].map(([path, category], index) => ({
  path,
  category,
  name: path.split("/").at(-1),
  size: 1000,
  mtimeMs: 1000 - index,
  startSec: 0,
  layout: category === "compare" ? "hstack" : "single",
}));
const film = {
  name: "Lite controls",
  ratio: "9:16",
  duration: 3,
  shots: [{ t: 0, name: "Opening" }],
};
const note = {
  id: "review1",
  at: "2026-11-18T10:00:00Z",
  t: 0.01,
  frame: 0,
  shot: 0,
  text: "Move statue",
  done: true,
  state: "check",
  pin: { x: 0.35, y: 0.6, what: "REF · left" },
  compareVideo: videos[0],
  fixes: [{ at: "2026-11-18T10:05:00Z", rating: 8 }],
};
const notes = [
  note,
  { id: "newer", at: "2026-11-20T10:00:00Z", t: 1, text: "Newer note", done: false },
  { id: "finished", at: "2026-11-19T10:00:00Z", t: 0.5, text: "Finished note", done: true },
  { id: "older", at: "2026-11-17T10:00:00Z", t: 2, text: "Older note", done: false },
];

let dir;
let server;
let page;
let videoRevision = 0;
let rejectVideo = false;
let failNextQuality = null;
let catalogRequests = 0;
let holdCatalog;

const chooseQuality = (label) =>
  page.evaluate(
    `[...document.querySelectorAll('button')].find((button) => button.textContent === ${JSON.stringify(label)}).click()`,
  );

const catalogVideos = () =>
  videos.map((video) =>
    video.path === compareClip ? { ...video, mtimeMs: video.mtimeMs + videoRevision } : video,
  );

const waitUntil = async (expression) => {
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    if (await page.evaluate(`Boolean(${expression})`)) return;
    await Bun.sleep(20);
  }
  throw new Error(`Lite UI timed out waiting for ${expression}`);
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "studio-lite-ui-"));
  const built = await ensureLitePage({ outDir: join(dir, "build") });
  const videoPath = join(dir, "fixture.mp4");
  const made = Bun.spawnSync([
    "ffmpeg",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=160x90:r=24:d=3",
    "-c:v",
    "libx264",
    "-movflags",
    "+faststart",
    videoPath,
  ]);
  expect(made.exitCode).toBe(0);
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/": () => new Response(built.html(), { headers: { "content-type": "text/html" } }),
      "/api/film.json": () => Response.json(film),
      "/api/compare-videos": async () => {
        catalogRequests++;
        if (holdCatalog) {
          const pending = holdCatalog;
          holdCatalog = undefined;
          pending.started.resolve();
          return await pending.reply.promise;
        }
        return Response.json({
          videos: catalogVideos(),
          defaultPath: compare,
          canBuild: { ref: reference, ours: draft },
        });
      },
      "/api/compare-videos/preview": () =>
        Response.json({ preview: !rejectVideo, previewVersion: String(catalogRequests + 1) }),
      "/api/compare-videos/file": (request) => {
        const query = new URL(request.url).searchParams;
        const item = catalogVideos().find((video) => video.path === query.get("path"));
        if (query.get("v") !== `${item?.size}-${item?.mtimeMs}`) {
          return new Response(null, { status: 409 });
        }
        if (rejectVideo) return new Response(null, { status: 503 });
        const quality = query.has("preview") ? "preview" : "original";
        if (failNextQuality === quality) {
          failNextQuality = null;
          return new Response(null, { status: 503 });
        }
        return new Response(Bun.file(videoPath));
      },
      "/api/notes": () => Response.json(notes),
    },
    fetch(request) {
      const path = new URL(request.url).pathname;
      return path.startsWith("/_lite/")
        ? new Response(Bun.file(join(built.dir, path.slice(1))))
        : new Response(null, { status: 404 });
    },
  });
  page = await createSwiftShaderWebView({ width: 1378, height: 900 });
}, 30000);

afterAll(() => {
  page?.close();
  server?.stop(true);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  videoRevision = 0;
  rejectVideo = false;
  failNextQuality = null;
  catalogRequests = 0;
  await page.navigate(server.url.href);
  await waitUntil(
    `document.querySelector('video[data-video-path="${compareClip}"]')?.readyState >= 2`,
  );
});

afterEach(async () => {
  await page.evaluate('localStorage.removeItem("studio.lite.videoRendition")');
});

test("Lite recovers a replaced video at the same timestamp without refreshing the page", async () => {
  const video = "document.querySelector('video')";
  await page.evaluate(`${video}.currentTime = 1.4`);
  await waitUntil(`${video}.currentTime === 1.4 && !${video}.seeking`);

  videoRevision++;
  await chooseQuality("Original");
  await waitUntil(
    `${video}.currentSrc.includes('v=1000-1001') && ${video}.readyState >= 2 && !${video}.seeking`,
  );
  expect(await page.evaluate(`new URL(${video}.currentSrc).searchParams.has('preview')`)).toBe(false);
  expect(await page.evaluate(`${video}.currentTime`)).toBeCloseTo(1.4, 2);
  expect(catalogRequests).toBe(2);
});

test("Lite retries a failed video once and then offers manual refresh", async () => {
  rejectVideo = true;
  await chooseQuality("Original");
  await waitUntil(
    `document.querySelector('[data-lite-video-empty]')?.textContent.includes('Refresh to retry')`,
  );
  expect(catalogRequests).toBe(2);
});

test("Lite gives a later rendition switch its own automatic retry", async () => {
  const video = "document.querySelector('video')";
  failNextQuality = "original";
  await chooseQuality("Original");
  await waitUntil(`${video}.readyState >= 2 && !${video}.currentSrc.includes('preview=')`);
  expect(catalogRequests).toBe(2);

  failNextQuality = "preview";
  await chooseQuality("Data saver");
  await waitUntil(`${video}.readyState >= 2 && ${video}.currentSrc.includes('preview=4')`);
  expect(catalogRequests).toBe(3);
});

test("Lite keeps the working rendition when a superseded quality recovery fails", async () => {
  const video = "document.querySelector('video')";
  const refresh = { started: Promise.withResolvers(), reply: Promise.withResolvers() };
  holdCatalog = refresh;
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.fetch = async (input, ...options) => {
      try {
        return await original(input, ...options);
      } finally {
        if (input === "/api/compare-videos") window.catalogRefreshSettled = true;
      }
    };
  })()`);
  try {
    failNextQuality = "original";
    await chooseQuality("Original");
    await refresh.started.promise;
    await waitUntil(`document.querySelector('[data-lite-video-status]')?.textContent === "Buffering…"`);
    await chooseQuality("Data saver");
    await waitUntil(`${video}.readyState >= 2 && ${video}.currentSrc.includes('preview=')`);
  } finally {
    refresh.reply.resolve(new Response(null, { status: 503 }));
  }
  await waitUntil("window.catalogRefreshSettled");
  await page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");
  expect(await page.evaluate(`${video}.currentSrc`)).toContain("preview=");
  expect(await page.evaluate('Boolean(document.querySelector("[data-lite-video-empty]"))')).toBe(false);
});

test("Lite scrubbing responds only to the pointer that started the drag", async () => {
  const slider = "document.querySelector('[data-lite-playhead]')";
  const pointer = (type, pointerId, fraction) =>
    page.evaluate(`(() => {
      const track = ${slider};
      const rect = track.getBoundingClientRect();
      track.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, {
        bubbles: true, button: 0, pointerId: ${pointerId}, clientX: rect.left + rect.width * ${fraction},
      }));
    })()`);

  await pointer("pointerdown", 10, 0.25);
  await waitUntil(`Number(${slider}.getAttribute("aria-valuenow")) >= 0.7`);
  const before = await page.evaluate(`${slider}.getAttribute("aria-valuenow")`);
  await pointer("pointerdown", 11, 0.75);
  await pointer("pointermove", 11, 0.9);
  await pointer("pointerup", 11, 0.9);
  expect(await page.evaluate(`${slider}.getAttribute("aria-valuenow")`)).toBe(before);
  expect(await page.evaluate(`${slider}.hasAttribute("data-dragging")`)).toBe(true);

  await pointer("pointerup", 10, 0.25);
  expect(await page.evaluate(`${slider}.hasAttribute("data-dragging")`)).toBe(false);
});

test("Lite scrubbing sends each drag position to the video as soon as the last frame has landed", async () => {
  const seekedAtOnce = await page.evaluate(`(async () => {
    const track = document.querySelector('[data-lite-playhead]');
    const video = document.querySelector('video');
    const rect = track.getBoundingClientRect();
    const pointer = (type, fraction) => track.dispatchEvent(new PointerEvent(type, {
      bubbles: true, button: 0, pointerId: 21, clientX: rect.left + rect.width * fraction,
    }));
    const landed = () => new Promise((done) => {
      video.addEventListener("seeked", done, { once: true });
      setTimeout(done, 3000);
    });
    let next = landed();
    pointer("pointerdown", 0.2);
    await next;
    const results = [];
    for (const fraction of [0.4, 0.6, 0.8]) {
      const before = video.currentTime;
      next = landed();
      pointer("pointermove", fraction);
      results.push(video.currentTime !== before);
      await next;
    }
    pointer("pointerup", 0.8);
    return results;
  })()`);
  expect(seekedAtOnce).toEqual([true, true, true]);
});

test("Lite remembers the chosen quality across videos and page reloads", async () => {
  const video = (path) => `document.querySelector('video[data-video-path="${path}"]')`;
  await chooseQuality("Original");
  await waitUntil(
    `${video(compareClip)}?.readyState >= 2 && !${video(compareClip)}.currentSrc.includes('preview=')`,
  );

  await page.click('[aria-label="Choose video"]');
  await page.click('[role="menuitemradio"][aria-label="draft.mp4"]');
  await waitUntil(`${video(draft)}?.readyState >= 2`);
  expect(await page.evaluate(`${video(draft)}.currentSrc`)).not.toContain("preview=");

  await page.navigate(server.url.href);
  await waitUntil("document.querySelector('video')?.readyState >= 2");
  expect(await page.evaluate("document.querySelector('video').currentSrc")).not.toContain(
    "preview=",
  );
});

test("Lite exposes three main videos and can select any other video from the collapsed group", async () => {
  const picker = '[aria-label="Choose video"]';
  const more = '[data-slot="dropdown-menu-sub-trigger"]';
  const submenu = "document.querySelector('[data-slot=\"dropdown-menu-sub-content\"][data-open]')";
  await page.click(picker);
  await waitUntil(`document.querySelector('[role="menu"][data-open]')`);
  expect(
    await page.evaluate(
      `[...document.querySelectorAll('[role="menuitemradio"]')].map((item) => item.getAttribute('aria-label'))`,
    ),
  ).toEqual(["ref_vs_draft.mp4", "draft.mp4", "ref.mp4"]);
  expect(await page.evaluate(`document.querySelector('${more}').textContent`)).toContain(
    "Other versions and test clips",
  );
  await page.evaluate(`document.querySelector('${more}').focus()`);
  await page.press("ArrowRight");
  await waitUntil(submenu);
  expect(
    await page.evaluate(
      `[...(${submenu}).querySelectorAll('[role="menuitemradio"]')].map((item) => item.getAttribute('aria-label'))`,
    ),
  ).toEqual([
    "ref_vs_draft_0-2.mp4",
    "ref_vs_draft_video.mp4",
    "draft_video.mp4",
    "span_0-3.mp4",
    "ref-source.mp4",
  ]);
  await page.click('[role="menuitemradio"][aria-label="span_0-3.mp4"]');
  await waitUntil(
    `document.querySelector('video[data-video-path="${span}"]') && !document.querySelector('[role="menu"][data-open]')`,
  );
  expect(await page.evaluate(`document.querySelector('${picker}').textContent`)).toContain(
    "span_0-3.mp4",
  );
});

test("Lite can show the newest note first across statuses or within a status tab", async () => {
  const displayed = () =>
    page.evaluate(
      `[...document.querySelectorAll('[aria-label="Notes"] article[data-note]')].map(card => card.dataset.note)`,
    );
  const selectSort = async (label) => {
    await page.click('button[aria-label^="Sort notes"]');
    const item = `[...document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
    await waitUntil(item);
    await page.evaluate(`${item}.click()`);
    await waitUntil(`!document.querySelector('[role="menu"][data-open]')`);
  };

  await waitUntil(`document.querySelector('article[data-note="older"]')`);
  expect(
    await page.evaluate(`Boolean(document.querySelector('button[aria-label="Sort notes: Oldest first"]'))`),
  ).toBe(true);
  expect(await displayed()).toEqual([note.id, "older", "newer"]);
  await selectSort("Newest first");
  expect(await displayed()).toEqual(["newer", "finished", note.id, "older"]);

  await page.click('[role="tab"][data-status-filter="open"]');
  expect(await displayed()).toEqual(["newer", "older"]);
  await selectSort("Oldest first");
  expect(await displayed()).toEqual(["older", "newer"]);

  await page.click('[role="tab"][data-status-filter="all"]');
  expect(await displayed()).toEqual([note.id, "older", "newer"]);
});

test("Lite review dots are opt-in and respect the video note overlay setting", async () => {
  const marker = 'document.querySelector("[data-lite-pins] .note-review-dot")';
  const card = `document.querySelector('article[data-note="${note.id}"]')`;
  const timeline = `document.querySelector('[aria-label="Playhead"] span[style*="--x"]')`;
  const menu = "document.querySelector('[role=\"menu\"][data-open]')";
  const option = (label) =>
    `Array.from(${menu}.querySelectorAll('[role="menuitemcheckbox"]')).find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
  const openMenu = async () => {
    if (!(await page.evaluate(`Boolean(${menu})`))) {
      await page.click('button[aria-label="Note overlays"]');
      await waitUntil(menu);
    }
  };
  const switchOption = async (label) => {
    await openMenu();
    await page.evaluate(`${option(label)}.click()`);
    if (await page.evaluate(`Boolean(${menu})`)) await page.press("Escape");
  };
  await waitUntil(`${card} && ${timeline}`);
  expect(await page.evaluate(`Boolean(${marker})`)).toBe(false);
  await openMenu();
  expect(
    await page.evaluate(`${option("Review dots on video")}.getAttribute("aria-checked")`),
  ).toBe("false");
  await switchOption("Review dots on video");
  await waitUntil(marker);

  await page.navigate(server.url.href);
  await waitUntil(
    `${marker} && ${card} && ${timeline} && document.querySelector('video')?.readyState >= 2`,
  );
  await switchOption("Notes on video");
  await waitUntil(`!${marker}`);
  expect(await page.evaluate(`Boolean(${card} && ${timeline})`)).toBe(true);

  await page.navigate(server.url.href);
  await waitUntil(`${card} && ${timeline} && document.querySelector('video')?.readyState >= 2`);
  expect(await page.evaluate(`Boolean(${marker})`)).toBe(false);
  await page.click("[data-lite-ink]");
  await waitUntil(
    `document.querySelector('[data-lite-pinned-compose]') && document.querySelector('[data-lite-pins] .pin:not(.saved)')`,
  );
  await page.press("Escape");
  await switchOption("Notes on video");
  await waitUntil(marker);
  await switchOption("Review dots on video");
  await waitUntil(`!${marker}`);
});
