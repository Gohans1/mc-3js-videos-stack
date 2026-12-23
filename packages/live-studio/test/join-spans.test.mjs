import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { STUDIO } from "../src/film.mjs";
import { concatSpans, redrawsFor, spanCover } from "../src/join-spans.mjs";
import { countFrames } from "../src/patch-draft.mjs";
import { staleVideo } from "../src/stale.mjs";
import { readRenderEvidence, writeRenderEvidence } from "../src/video.mjs";
import { chrome, colorAt, COLOR_SCENE, filmDir, renderIn } from "./helpers/render-film.mjs";

const small = "1920x1080";
const big = "2560x1440";

const colorClip = (file, seconds, { size = "64x64", color = "red", preset = "ultrafast" } = {}) => {
  const made = spawnSync(
    "ffmpeg",
    [
      "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=${size}:r=30:d=${seconds}`, "-preset", preset,
      "-pix_fmt", "yuv420p", file,
    ],
    { timeout: 60_000 },
  );
  assert.equal(made.status, 0, String(made.stderr));
};

const spanFilm = (t, oldestFirst, { what = "final", end } = {}) => {
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const last = Math.max(...oldestFirst.map(([name]) => Number(name.split("-")[1])));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify(end === null ? {} : { end: end ?? last }));
  const folder = what === "final" ? "renders/final_spans" : "renders";
  mkdirSync(join(dir, folder), { recursive: true });
  for (const [name, size = big, samples = 8, { color, ...evidence } = {}] of oldestFirst) {
    const file = join(dir, folder, `span_${name}.mp4`);
    const [from, to] = name.split("-").map(Number);
    colorClip(file, to - from, { size, color });
    writeRenderEvidence(file, { samples, ...evidence });
  }
  const run = (...flags) => renderIn(dir)(what, ...flags, "--join-spans");
  const joinSpans = (...flags) => {
    const out = run(...flags);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    return out.stdout;
  };
  const report = () => {
    const out = run("--json");
    assert.equal(out.status, 0, out.stdout + out.stderr);
    return { ...JSON.parse(out.stdout), said: out.stderr };
  };
  const video = join(dir, `renders/${what === "final" ? "final" : "draft"}_video.mp4`);
  return { dir, run, joinSpans, report, video };
};

const commandsIn = (text) => text.split("\n").filter((line) => line.startsWith("bun run render "));
const spanRender = (flags, span, what = "final") => `bun run render ${what}${flags} --span ${span}`;
const rejoin = (flags, what = "final") => `bun run render ${what}${flags} --join-spans`;

const span = (name, made) => {
  const [start, end] = name.split("-").map(Number);
  return { name, start, end, made };
};

test("newer spans replace an older one only when no second is lost", () => {
  const cases = [
    { spans: ["0-3", "0-2", "2-3"], used: ["0-2 60", "2-3 30"], leftOut: ["0-3 replaced"] },
    { spans: ["0-3", "1-2"], used: ["0-3 90"], leftOut: ["1-2 inside"] },
    { spans: ["0-3", "0-1"], used: ["0-3 90"], leftOut: ["0-1 inside"] },
    { spans: ["0-3", "2-3"], used: ["0-3 60", "2-3 30"], leftOut: [] },
    { spans: ["0-2", "1-3"], used: ["0-2 30", "1-3 60"], leftOut: [] },
    { spans: ["1-3", "0-2"], used: ["0-2 30", "1-3 60"], leftOut: [], overruled: ["1-3 by 0-2"] },
    { spans: ["1-2", "0-3"], used: ["0-3 90"], leftOut: ["1-2 replaced"] },
  ];
  for (const { spans, used, leftOut, overruled = [] } of cases) {
    const cover = spanCover(spans.map(span), 30, 90);
    assert.deepEqual(cover.overruled.map((s) => `${s.name} by ${s.by.name}`), overruled, `${spans}`);
    assert.deepEqual(cover.used.map((s) => `${s.name} ${s.frames}`), used, `${spans}`);
    assert.deepEqual(cover.leftOut.map((s) => `${s.name} ${s.why}`), leftOut, `${spans}`);
    assert.deepEqual(cover.missing, [], `${spans}`);
  }
});

test("a span that would be cut by an older one names the redraws that make the newest drawing win", () => {
  const cases = [
    { spans: ["0-2", "2-4", "1-3"], overruled: ["2-4 by 1-3"], first: [], redraw: [[3, 4]] },
    { spans: ["2-5", "1-4", "0-3"], overruled: ["1-4 by 0-3", "2-5 by 1-4"], first: [], redraw: [[3, 4], [4, 5]] },
    { spans: ["0-2", "1-3"], overruled: [], first: [[0, 2]], redraw: [[0, 2], [2, 3]] },
    { spans: ["0-4", "1-2"], overruled: [], first: [], redraw: [[0, 4]] },
  ];
  for (const { spans, overruled, first, redraw } of cases) {
    const cover = spanCover(spans.map(span), 30, 150);
    assert.deepEqual(cover.overruled.map((s) => `${s.name} by ${s.by.name}`), overruled, `${spans}`);
    assert.deepEqual(redrawsFor(spans.map(span), 30, 150, first), redraw, `${spans}`);
  }
});

