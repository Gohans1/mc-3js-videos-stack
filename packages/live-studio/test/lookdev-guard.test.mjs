import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lookdevWarnings, staleLookdevWarning } from "../src/lookdev-guard.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CHECK_SCRIPT = resolve(HERE, "../check.mjs");
const TEMPLATE_DIR = resolve(HERE, "../../../templates/real-film");
const LIGHTS_JSON = JSON.stringify({ keys: [{ t: 0, preset: "studio-three-point" }] });

const createTempFilm = (t, files, liveStudioConf = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "lookdev-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "lookdev-test", "live-studio": liveStudioConf }, null, 2),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 5, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
};

test("clean modern film using setupLookdev, updateLighting, and film-stage/sky produces zero warnings", (t) => {
  const dir = createTempFilm(
    t,
    {
      "src/scene.ts": `
        import * as THREE from "three";
        import { EDIT } from "./edit";
        import { createSkyDome, setupLookdev } from "./lookdev";

        export async function buildScene(canvas, W, H, draft) {
          const scene = new THREE.Scene();
          const camera = new THREE.PerspectiveCamera();
          const lookdev = setupLookdev({ canvas, width: W, height: H, scene, camera, draft });
          const sky = createSkyDome();
          const fog = new THREE.Fog(0x111111, 10, 40);
          scene.fog = fog;
          return (t) => {
            lookdev.updateLighting(EDIT.lights, t, EDIT.light);
            sky.follow(camera);
            lookdev.post.render(camera);
          };
        }
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [{ t: 0, preset: "studio-three-point" }],
      }),
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );

  assert.deepEqual(lookdevWarnings(dir, { lightsTimeline: "src/timeline/lights.json" }), []);
});

test("templates/real-film itself produces zero lookdev warnings", () => {
  assert.deepEqual(
    lookdevWarnings(TEMPLATE_DIR, { lightsTimeline: "src/timeline/lights.json" }),
    [],
  );
});

test("warns on PCFSoftShadowMap, high shadow.radius on PCFShadowMap, and un-disposed PMREMGenerator", (t) => {
  const shadowDir = createTempFilm(t, {
    "src/scene.ts": `
      // renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      /* THREE.PCFSoftShadowMap */
      const note = "do not use THREE.PCFSoftShadowMap";
      const re = /PCFSoftShadowMap|["']/g;
      const ratio = 10 / 2 + shot.in / 2 + shot.of / 4;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      key.shadow.radius = 4;
      sun.shadow.radius = 6;
    `,
  });
  const sw = lookdevWarnings(shadowDir);
  assert.equal(sw.length, 2, sw.join("\n"));
  assert.match(sw[0], /PCFSoftShadowMap.*PCFShadowMap.*createFilmRenderer/);
  assert.match(sw[1], /shadow\.radius = 6.*PCFShadowMap/);

  const vsmDir = createTempFilm(t, {
    "src/scene.ts": "renderer.shadowMap.type = THREE.VSMShadowMap; sun.shadow.radius = 8;",
  });
  assert.deepEqual(lookdevWarnings(vsmDir), []);

  const pmremBad = createTempFilm(t, {
    "src/scene.ts": `
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = new THREE.PMREMGenerator(renderer).fromScene(studio, 0.03);
      env.dispose();
    `,
  });
  assert.equal(lookdevWarnings(pmremBad).length, 2);

  const pmremOk = createTempFilm(t, {
    "src/scene.ts": `
      const typed: THREE.PMREMGenerator = new THREE.PMREMGenerator(renderer);
      typed.dispose();
      let $pmrem;
      $pmrem = new THREE.PMREMGenerator(renderer);
      $pmrem?.dispose();
      new THREE.PMREMGenerator(renderer).dispose();
    `,
  });
  assert.deepEqual(lookdevWarnings(pmremOk), []);
});

test("warns on Fog/FogExp2 allocations in frame/closure/RAF/loop while allowing one-time setup helpers", (t) => {
  const badDir = createTempFilm(t, {
    "src/scene.ts": `
      export async function buildScene(canvas, W, H) {
        const applyLight = (spec: unknown): void => { scene.fog = spec ? new THREE.Fog(0x112233, 1, 20) : null; };
        const frame = (t: number): void => { scene.fog = new THREE.FogExp2(0x223344, 0.02); };
        for (let i = 0; i < count(); i++) scene.fog = new THREE.Fog(0x000000, 1, 10);
        requestAnimationFrame(() => (scene.fog = new THREE.Fog(0x101010, 2, 12)));
        return (t = 0) => (scene.fog = new THREE.FogExp2(0x334455, 0.01));
      }
      function updateLights(scene) { scene.fog = new THREE.Fog(0x000000, 1, 10); }
    `,
  });
  assert.equal(lookdevWarnings(badDir).length, 6);

  const okDir = createTempFilm(t, {
    "src/scene.ts": `
      function buildEnv() { return new THREE.Fog(0x101820, 5, 30); }
      export async function buildScene() {
        const staticFog = new THREE.FogExp2(0x101820, 0.01);
        const makeRoom = () => new THREE.Fog(0x121212, 2, 24);
        items.sort((a, b) => a - b); const afterSort = new THREE.Fog(0x111111, 1, 20);
        return () => {};
      }
    `,
  });
  assert.deepEqual(lookdevWarnings(okDir), []);
});

test("checks shader colorspace/tonemapping includes only when post pipeline is active and ignores comments/hooks", (t) => {
  const postDir = createTempFilm(t, {
    "src/scene.ts": `import { setupLookdev } from "./lookdev"; const lookdev = setupLookdev({});`,
    "src/env.ts":
      "const mat = new THREE.ShaderMaterial({ fragmentShader: `void main(){ #include <tonemapping_fragment>\n#include <colorspace_fragment> }` });",
    "src/safe.ts":
      "const s = new THREE.ShaderMaterial({ fragmentShader: `// #include <colorspace_fragment>\n/* #include <tonemapping_fragment> */` });",
    "src/hook.ts":
      'mat.onBeforeCompile = (shader) => { shader.fragmentShader = shader.fragmentShader.replace("#include <colorspace_fragment>", "gl_FragColor.rgb *= 0.9;\\n#include <colorspace_fragment>"); };',
  });
  const warnings = lookdevWarnings(postDir);
  assert.equal(warnings.length, 1);
  assert.match(
    warnings[0],
    /^⚠ src\/env\.ts:.*tonemapping_fragment.*colorspace_fragment.*film-stage\/sky/,
  );

  const rawDir = createTempFilm(t, {
    "src/lookdev.ts": "export const setupLookdev = () => null;",
    "src/scene.ts":
      "const m = new THREE.ShaderMaterial({ fragmentShader: `#include <colorspace_fragment>` }); renderer.render(scene, camera);",
  });
  assert.deepEqual(lookdevWarnings(rawDir), []);
});

test("warns when lights.json has keys but scene code only calls setupLookdev or mentions lights.json in UI strings", (t) => {
  const deadDir = createTempFilm(
    t,
    {
      "src/lookdev.ts": `
        import { lightsAt } from "film-stage/lights";
        export const setupLookdev = () => ({ updateLighting: lightsAt });
      `,
      "src/scene.ts": `
        import { setupLookdev } from "./lookdev";
        export async function buildScene() {
          const lookdev = setupLookdev({});
          const describe = () => "EDIT HERE: src/timeline/lights.json";
          return () => describe();
        }
      `,
      "src/edit.ts": `
        import lights from "./timeline/lights.json";
        setEdit({ lights });
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [{ t: 0, preset: "studio-three-point" }],
      }),
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );

  const warnings = lookdevWarnings(deadDir, { lightsTimeline: "src/timeline/lights.json" });
  assert.equal(warnings.length, 1, warnings.join("\n"));
  assert.match(warnings[0], /^⚠ src\/timeline\/lights\.json:.*updateLighting.*LightPanel/);

  const emptyLightsDir = createTempFilm(
    t,
    {
      "src/scene.ts": "export async function buildScene() { return () => {}; }\n",
      "src/timeline/lights.json": JSON.stringify({ keys: [] }),
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );
  assert.deepEqual(
    lookdevWarnings(emptyLightsDir, { lightsTimeline: "src/timeline/lights.json" }),
    [],
  );

  const wiredDir = createTempFilm(
    t,
    {
      "src/scene.ts": `
        import { setupLookdev } from "./lookdev";
        export async function buildScene() {
          const lookdev = setupLookdev({});
          return (t) => lookdev.updateLighting(null, t);
        }
      `,
      "src/timeline/lights.json": JSON.stringify({
        keys: [{ t: 0, preset: "studio-three-point" }],
      }),
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );
  assert.deepEqual(lookdevWarnings(wiredDir, { lightsTimeline: "src/timeline/lights.json" }), []);
});

test("warns on raw hand-rolled EffectComposer + N8AOPostPass boilerplate and nudges to setupLookdev / createPostPipeline", (t) => {
  const dir = createTempFilm(t, {
    "src/scene.ts": `
      import { N8AOPostPass } from "n8ao";
      import { EffectComposer } from "postprocessing";
      export async function buildScene(renderer, scene, camera, W, H) {
        const composer = new EffectComposer(renderer);
        const ao = new N8AOPostPass(scene, camera, W, H);
        composer.addPass(ao);
      }
    `,
  });

  const warnings = lookdevWarnings(dir);
  assert.equal(warnings.length, 1, warnings.join("\n"));
  assert.match(
    warnings[0],
    /^⚠ src\/scene\.ts:5:.*EffectComposer.*N8AOPostPass.*setupLookdev.*createPostPipeline/,
  );
});

test("handles missing src directory, src-as-file, corrupt lights.json, and path-traversal lightsTimeline safely", (t) => {
  const noSrc = mkdtempSync(join(tmpdir(), "lookdev-nosrc-"));
  t.after(() => rmSync(noSrc, { recursive: true, force: true }));
  assert.deepEqual(lookdevWarnings(noSrc), []);

  const fileSrc = mkdtempSync(join(tmpdir(), "lookdev-filesrc-"));
  t.after(() => rmSync(fileSrc, { recursive: true, force: true }));
  writeFileSync(join(fileSrc, "src"), "not a directory");
  assert.deepEqual(lookdevWarnings(fileSrc), []);

  const corruptDir = createTempFilm(
    t,
    {
      "src/scene.ts": "export {};\n",
      "src/timeline/lights.json": "{ not valid json",
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );
  assert.deepEqual(lookdevWarnings(corruptDir, { lightsTimeline: "src/timeline/lights.json" }), []);

  const parent = mkdtempSync(join(tmpdir(), "lookdev-escape-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  writeFileSync(join(parent, "outside.json"), JSON.stringify({ keys: [{ t: 0 }] }));
  const child = join(parent, "film");
  mkdirSync(join(child, "src"), { recursive: true });
  writeFileSync(join(child, "src/scene.ts"), "export {};\n");
  assert.deepEqual(lookdevWarnings(child, { lightsTimeline: "../outside.json" }), []);
});

test("handles shader-include edge cases (strings, emoji UTF-16, escaped newlines) and imported helper passes", (t) => {
  for (const [files, expected] of [
    [
      {
        "src/scene.ts": `import { setupLookdev } from "./lookdev";\nsetupLookdev({});\nconst s = \`// note\n#include <colorspace_fragment>\`;`,
      },
      0,
    ],
    [
      {
        "src/scene.ts": `import { setupLookdev } from "./lookdev";\nimport { mk } from "./fx";\nsetupLookdev({});\nmk();`,
        "src/fx.ts": `export const mk = () => new THREE.ShaderMaterial({ fragmentShader: \`void main(){\n#include <tonemapping_fragment>\n}\` });`,
      },
      1,
    ],
    [
      {
        "src/scene.ts": `import { setupLookdev } from "./lookdev";\nsetupLookdev({});\nconst m = "image/*";\nconst u = "https://x";\nconst p = src.replace(/\\)/g, "").replace("#include <colorspace_fragment>", "ok");\nconst mat = new THREE.ShaderMaterial({\nfragmentShader: \`void main(){\n#include <colorspace_fragment>\n}\`,\n});`,
      },
      1,
    ],
    [
      {
        "src/scene.ts": `import { setupLookdev } from "./lookdev";\nsetupLookdev({});\nconst b = "🔥🎬";\nconst p = src.replace("🔥#include <colorspace_fragment>", "ok");\nconst mat = new THREE.ShaderMaterial({\nfragmentShader: "// linear note\\n#include <colorspace_fragment>",\n});`,
      },
      1,
    ],
  ]) {
    const dir = createTempFilm(t, files);
    assert.equal(lookdevWarnings(dir).length, expected);
  }
});

