import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { writeRenderEvidence } from "../src/video.mjs";

const RENDER_SCRIPT = join(import.meta.dir, "..", "render.mjs");
const CHROME = [
  process.env.CHROME,
  join(import.meta.dir, "../../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe"),
].find((path) => path && existsSync(path));
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function film(
  spans: Record<string, "before" | "after">,
  {
    sources = {} as Record<string, string>,
    seconds = {} as Record<string, number>,
    end = 4 as number | null,
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "join-spans-"));
  dirs.push(dir);
  const edited = Date.now() / 1000 - 500;
  const put = (rel: string, text: string, at: number) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
    utimesSync(join(dir, rel), at, at);
  };
  put("package.json", JSON.stringify({ name: "join", "live-studio": { renderFps: 30 } }), edited);
  put("src/scene.ts", "export default () => {};\n", edited);
  if (end !== null) put("src/edit.json", JSON.stringify({ end }), edited);
  mkdirSync(join(dir, "renders"));
  for (const [name, drawn] of Object.entries(spans)) {
    const file = join(dir, "renders", name);
    const [from, to] = name.slice("span_".length, -".mp4".length).split("-").map(Number);
    const made = spawnSync(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", `color=s=${sources[name] ?? "64x64:r=30"}`, "-t", String(seconds[name] ?? to - from), file],
      { encoding: "utf8", timeout: 90_000 },
    );
    expect(made.status).toBe(0);
    const at = drawn === "before" ? edited - 500 : edited + 100;
    utimesSync(file, at, at);
  }
  return dir;
}

function join_(dir: string) {
  const res = spawnSync(process.execPath, [RENDER_SCRIPT, "clip", "--join-spans", "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 180_000,
  });
  return { ...res, joined: existsSync(join(dir, "renders", "draft_video.mp4")) };
}

describe("render --join-spans", () => {
  test("leaves out a span drawn before the film's last change and says so", () => {
    const res = join_(
      film({ "span_0-2.mp4": "after", "span_1-3.mp4": "before", "span_2-4.mp4": "after" }),
    );
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout).spans).toEqual(["renders/span_0-2.mp4", "renders/span_2-4.mp4"]);
    expect(res.stderr).toContain("span_1-3.mp4");
  }, 400_000);

  test("refuses current spans that overlap instead of playing a stretch twice", () => {
    const res = join_(
      film({ "span_0-2.mp4": "after", "span_1-3.mp4": "after", "span_2-4.mp4": "after" }),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_1-3.mp4");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses current spans that stop short of the film's end", () => {
    const res = join_(film({ "span_0-2.mp4": "after", "span_2-4.mp4": "before" }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_2-4.mp4");
    expect(res.stderr).toContain("2-4 s");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses a gap between two spans", () => {
    const res = join_(film({ "span_0-1.mp4": "after", "span_2-4.mp4": "after" }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("1-2 s");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses a span shorter than its name", () => {
    const res = join_(film({ "span_0-4.mp4": "after" }, { seconds: { "span_0-4.mp4": 1 } }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_0-4.mp4 holds 1 s");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("names the span an overlap is with, and the seconds", () => {
    const res = join_(
      film(
        { "span_0-1.2.mp4": "after", "span_0.4-0.6.mp4": "after", "span_1-2.mp4": "after" },
        { end: 2 },
      ),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_1-2.mp4 overlaps span_0-1.2.mp4 at 1-1.2 s");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses spans of different sizes", () => {
    const res = join_(
      film(
        { "span_0-2.mp4": "after", "span_2-4.mp4": "after" },
        { sources: { "span_2-4.mp4": "128x72:r=30" } },
      ),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_0-2.mp4");
    expect(res.stderr).toContain("128x72");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses a span drawn with flags the others were not", () => {
    const dir = film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" });
    writeRenderEvidence(join(dir, "renders", "span_2-4.mp4"), { drawnWith: "--hide sign" });
    const res = join_(dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--hide sign");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses spans of different frame rates", () => {
    const res = join_(
      film(
        { "span_0-2.mp4": "after", "span_2-4.mp4": "after" },
        { sources: { "span_2-4.mp4": "64x64:r=60" } },
      ),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("60 fps");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses a span that is not a readable video", () => {
    const dir = film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" });
    writeFileSync(join(dir, "renders", "span_2-4.mp4"), "cut short");
    const res = join_(dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_2-4.mp4 (unreadable)");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("refuses spans drawn with different --samples", () => {
    const dir = film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" });
    writeRenderEvidence(join(dir, "renders", "span_0-2.mp4"), { samples: 1 });
    writeRenderEvidence(join(dir, "renders", "span_2-4.mp4"), { samples: 8 });
    const res = join_(dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--samples");
    expect(res.stderr).toContain("span_2-4.mp4 (8)");
    expect(res.joined).toBe(false);
  }, 400_000);

  test("does not count a span without a record as another --samples", () => {
    const dir = film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" });
    writeRenderEvidence(join(dir, "renders", "span_2-4.mp4"), { samples: 8 });
    expect(join_(dir).status).toBe(0);
  }, 400_000);

  test.each([
    ["every span is old", { "span_0-2.mp4": "before", "span_2-4.mp4": "before" }],
    ["the last span is old", { "span_0-2.mp4": "after", "span_2-4.mp4": "before" }],
  ] as const)("refuses without edit.json when %s", (_, spans) => {
    const res = join_(film(spans, { end: null }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("nothing covers");
    expect(res.stderr).toContain("span_2-4.mp4");
    expect(res.joined).toBe(false);
  }, 400_000);
});

test.skipIf(!CHROME)(
  "a span records the flags and --samples it was drawn with",
  () => {
    const dir = film({}, { end: 0.2 });
    writeFileSync(join(dir, "src/edit.ts"), "export const EDIT = { end: 0.2 };\n");
    writeFileSync(
      join(dir, "src/scene.ts"),
      "export const DURATION = 0.2; export const SHOTS_OUT = [{ t: 0 }]; export const buildScene = (canvas) => { const g = canvas.getContext('2d'); return () => g.fillRect(0, 0, 8, 8); };\n",
    );
    const res = spawnSync(
      process.execPath,
      [RENDER_SCRIPT, "clip", "--span", "0,0.2", "--hide", "sign", "--samples", "2"],
      {
        cwd: dir,
        encoding: "utf8",
        timeout: 300_000,
        env: { ...process.env, CHROME, LIVE_CHROME_SWIFTSHADER: "1" },
      },
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
    const record = JSON.parse(
      readFileSync(join(dir, "renders", "span_0-0.2.mp4.review.json"), "utf8"),
    );
    expect(record).toMatchObject({ drawnWith: "--hide sign", samples: 2 });
  },
  400_000,
);
