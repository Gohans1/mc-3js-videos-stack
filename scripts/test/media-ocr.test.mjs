import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { stripSubtitlePunctuation } from "../../packages/film-stage/src/titles-catalog.ts";

const SCRIPT = fileURLToPath(new URL("../media/ocr.py", import.meta.url));
const python = (args) => spawnSync("python", args, { encoding: "utf8", timeout: 15_000 });

test("frame_times, rotated crop_origin, and band_changes track exact displayed timestamps", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "media-ocr-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const coded = join(dir, "coded.mp4"),
    rotated = join(dir, "rotated.mp4"),
    caps = join(dir, "captions.mp4");
  for (const args of [
    ["-f", "lavfi", "-i", "color=red:s=160x90:d=0.2", "-pix_fmt", "yuv420p", coded],
    ["-display_rotation", "90", "-i", coded, "-c", "copy", rotated],
    [
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:s=160x284:d=3:r=30,drawbox=x=20:y=220:w=120:h=20:color=white:t=fill:enable='between(t,0.5,1.5)',drawbox=x=30:y=215:w=100:h=25:color=yellow:t=fill:enable='between(t,2,2.8)'",
      "-pix_fmt",
      "yuv420p",
      caps,
    ],
  ]) {
    assert.equal(spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { timeout: 15_000 }).status, 0);
  }
  const r = python([
    "-c",
    [
      "import runpy,sys,json; m=runpy.run_path(sys.argv[1])",
      "print(json.dumps({'t1':m['frame_times'](10,20,2,[],30),'t2':m['frame_times'](0,None,3,[12.5,1,12.5],30),'c0':m['crop_origin'](sys.argv[2],[0.5,0.75,0.5,0.25]),'cr':m['crop_origin'](sys.argv[3],[0.5,0.75,0.5,0.25]),'peaks':sorted(t for t,c in m['band_changes'](sys.argv[4],[0,0.7,1,0.2],0,3) if c>1)}))",
    ].join("\n"),
    SCRIPT,
    coded,
    rotated,
    caps,
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    t1: [12.5, 17.5],
    t2: [1, 12.5],
    c0: [80, 67],
    cr: [45, 120],
    peaks: [0.5, 1.533, 2, 2.833],
  });
});

const CAPTION_PY = `import runpy,sys,json
m=runpy.run_path(sys.argv[1])
box=lambda x,y,h=20:[[x,y],[x+40,y],[x+40,y+h],[x,y+h]]
w=lambda t,x=10,y=100,s=0.9,h=20:{"text":t,"score":s,"box":box(x,y,h)}
shown=lambda t:[w("made",60),w("He",10)] if t<0.5 else [w("madems",60),w("He",10)] if t<0.6 else [] if t<0.7 else [w("real",10,s=0.8),w("cookies",60,s=0.8)]
reads=[{"at":0.125,"text":shown(0.125)+[w("SALT",10,60,1,8)]},{"at":0.375,"text":[w("He mode",s=0.6)]},{"at":0.625,"text":shown(0.625)},{"at":0.875,"text":shown(0.875)}]
changes=[[0.4,1.0],[0.5,30.0],[0.6,2.0],[0.7,3.0],[0.8,25.0]]
stacked=[{"at":0.125,"text":[w("HE MADE",y=88),w("REAL COOKIES",y=112),w("@creator",y=1600)]},{"at":0.375,"text":[w("@creator",y=1600)]},{"at":0.625,"text":[w("second"),w("@creator",y=1600)]}]
print(json.dumps([m["captions_from"](reads,changes,0,1),m["captions_from"](reads,changes,0,1,lambda t:shown(t)),[c["text"] for c in m["captions_from"](stacked,[],0,1)]]))`;

