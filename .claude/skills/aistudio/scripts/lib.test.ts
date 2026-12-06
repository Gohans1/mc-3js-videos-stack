import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  chipNameClashes,
  currentTab,
  detectPossibleTruncation,
  mergeTabEntry,
  offscreen,
  parseTokenCount,
  planUploads,
  reachedNavigationTarget,
  resumeVideoVerificationArgs,
  toSeconds,
  useTab,
  verifyDeliveredVideoTokens,
  verifyVideoChipTokens,
} from "./lib";
import { MAP, URLS } from "./page-map";
import { shouldMigrateChromeDesktop } from "./win32";

test("the Run/Stop accessible button name tolerates keyboard badges and spacing", () => {
  const [candidate] = MAP.runButton.candidates;
  if (
    !candidate ||
    !("role" in candidate) ||
    candidate.role !== "button" ||
    typeof candidate.name !== "object"
  )
    throw new Error("Expected the first Run/Stop locator to use the button's accessible name");
  const matches = new RegExp(candidate.name.re, candidate.name.flags);
  const shortcuts: Record<string, string[]> = {
    Run: [
      "Ctrl + Enter",
      "⌘ + Return",
      "Cmd + Return",
      "Meta Enter",
      "Alt + Enter",
      "Shift + Enter",
      "Enter",
      "Return",
      "keyboard_return",
    ],
    Stop: ["Esc", "Ctrl + Enter", "⌘ + Return", "Cmd + Return", "Meta Enter", "keyboard_return"],
  };
  for (const [state, labels] of Object.entries(shortcuts)) {
    expect(state).toMatch(matches);
    for (const sp of [" ", "  ", "\u00a0"]) {
      for (const label of labels) expect(`${state}${sp}${label}`).toMatch(matches);
    }
  }
  for (const other of [
    "Run settings",
    "Run again",
    "Stop recording",
    "Rerun",
    "Stop sharing",
    "Ask AI",
  ])
    expect(other).not.toMatch(matches);
});

test("toSeconds parses AI Studio clip durations and rejects invalid strings", () => {
  expect(toSeconds("2s")).toBe(2);
  expect(toSeconds("0m2s")).toBe(2);
  expect(toSeconds("1m30s")).toBe(90);
  expect(toSeconds("1h2m3s")).toBe(3723);
  expect(toSeconds("1.5s")).toBe(1.5);
  expect(toSeconds("2m")).toBe(120);
  expect(toSeconds("")).toBeNaN();
  expect(toSeconds("1m30")).toBeNaN();
});

test("detectPossibleTruncation flags mid-table, unclosed fence/bold, and trailing mid-clause cuts without false positives", () => {
  expect(detectPossibleTruncation("| Blocker | 00:30.167–00:32.367 (f905–f971) |")).toBeNull();
  expect(detectPossibleTruncation("| Blocker | 00:30.167–00:32.367 (f905–f971)")).toBe(
    "incomplete trailing markdown table row",
  );
  expect(detectPossibleTruncation("```ts\nconst x = 1;")).toBe("unclosed fenced code block");
  expect(detectPossibleTruncation("```ts\nconst x = 1;\n```")).toBeNull();
  expect(detectPossibleTruncation("Summary: **incomplete bold")).toBe(
    "unclosed bold span on final line",
  );
  expect(detectPossibleTruncation("Summary: **done** and `**code**`")).toBeNull();
  expect(detectPossibleTruncation("First, check the framing,")).toBe(
    "ends mid-clause with trailing punctuation",
  );
  expect(detectPossibleTruncation("## Verdict\nAll checks pass.")).toBeNull();
});

test("shouldMigrateChromeDesktop isolates Default-desktop Chrome without stealing peer sessions", () => {
  const base = {
    livePid: 100,
    recordedPid: 100,
    recordedDesktop: "Default",
    currentDesktop: "exebox-ABC",
    show: false,
    hasVisibleOnCurrentDesktop: false,
  };
  expect(shouldMigrateChromeDesktop(base)).toBe(true);
  expect(shouldMigrateChromeDesktop({ ...base, recordedPid: undefined })).toBe(false);
  expect(shouldMigrateChromeDesktop({ ...base, recordedPid: 99 })).toBe(false);
  expect(shouldMigrateChromeDesktop({ ...base, recordedDesktop: "exebox-PEER" })).toBe(false);
  expect(
    shouldMigrateChromeDesktop({
      ...base,
      recordedDesktop: "exebox-ABC",
      currentDesktop: "Default",
      show: true,
    }),
  ).toBe(true);
  expect(
    shouldMigrateChromeDesktop({
      ...base,
      currentDesktop: "Default",
      hasVisibleOnCurrentDesktop: true,
    }),
  ).toBe(false);
});

