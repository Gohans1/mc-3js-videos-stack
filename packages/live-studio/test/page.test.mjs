import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync,
  symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runInNewContext } from "node:vm";

import { build as buildCn } from "cn/build";

import { openFilm, STUDIO } from "../src/film.mjs";
import { buildPage, syncCnTables } from "../src/page.mjs";

const cache = join(STUDIO, ".studio");
mkdirSync(cache, { recursive: true });
const dir = mkdtempSync(join(cache, "studio-page-"));
cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
const scene = join(dir, "src/scene.ts"),
  original = readFileSync(scene, "utf8");
const heard = [];
let page, film;
const cycle = (trigger, file, on = page) =>
  new Promise((done, fail) => {
    let changed = !file,
      started = !file;
    const changedFile = (id) => {
      if (id.replaceAll("\\", "/") === file?.replaceAll("\\", "/")) changed = true;
    };
    const cleanup = () => {
      clearTimeout(timer);
      on.watcher.off("event", event);
      on.watcher.off("change", changedFile);
    };
    const event = (e) => {
      if (changed && e.code === "START") started = true;
      if (started && e.code === "END") {
        cleanup();
        done();
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      fail(new Error(`Build cycle did not end for ${file ?? "initial build"}`));
    }, 20000);
    on.watcher.on("change", changedFile);
    on.watcher.on("event", event);
    trigger?.();
  });
const save = (text, file = scene) => cycle(() => writeFileSync(file, text), file);

