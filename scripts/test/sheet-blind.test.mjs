import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const SHEET = resolve(import.meta.dirname, "../review/sheet.py");
const RED = [220, 30, 30];
const GREEN = [30, 200, 40];
const BLUE = [30, 60, 220];
const WHITE = [240, 240, 240];
const BLACK = [0, 0, 0];

const python = (code, ...args) => {
  const res = spawnSync("python", ["-c", code, ...args], { encoding: "utf8", timeout: 15000 });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
};

const still = (color, { strip, bar = 8, mark, size = [90, 160] } = {}) => ({
  color,
  strip,
  bar,
  mark,
  size,
});

const film = (t, stills, ratio = "9:16") => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-blind-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "renders"));
  mkdirSync(join(dir, "before"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { ratio } }));
  python(
    "import json,sys; from PIL import Image\nfor f,s in json.loads(sys.argv[1]):\n w,h=s['size']; b=s['bar']; im=Image.new('RGB',(w,h+b if s.get('strip') else h),tuple(s['color']))\n if s.get('strip'): im.paste(tuple(s['strip']),(0,h,w,h+b))\n if s.get('mark'): x,y,n=s['mark']; im.paste((30,60,220),(x,y,x+n,y+n))\n im.save(f, quality=95)",
    JSON.stringify(Object.entries(stills).map(([file, spec]) => [join(dir, file), spec])),
  );
  return dir;
};

const blind = (dir, ...args) =>
  spawnSync("python", [SHEET, "blind", "before", ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
  });

const keyOf = (stdout) =>
  Object.fromEntries([...stdout.matchAll(/(\w+) new=([AB])/g)].map((m) => [m[1], m[2]]));

const sides = (file, y) =>
  JSON.parse(
    python(
      "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB'); w,h=im.size; y=int(h*float(sys.argv[2]))\nprint(json.dumps([im.getpixel((int(w*x),y)) for x in (.25,.75)]))",
      file,
      String(y),
    ),
  );

const near = (pixel, color) => pixel.every((v, i) => Math.abs(v - color[i]) < 12);

test("sheet blind shuffles the sides, and its key says which side of each pair is new", (t) => {
  const pairs = [
    ["1s", GREEN, RED],
    ["2s", BLUE, GREEN],
    ["3s", RED, BLUE],
    ["4s", GREEN, BLUE],
  ];
  const dir = film(
    t,
    Object.fromEntries(
      pairs.flatMap(([name, fresh, old]) => [
        [`renders/still_${name}.jpg`, still(fresh)],
        [`before/still_${name}.jpg`, still(old)],
      ]),
    ),
  );

  let key = {};
  for (let run = 0; run < 30 && new Set(Object.values(key)).size < 2; run++) {
    const res = blind(dir, "--per-sheet", "1");
    assert.equal(res.status, 0, res.stderr);
    key = keyOf(res.stdout);
  }

  assert.deepEqual(new Set(Object.values(key)), new Set(["A", "B"]));
  for (const [page, [name, fresh, old]] of pairs.entries()) {
    const [a, b] = sides(join(dir, `renders/sheet_blind_${page}.jpg`), 0.4);
    const [newSide, oldSide] = key[name] === "A" ? [a, b] : [b, a];
    assert.ok(near(newSide, fresh), `${name} new side ${newSide}`);
    assert.ok(near(oldSide, old), `${name} old side ${oldSide}`);
  }
});

test("sheet blind neither compares nor shows the time and shot strip under a draft still", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(GREEN, { strip: WHITE }),
    "before/still_1s.jpg": still(RED, { strip: BLACK }),
    "renders/still_2s.jpg": still(BLUE, { strip: WHITE }),
    "before/still_2s.jpg": still(BLUE, { strip: BLACK }),
  });

  const res = blind(dir);
  assert.equal(res.status, 0, res.stderr);

  assert.match(res.stdout, /same as before: 2s/);
  assert.deepEqual(Object.keys(keyOf(res.stdout)), ["1s"]);
  for (const pixel of sides(join(dir, "renders/sheet_blind.jpg"), 0.95))
    assert.ok(near(pixel, GREEN) || near(pixel, RED), `bottom of a panel is ${pixel}`);
});