test("parseTokenCount parses integers, fractions, and k/M suffixes while rejecting invalid inputs", () => {
  expect(parseTokenCount("13,971 tokens")).toBe(13_971);
  expect(parseTokenCount("38,182 / 1,048,576 tokens")).toBe(38_182);
  expect(parseTokenCount("215.4k tokens")).toBe(215_400);
  expect(parseTokenCount("1.25M")).toBe(1_250_000);
  expect(parseTokenCount("Tokens: 9.5k IN | 4.4k OUT")).toBe(9_500);
  expect(parseTokenCount("Tokens: 4.4k OUT")).toBeNull();
  expect(parseTokenCount(",")).toBeNull();
  expect(parseTokenCount("-5")).toBeNull();
  expect(parseTokenCount("Agentic")).toBeNull();
});

test("verifyVideoChipTokens and resumeVideoVerificationArgs enforce fps-scaled chip floors", () => {
  const clip = { durationSec: 215.433, sourceFps: 30 };
  const request = { start: 105, end: 215, fps: 24, media: "High" };
  expect(verifyVideoChipTokens(34_841, clip, request).reason).toMatch(/34,841.*332,640/);
  expect(verifyVideoChipTokens(705_153, clip, request)).toEqual({ floor: 332_640, reason: null });
  expect(verifyVideoChipTokens(34_841, { ...clip, sourceFps: 2 }, request).reason).toBeNull();
  expect(
    resumeVideoVerificationArgs(200_000, 45_000, { lastTurnInTokens: null, topTokens: 70_000 }),
  ).toBe(" --min-in-tokens 90000 --previous-tokens none,70000");
});

test("verifyDeliveredVideoTokens enforces 45% silent-downgrade floor, missing counts, and follow-up baselines", () => {
  const base = { requestedFps: 24, requestedMedia: "High", hasNonAgenticVideos: true };
  const cases = [
    { expectedVideoTokens: 209_131, actualInTokens: 9_500, topTokens: 38_182, ok: false },
    { expectedVideoTokens: 200_000, actualInTokens: null, topTokens: 38_000, ok: false },
    { expectedVideoTokens: 10_000, actualInTokens: 4_499, topTokens: 4_600, ok: false },
    { expectedVideoTokens: 10_000, actualInTokens: 4_500, topTokens: 4_600, ok: true },
    { expectedVideoTokens: 0, actualInTokens: 9_500, topTokens: 10_000, ok: false },
    {
      expectedVideoTokens: 10_000,
      actualInTokens: 7_500,
      topTokens: 8_000,
      minDeliveredTokens: 8_000,
      ok: false,
    },
    {
      expectedVideoTokens: 200_000,
      actualInTokens: 109_500,
      topTokens: 115_000,
      baselineInTokens: 100_000,
      baselineTopTokens: 105_000,
      ok: false,
    },
    {
      expectedVideoTokens: 200_000,
      actualInTokens: 302_000,
      topTokens: 310_000,
      baselineInTokens: 100_000,
      baselineTopTokens: 105_000,
      ok: true,
    },
    {
      expectedVideoTokens: 200_000,
      actualInTokens: 209_500,
      topTokens: 215_000,
      baselineInTokens: null,
      baselineTopTokens: null,
      requireBaseline: true,
      ok: false,
    },
    {
      expectedVideoTokens: 200_000,
      actualInTokens: 300_000,
      topTokens: 305_000,
      baselineInTokens: null,
      baselineTopTokens: 100_000,
      requireBaseline: true,
      ok: true,
    },
  ];
  for (const c of cases) {
    const { ok, ...opts } = c;
    expect(verifyDeliveredVideoTokens({ ...base, ...opts }).ok).toBe(ok);
  }
});

test("planUploads and chipNameClashes separate batch vs serial uploads and catch substring chip collisions", () => {
  expect(planUploads(["b.png", "clip.mp4", "a.png"], false)).toEqual({
    batch: [],
    serial: ["b.png", "clip.mp4", "a.png"],
  });
  expect(planUploads(["ref.mp4", "b.png", "ours.mp4", "a.jpg"], true)).toEqual({
    batch: ["b.png", "a.jpg"],
    serial: ["ref.mp4", "ours.mp4"],
  });
  expect(chipNameClashes(["a.jpg", "x a.jpg", "b.jpg"])).toEqual([["a.jpg", "x a.jpg"]]);
  expect(chipNameClashes(["p01.jpg", "p011.jpg", "xa.jpg", "a.jpg"])).toEqual([]);
});