test("a span with B-frames is not cut: the error names the redraw", (t) => {
  const dir = filmDir(t);
  const path = join(dir, "span_0-2.mp4");
  colorClip(path, 2, { preset: "medium" });
  const part = { name: "span_0-2.mp4", path, start: 0, end: 2, frames: 30, cut: true };

  assert.throws(() => concatSpans([part], join(dir, "out.mp4")), /B-frames.*--span 0,2/);
  assert.equal(existsSync(join(dir, "out.mp4")), false);
});

test("a final joined from spans redraws what is off or missing, at the same flags", (t) => {
  const cases = [
    { flags: ["--samples", "8"], spans: [["0-1", big, 1], ["1-2", big, 1], ["2-3", big, 8]], redraw: ["0,1", "1,2"], printed: " --samples 8" },
    { flags: [], spans: [["0-1", big, 1], ["1-2", big, 1], ["2-3", big, 1]], redraw: ["0,1", "1,2", "2,3"], printed: "" },
    { flags: [], spans: [["0-1", small], ["1-2"], ["2-3", small]], redraw: ["0,1", "2,3"], printed: "" },
    { flags: ["--res", "1080"], spans: [["0-1", small, 1], ["1-2", small], ["2-3", "1280x720"]], redraw: ["0,1", "2,3"], printed: " --res 1080" },
    { flags: [], spans: [["0-1"], ["2-3"]], redraw: ["1,2"], printed: "" },
    { flags: [], spans: [["1-2"], ["2-3"]], redraw: ["0,1"], printed: "" },
    { flags: [], spans: [["0-1"], ["1-2"]], end: 3, redraw: ["2,3"], printed: "" },
    { flags: ["--accept-pops"], spans: [["0-1"], ["1-2", big, 1]], redraw: ["1,2"], printed: " --accept-pops" },
  ];
  for (const { flags, spans, end, redraw, printed } of cases) {
    const film = spanFilm(t, spans, { end });
    const out = film.joinSpans(...flags);
    const expected = [...redraw.map((span) => spanRender(printed, span)), rejoin(printed)];
    assert.deepEqual(commandsIn(out), expected, out);
    assert.ok(staleVideo(film.dir, film.video)?.message.includes(expected.join("\n")));
  }
});

test("a newer span inside a longer one keeps the join from ready until the long one is drawn again", (t) => {
  for (const what of ["clip", "final"]) {
    const film = spanFilm(t, [["0-3"], ["1-2"]], { what });

    const report = film.report();

    assert.equal(countFrames(film.video), 90);
    assert.equal(report.ready, false, report.said);
    assert.deepEqual(report.leftOut.map((s) => s.file.split("/").at(-1)), ["span_1-2.mp4"]);
    assert.equal(report.next, [spanRender("", "0,3", what), rejoin("", what)].join("\n"));
  }
});

test("a join never shows older frames over a newer drawing", (t) => {
  const film = spanFilm(t, [["1-3", big, 8, { color: "lime" }], ["0-2"]]);
  writeFileSync(film.video, "kept");

  const report = film.report();

  assert.equal(readFileSync(film.video, "utf8"), "kept");
  assert.deepEqual([report.ready, report.output], [false, null]);
  assert.equal(report.next, [spanRender("", "2,3"), rejoin("")].join("\n"));
  assert.match(report.said, /span_0-2\.mp4 is newer than span_1-3\.mp4/);

  const redrawn = join(film.dir, "renders/final_spans/span_2-3.mp4");
  colorClip(redrawn, 1, { size: big, color: "lime" });
  writeRenderEvidence(redrawn, { samples: 8 });
  const done = film.report();

  assert.equal(done.ready, true, done.said);
  assert.deepEqual([colorAt(film.video, 1.5), colorAt(film.video, 2.5)], ["red", "green"]);
});

test("a span that runs into the next is cut on the frame the next starts", (t) => {
  const film = spanFilm(t, [["0-2"], ["1-3", big, 8, { color: "lime" }]]);

  film.joinSpans();

  assert.equal(countFrames(film.video), 90);
  assert.equal(colorAt(film.video, 0.9), "red");
  assert.equal(colorAt(film.video, 1.1), "green");
});

test("a join that would leave seconds undrawn keeps the video that is there", (t) => {
  for (const what of ["clip", "final"]) {
    const film = spanFilm(t, [["0-1"], ["2-3"]], { what });
    writeFileSync(film.video, "kept");

    const report = film.report();

    assert.equal(readFileSync(film.video, "utf8"), "kept");
    assert.deepEqual([report.ready, report.output, report.missing], [false, null, ["1-2"]]);
    assert.equal(report.next, [spanRender("", "1,2", what), rejoin("", what)].join("\n"));
  }
});

test("a draft with a gap and no video yet is written, not ready, and the stale check repeats it", (t) => {
  const film = spanFilm(t, [["0-1"], ["2-3"]], { what: "clip" });

  const report = film.report();

  assert.equal(countFrames(film.video), 60);
  assert.deepEqual([report.ready, report.missing], [false, ["1-2"]]);
  const stale = staleVideo(film.dir, film.video)?.message ?? "fresh";
  assert.match(stale, /heard 1-2 s/);
  assert.ok(stale.includes(report.next), stale);
});