test("handles Fog parser edge cases (braceless loops, ASI, TS return types, switch-break, nested closures, setup helpers)", (t) => {
  for (const [src, expected] of [
    [
      `export async function buildScene(flag) {\nconst outer = new THREE.Fog(0x101820, 2, 20);\nreturn (t) => {\nif (flag) return outer;\nscene.fog = new THREE.Fog(0x202830, 3, 30);\n};\n}`,
      1,
    ],
    [
      `export async function buildScene() {\nconst onFrame = () => {\nconst note = "don't drop /* comment */ or \`\`";\nscene.fog = new THREE.Fog(0x101820, 2, 20);\n};\n}`,
      1,
    ],
    [
      `export async function buildScene() {\nfunction applyLighting() { scene.fog = new THREE.Fog(0x101820, 2, 20); }\nconst setupSky = (x: number): void => { scene.fog = new THREE.FogExp2(0x101820, 0.01); };\n}`,
      1,
    ],
    [
      `export async function buildScene() {\nfor (let i = 0; i < 3; i++) scene.fog = new THREE.Fog(0x111111, 1, 10);\nconst frame: (t: number) => void = (t) => {\nscene.fog = new THREE.FogExp2(0x222222, 0.02);\n};\nreturn frame;\n}`,
      2,
    ],
    [
      `export async function buildScene() {\nconst renderFrame = (fallback: () => number = () => 1): void => {\nconst m = items.filter((a) => a > 0);\nscene.fog = new THREE.Fog(0x101820, 2, 20);\n};\n}`,
      1,
    ],
    [
      `function mkF() {\nreturn () => new THREE.Fog(0x101010, 2, 16);\n}\nexport async function buildScene() {\nconst tick = (t) => move(t)\nconst fog = new THREE.Fog(0x111111, 1, 20)\nreturn () => {};\n}`,
      0,
    ],
    [
      `export async function buildScene() {\nconst comp = makeTransitions(renderer, frame)\nconst mk = () => {\nconst f = new THREE.Fog(0x111111, 2, 20)\nreturn f\n}\nconst tick = (t) =>\nmove(t)\nconst f2 = new THREE.Fog(0x222222, 1, 12)\nreturn comp\n}`,
      0,
    ],
    [
      `export async function buildScene() {\nreturn makeTransitions(renderer, frame, () => {}, () => 1, free, (t) => {\nscene.fog = new THREE.Fog(0x111111, 1, 10);\n});\n}`,
      1,
    ],
    [
      `export async function buildScene() {\nconst setupStage = () => {\nif (flag) {\nfor (const x of arr) { switch (x) { case 1: break; } }\n}\nreturn () => {};\n};\nscene.fog = new THREE.Fog(0x101820, 2, 20);\n}`,
      0,
    ],
    [
      `export async function buildScene(canvas: HTMLCanvasElement): Promise<(t: number) => void> {\nconst pmrem = new THREE.PMREMGenerator(renderer);\npmrem!.dispose();\nconst f = new THREE.Fog(0x111111, 2, 20);\nconst frame = (t: number): (() => void) => {\nscene.fog = new THREE.Fog(0x222222, 1, 10);\nreturn () => {};\n};\nreturn (t: number) => {\nscene.fog = new THREE.FogExp2(0x333333, 0.02);\n};\n}\nfunction frame(t: number): () => void {\nscene.fog = new THREE.Fog(0x444444, 1, 12);\nreturn () => {};\n}`,
      3,
    ],
  ]) {
    const dir = createTempFilm(t, { "src/scene.ts": src });
    assert.equal(lookdevWarnings(dir).length, expected, src);
  }
});