test("ask.ts and studio.ts reject invalid pre-browser CLI flags with exit 2", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ask-cli-guards-"));
  try {
    const clip = join(dir, "clip.mp4");
    const a = join(dir, "a.jpg");
    const xa = join(dir, "x a.jpg");
    const list = join(dir, "list.txt");
    writeFileSync(clip, new Uint8Array(20_000));
    writeFileSync(a, "x");
    writeFileSync(xa, "x");
    writeFileSync(list, `${a}\r\n\r\n${join(dir, "gone.jpg")}\n`);

    const askScript = resolve(import.meta.dir, "ask.ts");
    const studioScript = resolve(import.meta.dir, "studio.ts");
    const cases: Array<{ args: string[]; needle: string }> = [
      { args: [askScript, "--collect", "--min-in-tokens=0"], needle: "positive integer" },
      { args: [askScript, "--batch", clip, "hi"], needle: "at least one non-video file" },
      {
        args: [askScript, "--batch", a, xa, "hi"],
        needle: '"a.jpg" also appears inside "x a.jpg"',
      },
      {
        args: [askScript, "--batch", "--files-from", list, "hi"],
        needle: `file not found: ${join(dir, "gone.jpg")}`,
      },
      {
        args: [studioScript, "chrome", "--show", "--keepalive"],
        needle: "--show and --keepalive cannot be combined",
      },
    ];

    const results = await Promise.all(
      cases.map(async (c) => {
        const proc = Bun.spawn(["bun", ...c.args], { stdout: "pipe", stderr: "pipe" });
        const [exitCode, stderr] = await Promise.all([
          proc.exited,
          new Response(proc.stderr).text(),
        ]);
        return { ...c, exitCode, stderr };
      }),
    );
    for (const r of results) {
      expect(r.exitCode, r.args.join(" ")).toBe(2);
      expect(r.stderr).toContain(r.needle);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("offscreen wraps high slot numbers into 2D columns below Win32's 32767 limit", () => {
  for (let slot = 0; slot < 60; slot++) {
    const pos = offscreen(slot);
    expect(pos.left).toBeLessThanOrEqual(-10_000);
    expect(pos.top).toBeGreaterThanOrEqual(0);
    expect(pos.top).toBeLessThan(15_000);
  }
  const coords = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(offscreen(i))));
  expect(coords.size).toBe(40);
});

test("useTab normalizes case and mergeTabEntry preserves concurrent peer tabs", () => {
  const prev = currentTab();
  try {
    useTab("Sky-BD-A");
    expect(currentTab()).toBe("sky-bd-a");
  } finally {
    useTab(prev);
  }
  const merged = mergeTabEntry(
    { "peer-tab": { id: "new-concurrent-id", slot: 1 }, dead: { id: "gone", slot: 2 } },
    "my-tab",
    { id: "my-id", slot: 0 },
  );
  expect(merged["peer-tab"]).toEqual({ id: "new-concurrent-id", slot: 1 });
  expect(merged["my-tab"]).toEqual({ id: "my-id", slot: 0 });
});

test("reachedNavigationTarget refuses stale AI Studio pages and accepts exact destinations", () => {
  const chatA = URLS.chat("1abcdefghij");
  const chatB = URLS.chat("2klmnopqrst");
  const newPro = URLS.newChat("gemini-3.1-pro-preview");
  const newHyd = URLS.newChat("gemini-4-hydrogen");

  expect(reachedNavigationTarget(URLS.library, newPro)).toBe(false);
  expect(reachedNavigationTarget(chatA, newPro)).toBe(false);
  expect(reachedNavigationTarget(chatA, chatB)).toBe(false);
  expect(reachedNavigationTarget(newHyd, newPro)).toBe(false);
  expect(reachedNavigationTarget("https://accounts.google.com/v3/signin", newPro)).toBe(false);
  expect(reachedNavigationTarget(URLS.library, URLS.library)).toBe(true);
  expect(reachedNavigationTarget(`${chatB}?foo=1`, chatB)).toBe(true);
  expect(reachedNavigationTarget(newPro, newPro)).toBe(true);
  expect(reachedNavigationTarget("https://aistudio.google.com/prompts/new_chat", newPro)).toBe(
    true,
  );
});
