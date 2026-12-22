import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { writeRenderEvidence } from "../src/video.mjs";

const RENDER_SCRIPT = join(import.meta.dir, "..", "render.mjs");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function film(spans: Record<string, "before" | "after">, sizes: Record<string, string> = {}) {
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
  put("src/edit.json", JSON.stringify({ end: 4 }), edited);
  mkdirSync(join(dir, "renders"));
  for (const [name, drawn] of Object.entries(spans)) {
    const file = join(dir, "renders", name);
    const [from, to] = name.slice("span_".length, -".mp4".length).split("-").map(Number);
    const made = spawnSync(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", `color=s=${sizes[name] ?? "64x64"}:r=30`, "-t", String(to - from), file],
      { encoding: "utf8", timeout: 30_000 },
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
    timeout: 60_000,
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
  }, 90_000);

  test("refuses current spans that overlap instead of playing a stretch twice", () => {
    const res = join_(
      film({ "span_0-2.mp4": "after", "span_1-3.mp4": "after", "span_2-4.mp4": "after" }),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_1-3.mp4");
    expect(res.joined).toBe(false);
  }, 90_000);

  test("refuses current spans that stop short of the film's end", () => {
    const res = join_(film({ "span_0-2.mp4": "after", "span_2-4.mp4": "before" }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_2-4.mp4");
    expect(res.stderr).toContain("2-4 s");
    expect(res.joined).toBe(false);
  }, 90_000);

  test("refuses a gap between two spans", () => {
    const res = join_(film({ "span_0-1.mp4": "after", "span_2-4.mp4": "after" }));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("1-2 s");
    expect(res.joined).toBe(false);
  }, 90_000);

  test("refuses spans of different sizes", () => {
    const res = join_(
      film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" }, { "span_2-4.mp4": "128x72" }),
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("span_0-2.mp4");
    expect(res.stderr).toContain("128x72");
    expect(res.joined).toBe(false);
  }, 90_000);

  test("refuses a span drawn with flags the others were not", () => {
    const dir = film({ "span_0-2.mp4": "after", "span_2-4.mp4": "after" });
    writeRenderEvidence(join(dir, "renders", "span_2-4.mp4"), { drawnWith: "--hide sign" });
    const res = join_(dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--hide sign");
    expect(res.joined).toBe(false);
  }, 90_000);
});