test("captions_from aligns to frame changes, handles stacked lines, and filters static handles", () => {
  const r = python(["-c", CAPTION_PY, SCRIPT]);
  assert.equal(r.status, 0, r.stderr);
  const [byChange, byRead, stacked] = JSON.parse(r.stdout);
  assert.deepEqual(byChange, [
    { from: 0, to: 0.5, text: "He made", score: 0.9 },
    { from: 0.8, to: 1, text: "real cookies", score: 0.8 },
  ]);
  assert.deepEqual(byRead, [
    { from: 0, to: 0.6, text: "He made", score: 0.9 },
    { from: 0.7, to: 1, text: "real cookies", score: 0.8 },
  ]);
  assert.deepEqual(stacked, ["HE MADE REAL COOKIES", "second"]);
});

test("extract_span_frames aligns midpoint frames and snap_captions/write_text_timeline format presets", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "media-ocr-snap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const video = join(dir, "quad.mp4");
  const make = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=64x64:d=0.5:r=20",
      "-f",
      "lavfi",
      "-i",
      "color=c=lime:s=64x64:d=0.5:r=20",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=64x64:d=0.5:r=20",
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      video,
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(make.status, 0, make.stderr);
  const textOut = join(dir, "text-out.json");
  for (const bad of [
    [video, "--text-out", textOut],
    [video, "--captions", "--crop", "0,0.7,1,0.17", "--text-out", textOut, "--preset", ""],
    [video, "--captions", "--crop", "0,0.7,1,0.17", "--text-out", textOut, "--preset", "clean-caption"],
  ]) {
    assert.equal(python([SCRIPT, ...bad, "--dry-run"]).status, 2);
  }
  const r = python([
    "-c",
    [
      "import runpy,sys,json; from pathlib import Path; from PIL import Image",
      "def lbl(p): r,g,b=Image.open(p).convert('RGB').getpixel((32,32)); return 'red' if r>180 and g<80 else 'green' if g>180 and r<80 else 'blue'",
      "m=runpy.run_path(sys.argv[1]); d=Path(sys.argv[3]); d.mkdir(exist_ok=True)",
      "t=m['frame_times'](0.0,1.5,3,[],1.5); f=m['extract_span_frames'](Path(sys.argv[2]),d,0.0,1.5,t)",
      "caps=[{'from':0.04,'to':0.51,'text':'it was, really?!','score':0.99},{'from':0.54,'to':1.0,'text':'under -40C, 3.5m; a\\u0301-b\\u0301.','score':0.99},{'from':1.1,'to':1.4,'text':'...','score':0.99}]",
      "sn=m['close_caption_gaps'](m['snap_captions'](caps,30),0.07); p=d/'text.json'; m['write_text_timeline'](p,sn,'default')",
      "rejected=[]\nfor bp in ('','zack-d-films','clean-caption','custom-sub'):\n  try: m['write_text_timeline'](d/'bad.json',sn,bp)\n  except ValueError as err: rejected.append(str(err))",
      "print(json.dumps({'colors':[lbl(f[i]) for i in range(3)],'snapped':sn,'doc':json.loads(p.read_text()),'rejected':rejected}))",
    ].join("\n"),
    SCRIPT,
    video,
    join(dir, "out"),
  ]);
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout);
  assert.deepEqual(res.colors, ["red", "green", "blue"]);
  assert.equal(res.snapped[0].to, res.snapped[1].from);
  assert.equal(res.doc.preset, "default");
  assert.deepEqual(
    res.doc.items.map((it) => it.text),
    ["it was really", "under -40C 3.5m a\u0301-b\u0301"],
  );
  assert.equal(res.rejected.length, 4);
  for (const msg of res.rejected) assert.match(msg, /unsupported subtitle preset/);
});