test("detects lights.json wiring via EDIT?.lights vs headlights.json false match", (t) => {
  const wired = createTempFilm(
    t,
    {
      "src/scene.ts": "export async function buildScene() { return () => EDIT?.lights; }",
      "src/timeline/lights.json": LIGHTS_JSON,
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );
  assert.deepEqual(lookdevWarnings(wired, { lightsTimeline: "src/timeline/lights.json" }), []);

  const decoy = createTempFilm(
    t,
    {
      "src/scene.ts":
        'import headlights from "./headlights.json"; export async function buildScene() { return () => headlights; }',
      "src/timeline/lights.json": LIGHTS_JSON,
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );
  const warnings = lookdevWarnings(decoy, { lightsTimeline: "src/timeline/lights.json" });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^⚠ src\/timeline\/lights\.json:.*LightPanel/);
});

test("check.mjs surfaces lookdev warnings as non-blocking warnings in both --json and plain-text output", (t) => {
  const dir = createTempFilm(
    t,
    {
      "src/scene.ts": `
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        key.shadow.radius = 6;
      `,
      "src/timeline/lights.json": LIGHTS_JSON,
    },
    { lightsTimeline: "src/timeline/lights.json" },
  );

  const jsonRes = spawnSync(process.execPath, [CHECK_SCRIPT, "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(jsonRes.status, 0, jsonRes.stdout + jsonRes.stderr);
  const report = JSON.parse(jsonRes.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.problems.length, 0);
  const joined = report.warnings.join("\n");
  assert.ok(
    report.warnings.every((w) => w.startsWith("⚠")),
    joined,
  );
  assert.match(joined, /PCFSoftShadowMap/);
  assert.match(joined, /shadow\.radius = 6/);
  assert.match(joined, /src\/timeline\/lights\.json/);

  const textRes = spawnSync(process.execPath, [CHECK_SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(textRes.status, 0, textRes.stdout + textRes.stderr);
  assert.match(textRes.stdout, /⚠ src\/scene\.ts:2:.*PCFSoftShadowMap/);
  assert.match(textRes.stdout, /⚠ src\/scene\.ts:3:.*shadow\.radius = 6/);
  assert.match(textRes.stdout, /⚠ src\/timeline\/lights\.json:.*LightPanel/);
  assert.match(textRes.stdout, /ok: the film's data is what the studio expects/);
});

test("staleLookdevWarning flags src/lookdev.ts > 25 lines without export * from film-stage/lookdev", (t) => {
  const staleDir = createTempFilm(t, {
    "src/lookdev.ts": Array.from({ length: 28 }, (_, i) => `export const k${i} = ${i};`).join("\n"),
    "src/scene.ts": "export {};\n",
  });
  const staleWarn = staleLookdevWarning(staleDir);
  assert.match(staleWarn ?? "", /src\/lookdev\.ts: stale full copy of lookdev/);

  const reexportDir = createTempFilm(t, {
    "src/lookdev.ts": `export * from "film-stage/lookdev";\n${Array.from({ length: 28 }, (_, i) => `export const k${i} = ${i};`).join("\n")}`,
    "src/scene.ts": "export {};\n",
  });
  assert.equal(staleLookdevWarning(reexportDir), null);
});
