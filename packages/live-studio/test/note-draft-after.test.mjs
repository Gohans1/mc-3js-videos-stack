import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { writeRenderEvidence } from "../src/video.mjs";

const NOTE = fileURLToPath(new URL("../note.mjs", import.meta.url));
const NOTES = fileURLToPath(new URL("../notes.mjs", import.meta.url));
const DRAFT = "renders/draft_video.mp4";

const ffmpeg = (args) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 24 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};

const film = (t, notes) => {
  const claimedAt = new Date().toISOString();
  const dir = mkdtempSync(join(tmpdir(), "after-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ["notes", "renders", "src"]) mkdirSync(join(dir, sub));
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { ratio: "16:9" } }));
  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    notes
      .map((n) => ({ time: "", shot: 0, text: n.id, state: "fixing", claimedAt, ...n }))
      .map((n) => `${JSON.stringify(n)}\n`)
      .join(""),
  );
  return dir;
};

const drawDraft = (dir, codeReadAt = Date.now() + 1000) => {
  const source = ["red", "lime", "blue"].flatMap((color) => [
    "-f",
    "lavfi",
    "-i",
    `color=${color}:size=64x40:rate=30:duration=1`,
  ]);
  ffmpeg([...source, "-filter_complex", "concat=n=3", join(dir, DRAFT)]);
  writeRenderEvidence(join(dir, DRAFT), { cuts: [], codeReadAt });
};

const drawSpan = (dir, name, color, evidence) => {
  const file = join(dir, "renders", name);
  ffmpeg(["-f", "lavfi", "-i", `color=${color}:size=64x40:rate=30:duration=1`, file]);
  writeRenderEvidence(file, { cuts: [], ...evidence });
};

const done = (dir, ...args) =>
  spawnSync("bun", [NOTE, "done", ...args, "--rating", "8"], { cwd: dir, encoding: "utf8" });

const saved = (dir) =>
  readFileSync(join(dir, "notes/notes.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

const colourOf = (file) => [
  ...ffmpeg(["-i", file, "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]),
];
const heightOf = (file) =>
  spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=height", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  ).stdout.trim();

test("done without a proof flag keeps the draft's frame at the note's second, without the strip", (t) => {
  const dir = film(t, [{ id: "a", t: 1.5 }]);
  drawDraft(dir);
  const run = done(dir, "a");
  assert.equal(run.status, 0, run.stderr);
  const after = join(dir, saved(dir)[0].fixes[0].after);
  const [red, green, blue] = colourOf(after);
  assert.ok(green > 200 && red < 60 && blue < 60, `${[red, green, blue]}`);
  assert.equal(heightOf(after), "36");
  assert.ok(run.stdout.replaceAll("\\", "/").includes(after.replaceAll("\\", "/")), run.stdout);
  assert.match(run.stdout, /open it to check the fix/);
});

test("done refuses to take a picture that may not show the fix, and names the render to run", (t) => {
  const dir = film(t, [
    { id: "a", t: 1.5 },
    { id: "late", t: 9 },
    { id: "cam", t: 1, freeCam: true },
    { id: "open", t: 1, state: "open", claimedAt: undefined },
    { id: "end", t: 10 },
  ]);
  const refused = (args, why) => {
    const run = done(dir, ...args);
    assert.equal(run.status, 2, run.stdout);
    assert.match(run.stderr, why);
  };

  refused(["open"], /^claim this note first/);
  refused(["a"], /no renders\/draft_video\.mp4.*bun run render clip --span 0,4,/);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10 }));
  drawDraft(dir);
  refused(["late"], /ends before 9.*bun run render clip --span 7,10,/);
  refused(["cam"], /free camera.*--after/);
  refused(["end"], /ends before 10.*bun run render clip --span 8,10,/);
  refused(["a", "--t", "2"], /--after/);
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(dir, "src/scene.ts"), later, later);
  refused(["a"], /older than src\/scene\.ts.*bun run render clip/);
  writeRenderEvidence(join(dir, DRAFT), { cuts: [] });
  refused(["a"], /when its code was read.*bun run render clip/);
  assert.equal(saved(dir).some((n) => n.fixes), false);
});

test("done takes the frame from the newest current span when the draft is out of date", (t) => {
  const dir = film(t, [{ id: "a", t: 1.5 }]);
  const drawn = Date.now();
  drawDraft(dir, drawn);
  const edited = new Date(drawn + 60_000);
  utimesSync(join(dir, "src/scene.ts"), edited, edited);
  drawSpan(dir, "span_1-2.mp4", "red", { start: 1, codeReadAt: drawn + 120_000 });
  drawSpan(dir, "span_1-2.5.mp4", "blue", { start: 1, codeReadAt: drawn + 180_000 });
  drawSpan(dir, "span_0.5-2.mp4", "lime", {
    start: 0.5,
    codeReadAt: drawn + 240_000,
    otherPicture: { hide: "crowd" },
  });
  const run = done(dir, "a");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /from renders\/span_1-2\.5\.mp4/);
  const [red, green, blue] = colourOf(join(dir, saved(dir)[0].fixes[0].after));
  assert.ok(blue > 200 && red < 60 && green < 60, `${[red, green, blue]}`);
});

test("done asks for --no-after when only sound changed since the claim", (t) => {
  const claimedAt = Date.now() + 5000;
  const dir = film(t, [{ id: "a", t: 1.5, claimedAt: new Date(claimedAt).toISOString() }]);
  const after = new Date(claimedAt + 5000);
  const touch = (rel, body) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
    utimesSync(join(dir, rel), after, after);
  };
  touch("assets/public/sfx/door.wav", "");
  touch("src/timeline/audio.json", JSON.stringify({ sfx: [] }));
  const refused = done(dir, "a");
  assert.equal(refused.status, 2, refused.stdout);
  assert.match(refused.stderr, /door\.wav.*--no-after/);
  touch("src/scene.ts", "");
  assert.doesNotMatch(done(dir, "a").stderr, /door\.wav/);
});

test("the next line of a claimed note names the span to render, or how to close without one", (t) => {
  const next = (note, edit = JSON.stringify({ end: 10 })) => {
    const dir = film(t, [{ id: "a", ...note }]);
    writeFileSync(join(dir, "src/edit.json"), edit);
    const run = spawnSync("bun", [NOTES, "a", "--no-lessons"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.slice(run.stdout.indexOf("next:"));
  };
  assert.match(next({ t: 5 }), /bun run render clip --span 3,7, then bun run note done a /);
  assert.match(next({ t: 10 }), /bun run render clip --span 8,10, /);
  for (const note of [{ t: 12 }, { t: 5, freeCam: true }]) {
    const said = next(note);
    assert.match(said, /bun run note done a .*--after .*--no-after/);
    assert.doesNotMatch(said, /render clip/);
  }
  assert.match(next({ t: 5 }, '{"end": '), /bun run check.*src\/edit\.json is not valid JSON/);
});
