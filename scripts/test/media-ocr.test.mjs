import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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
  const r = python([
    "-c",
    [
      "import runpy,sys,json; from pathlib import Path; from PIL import Image",
      "def lbl(p): r,g,b=Image.open(p).convert('RGB').getpixel((32,32)); return 'red' if r>180 and g<80 else 'green' if g>180 and r<80 else 'blue'",
      "m=runpy.run_path(sys.argv[1]); d=Path(sys.argv[3]); d.mkdir(exist_ok=True)",
      "t=m['frame_times'](0.0,1.5,3,[],1.5); f=m['extract_span_frames'](Path(sys.argv[2]),d,0.0,1.5,t)",
      "caps=[{'from':0.04,'to':0.51,'text':'it was','score':0.99},{'from':0.54,'to':1.0,'text':'under','score':0.99}]",
      "sn=m['close_caption_gaps'](m['snap_captions'](caps,30),0.07); p=d/'text.json'; m['write_text_timeline'](p,sn,'zack-d-films')",
      "print(json.dumps({'colors':[lbl(f[i]) for i in range(3)],'snapped':sn,'doc':json.loads(p.read_text())}))",
    ].join("\n"),
    SCRIPT,
    video,
    join(dir, "out"),
  ]);
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout);
  assert.deepEqual(res.colors, ["red", "green", "blue"]);
  assert.equal(res.snapped[0].to, res.snapped[1].from);
  assert.equal(res.doc.preset, "zack-d-films");
});