before(async () => {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { timingTimeline: "src/timing.json" } }),
  );
  writeFileSync(join(dir, "src/timing.json"), "{}");
  mkdirSync(join(dir, "node_modules/nodeish"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules/nodeish/package.json"),
    '{"name":"nodeish","main":"index.js"}',
  );
  writeFileSync(
    join(dir, "node_modules/nodeish/index.js"),
    'module.exports = { gunzip: (b) => require("zlib").gunzipSync(b) };',
  );
  writeFileSync(
    scene,
    `import { gunzip } from "nodeish";\nexport const unzip = gunzip;\n${original}`,
  );
  film = openFilm(dir, { send() {} });
  page = await buildPage(film, {
    onChange: () => heard.push("change"),
    onError: (m) => heard.push(`error ${m}`),
  });
  await cycle();
});
after(async () => {
  await page.close();
  film.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("the film builds into the page, even with a Node library that requires a Node built-in", () => {
  assert.equal(heard.length, 0, heard.join("\n"));
  assert.match(page.html(), /src="\/_studio\/index-[\w-]+\.js"/);
  const files = readdirSync(join(page.dir, "_studio"));
  assert.ok(files.some((f) => f.endsWith(".js")));
  assert.deepEqual(
    files.filter((f) => f.endsWith(".map")),
    [],
  );
});

const VENDOR_BUDGET_TEST = "the initial UI vendor code fits a 240 KiB Brotli budget";
test(VENDOR_BUDGET_TEST, () => {
  if (process.env.NODE_ENV !== "production") {
    const result = spawnSync(
      process.execPath,
      ["test", "--timeout", "20000", import.meta.filename, "-t", VENDOR_BUDGET_TEST],
      {
        env: { ...process.env, NODE_ENV: "production" },
        encoding: "utf8",
        timeout: 25000,
      },
    );
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return;
  }
  const html = page.html();
  const loaders = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((s) => s.includes("matchMedia"));
  assert.ok(loaders.length > 0);
  for (const phone of [false, true]) {
    const links = new Set([...html.matchAll(/href="(\/[^"<>]+\.js)"/g)].map((m) => m[1]));
    for (const script of loaders)
      runInNewContext(script, {
        matchMedia: () => ({ matches: phone }),
        document: {
          createElement: () => ({}),
          head: { appendChild: (link) => links.add(link.href) },
        },
      });
    const paths = [...links].filter((p) => /^\/_studio\/(?:vendor-ui[-~]|vendor-react-)/.test(p));
    assert.ok(paths.length > 0);
    const bytes = paths.reduce((sum, path) => {
      const file = join(page.dir, path);
      return sum + statSync(existsSync(`${file}.br`) ? `${file}.br` : file).size;
    }, 0);
    assert.ok(
      bytes <= 240 * 1024,
      `${phone ? "phone" : "desktop"} UI vendor: ${bytes} bytes Brotli`,
    );
  }
});

test("a saved comment builds the same page and reloads nothing", async () => {
  const before = page.html();
  await save(`${readFileSync(scene, "utf8")}\n// a thought\n`);
  assert.equal(page.html(), before);
  assert.deepEqual(heard, []);
});

test("a broken save keeps the last page and says why; fixing it reloads", async () => {
  const good = readFileSync(scene, "utf8"),
    before = page.html();
  await save(`${good}\nexport const broken = ;\n`);
  assert.equal(page.html(), before);
  assert.equal(heard.length, 1);
  assert.match(heard[0], /^error /);
  assert.match(heard[0], /scene\.ts/);
  assert.equal(
    heard[0].includes("\x1b"),
    false,
    "the page shows this as text: no terminal colour codes",
  );
  await save(good);
  assert.deepEqual(heard.slice(1), ["change"]);
  heard.length = 0;
});

test("a film importing a name a shared package does not export keeps the last page and says why", async () => {
  heard.length = 0;
  const good = readFileSync(scene, "utf8"),
    before = page.html();
  await save(
    `import { notACameraHelper } from "film-stage/camera";\nexport const missing = notACameraHelper;\n${good}`,
  );
  assert.equal(page.html(), before);
  assert.equal(heard.length, 1);
  assert.match(heard[0], /^error .*notACameraHelper/);
  await save(good);
  assert.deepEqual(heard.slice(1), ["change"]);
  heard.length = 0;
});

test("a film that starts using another shared package module reloads with it", async () => {
  heard.length = 0;
  const before = page.html();
  await save(
    `import { blackAt } from "film-stage/fade";\nexport const fadeCheck = blackAt;\n${readFileSync(scene, "utf8")}`,
  );
  assert.deepEqual(heard, ["change"]);
  assert.notEqual(page.html(), before);
  heard.length = 0;
});

const importMapOf = (html) =>
  JSON.parse(/<script type="importmap"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]).imports;
const builtText = (url) => readFileSync(join(page.dir, url.replace(/^\//, "")), "utf8");

test("a film using two shared modules with the same file name gets each one", async () => {
  heard.length = 0;
  for (const name of ["pair-left", "pair-right"]) {
    const dep = join(dir, "node_modules", name); mkdirSync(dep, { recursive: true });
    writeFileSync(join(dep, "package.json"), JSON.stringify({ name, type: "module", main: "twin.js" }));
    writeFileSync(join(dep, "twin.js"), `export const twin = "${name}-answer";`);
  }
  await save(
    `import { twin as left } from "pair-left";\nimport { twin as right } from "pair-right";\nexport const twins = [left, right];\n${readFileSync(scene, "utf8")}`,
  );
  assert.deepEqual(heard, ["change"]);
  const twins = Object.entries(importMapOf(page.html()))
    .filter(([specifier]) => /^@live-shared\/\w+\/twin$/.test(specifier))
    .map(([, url]) => builtText(url));
  assert.equal(twins.length, 2);
  assert.equal(twins.filter((code) => code.includes("pair-left-answer")).length, 1);
  assert.equal(twins.filter((code) => code.includes("pair-right-answer")).length, 1);
  heard.length = 0;
});

test("a minified ES module library the film imports is shared, not copied into the film", async () => {
  heard.length = 0;
  mkdirSync(join(dir, "node_modules/tiny-esm"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules/tiny-esm/package.json"),
    '{"name":"tiny-esm","type":"module","main":"tiny.js"}',
  );
  writeFileSync(join(dir, "node_modules/tiny-esm/tiny.js"), "const a=41;export{a as tinyAnswer};");
  await save(
    `import { tinyAnswer } from "tiny-esm";\nexport const tiny = tinyAnswer;\n${readFileSync(scene, "utf8")}`,
  );
  assert.deepEqual(heard, ["change"]);
  assert.ok(Object.keys(importMapOf(page.html())).some((s) => /^@live-shared\/\w+\/tiny$/.test(s)));
  heard.length = 0;
});

test("a dependency updated while the studio runs reaches the page with the next film edit", async () => {
  heard.length = 0;
  const dep = join(dir, "node_modules/tiny-dep");
  mkdirSync(dep, { recursive: true });
  writeFileSync(join(dep, "package.json"), '{"name":"tiny-dep","type":"module","main":"dep.js"}');
  writeFileSync(join(dep, "dep.js"), 'export const depVersion = "dep-one";');
  await save(
    `import { depVersion } from "tiny-dep";\nexport const usedDep = depVersion;\n${readFileSync(scene, "utf8")}`,
  );
  writeFileSync(join(dep, "dep.js"), 'export const depVersion = "dep-two";');
  writeFileSync(join(dir, "bun.lock"), '{ "lockfileVersion": 1, "tiny-dep": "two" }');
  await save(`${readFileSync(scene, "utf8")}\nexport const afterUpdate = 1;\n`);
  assert.deepEqual(heard, ["change", "change"]);
  const html = page.html();
  const shared = Object.entries(importMapOf(html)).find(([s]) => s.endsWith("/dep"));
  assert.match(builtText(shared[1]), /dep-two/);
  heard.length = 0;
});

test("a stylesheet the film imports is linked after the studio's own, so its rules win", async () => {
  heard.length = 0;
  writeFileSync(join(dir, "src/look.css"), ".film-look-marker { color: rgb(1, 2, 3); }\n");
  await save(`import "./look.css";\n${readFileSync(scene, "utf8")}`);
  assert.deepEqual(heard, ["change"]);
  const sheets = [...page.html().matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map(
    (m) => m[1],
  );
  const film = sheets.findIndex((url) => builtText(url).includes("film-look-marker"));
  assert.ok(film >= 0);
  assert.equal(film, sheets.length - 1);
  heard.length = 0;
});

test("fonts a shared package imports for the film are linked from the page", async () => {
  heard.length = 0;
  await save(
    `import { anchorOf } from "film-stage/titles";\nexport const titleAnchor = anchorOf;\n${readFileSync(scene, "utf8")}`,
  );
  assert.deepEqual(heard, ["change"]);
  const sheets = [...page.html().matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.ok(sheets.some((url) => builtText(url).includes("IBM Plex Mono")));
  heard.length = 0;
});

const demoFilm = () => {
  const root = mkdtempSync(join(cache, "studio-page-own-"));
  cpSync(join(STUDIO, "demo/src"), join(root, "src"), { recursive: true });
  return root;
};
const withOwnPage = async (project, run) => {
  const said = [],
    ownFilm = openFilm(project, { send() {} });
  const own = await buildPage(ownFilm, {
    onChange: () => said.push("change"),
    onError: (m) => said.push(`error ${m}`),
  });
  try {
    await cycle(null, null, own);
    assert.deepEqual(said, []);
    const ownScene = join(project, "src/scene.ts");
    const saveOwn = (text) => cycle(() => writeFileSync(ownScene, text), ownScene, own);
    await run({ page: own, said, saveOwn, good: readFileSync(ownScene, "utf8") });
  } finally {
    await own.close();
    ownFilm.stop();
  }
};

test("a film without a timing file that stops exporting what the studio needs keeps the last page and says why", async () => {
  const root = demoFilm();
  try {
    await withOwnPage(root, async ({ page: own, said, saveOwn, good }) => {
      const before = own.html();
      await saveOwn(good.replace("export const SHOTS_OUT", "const SHOTS_OUT"));
      assert.equal(own.html(), before);
      assert.equal(said.length, 1);
      assert.match(said[0], /^error .*"SHOTS_OUT"/);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a film opened through a directory link builds and its edits reach the page", async () => {
  const root = demoFilm(),
    link = `${root}-link`;
  symlinkSync(root, link, "junction");
  try {
    await withOwnPage(link, async ({ page: own, said, saveOwn, good }) => {
      const before = own.html();
      await saveOwn(`${good}\nexport const linkedEdit = 1;\n`);
      assert.deepEqual(said, ["change"]);
      assert.notEqual(own.html(), before);
    });
  } finally {
    rmSync(link, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("a film edit an hour after the last full build keeps every file the page still loads", async () => {
  const code = join(page.dir, "_studio");
  const reachable = () => {
    const found = new Set();
    const visit = (text) => {
      for (const m of text.matchAll(/[\w.~-]+\.(?:js|css|woff2?|wasm|jpe?g|png|svg|json)\b/g)) {
        if (found.has(m[0]) || !existsSync(join(code, m[0]))) continue;
        found.add(m[0]);
        if (/\.(?:js|css)$/.test(m[0])) visit(readFileSync(join(code, m[0]), "utf8"));
      }
    };
    visit(page.html());
    return found;
  };
  const before = reachable();
  const hoursAgo = new Date(Date.now() - 2 * 3600e3);
  for (const f of readdirSync(code)) utimesSync(join(code, f), hoursAgo, hoursAgo);
  await save(`${readFileSync(scene, "utf8")}\nexport const anHourLater = 1;\n`);
  const gone = [...reachable(), ...before].filter(
    (f) => !existsSync(join(code, f)) && !/^(?:film-|scene-)/.test(f),
  );
  assert.deepEqual(gone, []);
  heard.length = 0;
});

test("a real change to the film's code reloads the page", async () => {
  const before = page.html();
  await save(`${readFileSync(scene, "utf8")}\nexport const added = "new";\n`);
  assert.notEqual(page.html(), before);
  assert.deepEqual(heard, ["change"]);
});

test("a rebuild keeps the last build's files for pages still loading it, and clears out old ones", async () => {
  const code = join(page.dir, "_studio"),
    last = readdirSync(code);
  const stale = join(code, "index-gone.js"),
    longAgo = new Date(Date.now() - 2 * 3600e3);
  writeFileSync(stale, "");
  utimesSync(stale, longAgo, longAgo);
  await save(`${readFileSync(scene, "utf8")}\nexport const again = "newer";\n`);
  assert.deepEqual(
    last.filter((f) => !existsSync(join(code, f))),
    [],
  );
  assert.equal(existsSync(stale), false);
});

test("a hand-edited timeline saved while the studio was off still boots from the built page", async () => {
  const timingFile = join(dir, "src/timing.json");
  writeFileSync(timingFile, JSON.stringify({ edited: Date.now() }));
  const next = await buildPage(film, { watch: false });
  try {
    assert.equal(next.html(), page.html());
  } finally {
    await next.close();
  }
});

test("a hand-edited timeline first created while the studio was off still boots from the built page", async () => {
  const openfilm = join(dir, "src/timeline/openfilm.json");
  assert.equal(existsSync(openfilm), false);
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(openfilm, JSON.stringify({ items: [], createdWhileOff: true }));
  try {
    const next = await buildPage(film, { watch: false });
    try {
      assert.equal(next.html(), page.html());
    } finally {
      await next.close();
    }
  } finally {
    rmSync(openfilm, { force: true });
  }
});

test("a changed edit.json is a new page, offered like code: the next reload has it", async () => {
  heard.length = 0;
  const edit = join(dir, "src/edit.json"),
    before = page.html();
  await save(
    JSON.stringify({ ...JSON.parse(readFileSync(edit, "utf8")), added: 1 }, null, 1),
    edit,
  );
  assert.notEqual(page.html(), before);
  assert.deepEqual(heard, ["change"]);
});

test("vendor chunks stay cached across film edits with fresh .br and .gz siblings", async () => {
  const code = join(page.dir, "_studio");
  const vendorsBefore = readdirSync(code)
    .filter((f) => /^vendor-.*\.js$/.test(f))
    .sort();
  const original = new Map(vendorsBefore.map((v) => [v, readFileSync(join(code, v))]));
  assert.ok(
    vendorsBefore.length >= 2,
    `expected split vendor chunks, got: ${vendorsBefore.join(", ")}`,
  );
  for (const v of vendorsBefore) {
    if (statSync(join(code, v)).size < 1024) continue;
    assert.equal(existsSync(join(code, `${v}.br`)), true, `missing ${v}.br`);
    assert.equal(existsSync(join(code, `${v}.gz`)), true, `missing ${v}.gz`);
    const old = new Date(Date.now() - 3700e3);
    utimesSync(join(code, `${v}.br`), old, old);
    utimesSync(join(code, `${v}.gz`), old, old);
  }
  await save(`${readFileSync(scene, "utf8")}\nexport const cacheCheck = 42;\n`);
  const vendorsAfter = readdirSync(code)
    .filter((f) => /^vendor-.*\.js$/.test(f))
    .sort();
  assert.deepEqual(vendorsAfter, vendorsBefore);
  for (const v of vendorsAfter) {
    assert.deepEqual(readFileSync(join(code, v)), original.get(v));
    if (statSync(join(code, v)).size < 1024) continue;
    assert.equal(existsSync(join(code, `${v}.br`)), true, `clearOld evicted active ${v}.br`);
    assert.equal(existsSync(join(code, `${v}.gz`)), true, `clearOld evicted active ${v}.gz`);
  }
});

test("a film edit renames only the chunks that carry the edited code, so reloads reuse the rest", async () => {
  const referenced = () =>
    new Set([...page.html().matchAll(/\/_studio\/([^"'<>\s]+\.js)/g)].map((m) => m[1]));
  const before = referenced();
  const marker = `edit-marker-${Date.now()}`;
  await save(`${readFileSync(scene, "utf8")}\nglobalThis.__editMarker = "${marker}";\n`);
  const renamed = [...referenced()].filter((f) => !before.has(f));
  assert.ok(renamed.length > 0, "the edit reached the page");
  assert.deepEqual(
    renamed.filter((f) => !readFileSync(join(page.dir, "_studio", f), "utf8").includes(marker)),
    [],
  );
});

test("saving a timeline from the studio is not a code change: only the next real code edit reaches the build", async () => {
  const changed = new Set();
  const heardChange = (id) => changed.add(id.replaceAll("\\", "/"));
  page.watcher.on("change", heardChange);
  try {
    const current = film.timing.read();
    film.timing.write(current.version, current.data);
    await save(`${readFileSync(scene, "utf8")}\nexport const afterTimelineSave = 1;\n`);
  } finally {
    page.watcher.off("change", heardChange);
  }
  assert.deepEqual([...changed], [scene.replaceAll("\\", "/")]);
});

test("syncCnTables preserves existing CRLF/formatted file without spurious rewrites and matches app/index.css", async () => {
  const cnDir = mkdtempSync(join(dir, "cn-sync-"));
  const cssPath = join(STUDIO, "app/index.css");
  const outPath = join(cnDir, "cn-tables.ts");

  const repoTables = readFileSync(join(STUDIO, "app/lib/cn-tables.ts"), "utf8");
  const crlf = repoTables.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n");
  writeFileSync(outPath, crlf);
  const beforeStat = statSync(outPath).mtimeMs;
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(await syncCnTables({ cssPath, outPath }), false);
  assert.equal(readFileSync(outPath, "utf8"), crlf);
  assert.equal(statSync(outPath).mtimeMs, beforeStat);

  rmSync(outPath);
  assert.equal(await syncCnTables({ cssPath, outPath }), true);
  const refOut = join(cnDir, "ref-cn-tables.ts");
  await buildCn({ cwd: STUDIO, css: cssPath, full: true, out: refOut });
  assert.equal(
    readFileSync(outPath, "utf8"),
    readFileSync(refOut, "utf8").replaceAll("./ref-cn-tables.ts", "./cn-tables.ts"),
  );
});