test("sheet blind names the stills it cannot compare fairly instead of stretching them", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(GREEN),
    "before/still_1s.jpg": still(RED),
    "renders/still_2s.jpg": still(GREEN),
    "before/still_2s.jpg": still(RED, { size: [180, 320] }),
    "renders/still_3s.jpg": still(GREEN, { size: [90, 100] }),
    "before/still_3s.jpg": still(RED, { size: [90, 100] }),
    "renders/still_4s.jpg": still(GREEN),
  });

  const res = blind(dir);
  assert.equal(res.status, 0, res.stderr);

  assert.deepEqual(Object.keys(keyOf(res.stdout)), ["1s"]);
  assert.match(res.stdout, /not two whole frames of one size[^\n]*: 2s, 3s/);
  assert.match(res.stdout, /not in before: 4s/);
});

test("a refusing sheet blind leaves no earlier sheet to be judged by mistake", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(RED),
    "before/still_1s.jpg": still(RED),
  });
  const old = ["sheet_blind.jpg", "sheet_blind_1.jpg"].map((f) => join(dir, "renders", f));
  for (const f of old) writeFileSync(f, "earlier");

  const res = blind(dir);

  assert.equal(res.status, 2);
  assert.match(res.stderr, /every still is the same as before/);
  assert.deepEqual(old.filter(existsSync), []);
});

test("sheet blind writes only its own files, so --out is refused and nothing beside it is touched", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(GREEN),
    "before/still_1s.jpg": still(RED),
  });
  const mine = join(dir, "renders/cmp_1.jpg");
  writeFileSync(mine, "not a sheet");

  const res = blind(dir, "--out", "renders/cmp.jpg");

  assert.equal(res.status, 2);
  assert.ok(existsSync(mine));
});

test("sheet blind --crop keeps the shape of a tall region", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(GREEN, { mark: [40, 72, 10] }),
    "before/still_1s.jpg": still(RED, { mark: [40, 72, 10] }),
  });

  const res = blind(dir, "--crop", "0.4,0,0.2,1");
  assert.equal(res.status, 0, res.stderr);

  const [width, height] = JSON.parse(
    python(
      "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB'); w,h=im.size\nxs,ys=zip(*[(x,y) for x in range(w//2) for y in range(h) if (lambda p: p[2]>150 and p[0]<90 and p[1]<110)(im.getpixel((x,y)))])\nprint(json.dumps([max(xs)-min(xs)+1,max(ys)-min(ys)+1]))",
      join(dir, "renders/sheet_blind.jpg"),
    ),
  );
  assert.ok(Math.abs(width / height - 1) < 0.15, `a square came out ${width}x${height}`);
});

test("sheet blind --crop compares only the region it shows", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(RED),
    "before/still_1s.jpg": still(RED, { mark: [40, 140, 10] }),
    "renders/still_2s.jpg": still(RED),
    "before/still_2s.jpg": still(RED, { mark: [40, 10, 10] }),
  });

  const res = blind(dir, "--crop", "0,0,1,0.25");
  assert.equal(res.status, 0, res.stderr);

  assert.match(res.stdout, /same as before: 1s/);
  assert.deepEqual(Object.keys(keyOf(res.stdout)), ["2s"]);
});

test("sheet blind names a before still that was not rendered again", (t) => {
  const dir = film(t, {
    "renders/still_1s.jpg": still(GREEN),
    "before/still_1s.jpg": still(RED),
    "before/still_9s.jpg": still(RED),
  });

  const res = blind(dir);
  assert.equal(res.status, 0, res.stderr);

  assert.match(res.stdout, /not rendered again: 9s/);
});

test("sheet blind cuts the strip of a wide film and gives each pair its own row", (t) => {
  const wide = (color) => still(color, { size: [160, 90], strip: [220, 30, 220], bar: 6 });
  const dir = film(
    t,
    {
      "renders/still_1s.jpg": wide(GREEN),
      "before/still_1s.jpg": wide(RED),
      "renders/still_2s.jpg": wide(BLUE),
      "before/still_2s.jpg": wide(RED),
    },
    "16:9",
  );

  const res = blind(dir);
  assert.equal(res.status, 0, res.stderr);

  assert.deepEqual(Object.keys(keyOf(res.stdout)), ["1s", "2s"]);
  const [width, stripPixels] = JSON.parse(
    python(
      "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB')\nprint(json.dumps([im.width, sum(n for n,p in im.getcolors(im.width*im.height) if p[0]>150 and p[1]<90 and p[2]>150)]))",
      join(dir, "renders/sheet_blind.jpg"),
    ),
  );
  assert.ok(width < 1200, `sheet is ${width} px wide`);
  assert.equal(stripPixels, 0);
});