test("a span past the film's end is left out, and when every span is the error says why", (t) => {
  const film = spanFilm(t, [["0-1"], ["1-2"]], { what: "clip", end: 1 });

  const report = film.report();

  assert.equal(countFrames(film.video), 30);
  assert.match(report.leftOut[0].why, /past the film's end/);
  rmSync(join(film.dir, "renders/span_0-1.mp4"));
  const none = film.run();
  assert.equal(none.status, 1, none.stdout);
  assert.match(none.stderr, /span_1-2\.mp4.*past the film's end/s);
});

test("a span drawn with something hidden is left out of the join", (t) => {
  const film = spanFilm(t, [["0-1", big, 8, { otherPicture: { hide: "cube" } }], ["1-2"]]);

  const report = film.report();

  assert.deepEqual([report.ready, report.missing], [false, ["0-1"]]);
  assert.match(report.leftOut[0].why, /--hide/);
});

test("a film whose end is not known is not reported ready", (t) => {
  const film = spanFilm(t, [["0-1"]], { end: null });

  const report = film.report();

  assert.equal(report.ready, false);
  assert.match(report.said, /edit\.json has no "end"/);
});

test("a join of spans reports ready, next and what is stale as JSON", (t) => {
  const film = spanFilm(t, [["0-1", big, 1]]);

  const report = film.report();

  assert.equal(report.ready, false);
  assert.equal(report.next, [spanRender("", "0,1"), rejoin("")].join("\n"));
  const later = Date.now() / 1000 + 60;
  utimesSync(join(film.dir, "src/scene.ts"), later, later);
  assert.deepEqual(film.report().stale, ["renders/final_spans/span_0-1.mp4"]);
});

test("spans older than the film are named at the join, and later by the stale check", (t) => {
  const film = spanFilm(t, [["0-1"], ["1-2"]]);
  assert.match(film.joinSpans(), /^next: bun run mix renders\/final_video\.mp4/m);
  const later = Date.now() / 1000 + 60;
  utimesSync(join(film.dir, "src/scene.ts"), later, later);
  const all = [spanRender("", "0,1"), spanRender("", "1,2"), rejoin("")];

  assert.ok(staleVideo(film.dir, film.video)?.message.includes(all.join("\n")));
  const out = film.joinSpans();
  assert.match(out, /⚠ span_0-1\.mp4, span_1-2\.mp4 were drawn before the film's last change/);
  assert.deepEqual(commandsIn(out), all);
});

test("a joined video records the oldest time its parts read the code", (t) => {
  const film = spanFilm(t, [["0-1", big, 8, { codeReadAt: 2000 }], ["1-2", big, 8, { codeReadAt: 1000 }]]);

  film.joinSpans();

  assert.equal(readRenderEvidence(film.video).codeReadAt, 1000);
});

test("a draft joined from spans is reported older than an edit made after they were drawn", (t) => {
  const film = spanFilm(t, [["0-1"], ["1-2"]], { what: "clip" });
  const hoursAgo = (file, hours) => {
    const at = Date.now() / 1000 - hours * 3600;
    utimesSync(file, at, at);
  };
  for (const name of ["span_0-1.mp4", "span_1-2.mp4"]) {
    rmSync(join(film.dir, "renders", `${name}.review.json`));
    hoursAgo(join(film.dir, "renders", name), 2);
  }
  hoursAgo(join(film.dir, "src/scene.ts"), 1);

  const out = film.joinSpans();

  assert.match(out, /⚠ span_0-1\.mp4, span_1-2\.mp4 were drawn before the film's last change/);
  assert.match(staleVideo(film.dir, film.video)?.message ?? "fresh", /older than src/);
});

test("running the commands a span join prints ends in a final that is ready", { timeout: 600_000 }, (t) => {
  if (!chrome) return t.skip("no headless Chrome (bun run setup:vault)");
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), COLOR_SCENE);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.4 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome, renderRes: 1080 } }));
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  writeFileSync(join(dir, "assets/public/color.txt"), "#00ff00");
  const render = (command) => {
    const run = renderIn(dir)(...command.split(" ").slice(3));
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  render("bun run render final --span 0,0.2");
  render("bun run render final --span 0.2,0.4 --hide cube");
  assert.deepEqual(commandsIn(render(rejoin(""))), [spanRender("", "0.2,0.4"), rejoin("")]);
  render("bun run render final --samples 1 --span 0,0.2");
  render("bun run render final --span 0.2,0.4");
  const video = join(dir, "renders/final_video.mp4");

  const commands = commandsIn(render(rejoin("")));

  assert.deepEqual(commands, [spanRender("", "0,0.2"), rejoin("")]);
  const last = commands.map(render).at(-1);
  assert.match(last, /^next: bun run mix renders\/final_video\.mp4/m);
  assert.equal(staleVideo(dir, video), null);
  assert.ok(readRenderEvidence(video).codeReadAt > 0);
});