test("OCR --resume reuses saved reads without re-running inference and rejects mismatched sampling or unsafe --text-out", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "media-ocr-resume-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "image.png");
  const image = "fixture for a previously decoded image";
  writeFileSync(source, image);
  const prior = join(dir, "prior");
  const out = join(dir, "new");
  mkdirSync(join(prior, "frames"), { recursive: true });
  const read = { sourceSecond: null, frame: "frames/frame-0000.png", text: [], secondsElapsed: 1 };
  const journal = Buffer.concat([Buffer.from(JSON.stringify(read) + "\n"), Buffer.from([0xe1])]);
  writeFileSync(join(prior, read.frame), image);
  writeFileSync(join(prior, "frames.jsonl"), journal);
  writeFileSync(
    join(prior, "result.json"),
    JSON.stringify({
      schemaVersion: 1,
      status: "partial",
      sourceSha256: createHash("sha256").update(image).digest("hex"),
      plan: { source, times: [null], language: null, config: null, scoreThreshold: null, crop: [0, 0.5, 1, 0.5] },
      backend: { name: "RapidOCR", version: "fixture", onnxruntime: "fixture", params: { "EngineConfig.onnxruntime.intra_op_num_threads": 2, "EngineConfig.onnxruntime.inter_op_num_threads": 2 } },
    }),
  );
  const stub = [
    "import importlib.metadata, os, runpy, sys",
    "from types import SimpleNamespace as NS",
    "importlib.metadata.version = lambda _: 'fixture'",
    "os.environ.pop('MC_MEDIA_MODELS_DIR', None)",
    "script, source, model_dir, prior, out = sys.argv[1:]",
    "sys.modules['rapidocr'] = NS(RapidOCR=lambda **_: NS(cfg=NS(Global=NS(model_root_dir=model_dir))))",
    "sys.modules['omegaconf'] = NS(OmegaConf=None)",
    "sys.argv = [script, source, '--crop', '0,0.5,1,0.5', '--resume', prior, '--out', out]",
    "runpy.run_path(script, run_name='__main__')",
  ].join("\n");
  const resumed = python(["-c", stub, SCRIPT, source, dir, prior, out]);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "result.json"), "utf8")).frames, [read]);
  assert.deepEqual(readFileSync(join(prior, "frames.jsonl")), journal);

  const badMode = python([
    "-c",
    "import runpy,sys; from pathlib import Path; r=runpy.run_path(sys.argv[1])['resume_reads']; r(Path(sys.argv[2]), {'times':[None],'sampling':{'mode':'pins'}}, sys.argv[3], {})",
    SCRIPT,
    prior,
    createHash("sha256").update(image).digest("hex"),
  ]);
  assert.equal(badMode.status, 1);
  assert.match(badMode.stderr, /same source bytes, sampling and OCR settings/);

  const captions = join(prior, "captions.json");
  writeFileSync(captions, '{"complete":false}');
  const unsafe = python([SCRIPT, source, "--captions", "--crop", "0,0.5,1,0.5", "--resume", prior, "--out", join(dir, "new2"), "--text-out", captions]);
  assert.equal(unsafe.status, 2, unsafe.stderr);
  assert.match(unsafe.stderr, /--text-out must be outside the previous OCR run/);
  assert.equal(readFileSync(captions, "utf8"), '{"complete":false}');
});

test("ocr.py strip_subtitle_punctuation matches film-stage stripSubtitlePunctuation across edge cases", () => {
  const cases = [
    "Wait, really?! Yes; first: go.",
    "It dropped to -40 degrees; (-14 LUFS)!",
    "3.5s, 30,000 FT, at 3:12.",
    '"Hello," he said... One—two',
    "'Hello,' she said — can't stop!",
    "high-speed -- 24-hour test",
    "Why you,\ncan't.\r\n  Next…line! ",
    "a\u0301-b\u0301",
    "Xin chào, thế giới! «100%»",
    "   ...   ",
    "...\n...",
    "   \n  !  \n   ",
    "—\nWait, really?",
    "Hello,\n...",
    "Line 1\n...\nLine 2",
  ];
  const r = python([
    "-c",
    "import json, runpy, sys; fn = runpy.run_path(sys.argv[1])['strip_subtitle_punctuation']; print(json.dumps([fn(s) for s in json.loads(sys.argv[2])]))",
    SCRIPT,
    JSON.stringify(cases),
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    JSON.parse(r.stdout),
    cases.map((s) => stripSubtitlePunctuation(s)),
  );
});
