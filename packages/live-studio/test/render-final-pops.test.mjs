import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { demoFilm } from "./helpers/demo-film.mjs";

test(
  "render final checks pops before encoding unless the findings are accepted",
  { timeout: 340_000 },
  (t) => {
    const film = demoFilm(t, { chrome: true });
    if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
    writeFileSync(join(film.dir, "src/edit.json"), '{"end":1}');
    const sceneFile = join(film.dir, "src/scene.ts");
    const sceneSource = `import * as THREE from "three";
export const DURATION = 1, SHOTS_OUT = [{ t: 0 }];
VideoEncoder.prototype.encode = () => { throw new Error("test final reached encoder"); };
export function buildScene(canvas, width, height, draft) {
  const ctx = canvas.getContext("2d"), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 100);
  camera.position.z = 5;
  const actor = new THREE.Group();
  actor.name = "steve";
  actor.soleNow = (_, out) => out.copy(actor.position);
  scene.add(actor);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshBasicMaterial());
  floor.position.y = -0.1;
  scene.add(floor);
  const draw = (t) => { actor.rotation.y = !draft && t >= 0.5 ? Math.PI : 0; ctx.fillRect(0, 0, width, height); };
  draw.tools = { scene, camera };
  draw.checks = { pops: () => ["film-defined check would incorrectly bypass final preflight"] };
  return draw;
}`;
    writeFileSync(sceneFile, sceneSource);
    const runFinal = (...flags) =>
      film.render(
        "final",
        ["--chunks", "0", "--samples", "1", "--res", "1080", "--fresh-cache", ...flags],
        {},
        160000,
      );
    const out = runFinal();
    const log = out.stdout + out.stderr;
    assert.equal(out.status, 1, log || out.error?.message);
    assert.match(log, /POP 0\.50 steve: root rotation 180°/);
    assert.match(log, /never add it on your own/);
    assert.doesNotMatch(
      log,
      /test final reached encoder|film-defined check would incorrectly bypass/,
    );
    assert.equal(existsSync(join(film.dir, "renders/final_video.mp4")), false);

    const bare = runFinal("--accept-pops");
    const [, name] = bare.stdout.match(/only the creator may approve.*--accept-pops (0\.50:[0-9a-f]{6})/) ?? [];
    assert.ok(name, bare.stdout);
    assert.doesNotMatch(bare.stderr, /test final reached encoder/);

    const other = runFinal("--accept-pops", "0.50:000000");
    assert.match(other.stderr, /ERROR pops: 1 pop/);
    assert.doesNotMatch(other.stderr, /test final reached encoder/);

    const accepted = runFinal("--accept-pops", name);
    assert.match(accepted.stdout, /ACCEPTED POP 0\.50 steve/);
    assert.match(accepted.stderr, /test final reached encoder/);

    writeFileSync(sceneFile, sceneSource.replace("draw.tools = { scene, camera };", ""));
    const unchecked = runFinal("--accept-pops", name);
    assert.match(unchecked.stderr, /ERROR pops: not checked/);
    assert.doesNotMatch(unchecked.stdout + unchecked.stderr, /test final reached encoder|ACCEPTED/);

    writeFileSync(join(film.dir, "src/edit.json"), '{"end":2}');
    writeFileSync(
      sceneFile,
      sceneSource.replace("DURATION = 1,", "DURATION = 2,").replace("t >= 0.5", "t >= 1.5"),
    );
    const span = film.render(
      "final",
      ["--span", "0,0.4", "--samples", "1", "--res", "1080", "--fresh-cache"],
      {},
      160000,
    );
    assert.match(span.stdout, /checking 0\.00-0\.90 s for pops/);
    assert.match(span.stderr, /test final reached encoder/);

    writeFileSync(join(film.dir, "src/edit.json"), '{"end":1.02}');
    writeFileSync(
      sceneFile,
      sceneSource
        .replace("DURATION = 1,", "DURATION = 1.02,")
        .replace("!draft && t >= 0.5", "t >= 1"),
    );
    const clean = runFinal("--check-pops");
    assert.match(clean.stdout, /no pops, no planted sole sliding/);
    assert.match(clean.stderr, /test final reached encoder/);
  },
);

test("render final skips a pop behind a solid wall, never one a cut or dithered wall shows", { timeout: 900_000 }, (t) => {
  const film = demoFilm(t, { chrome: true });
  if (!film) return t.skip("no headless Chrome in the vault (bun run setup:vault)");
  writeFileSync(join(film.dir, "src/edit.json"), '{"end":1}');
  const sceneFile = join(film.dir, "src/scene.ts");
  const sceneSource = `import * as THREE from "three";
export const DURATION = 1, SHOTS_OUT = [{ t: 0 }];
VideoEncoder.prototype.encode = () => { throw new Error("test final reached encoder"); };
export function buildScene(canvas, width, height) {
  const ctx = canvas.getContext("2d"), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 100);
  camera.position.z = 5;
  const actor = new THREE.Group();
  actor.name = "steve";
  actor.soleNow = (_, out) => out.copy(actor.position);
  actor.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), new THREE.MeshBasicMaterial()));
  const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 0.1), new THREE.MeshBasicMaterial());
  wall.position.z = 2;
  scene.add(actor, wall);
  const draw = (t) => { actor.rotation.y = t >= 0.5 ? 2 : 0; ctx.fillRect(0, 0, width, height); };
  draw.tools = { scene, camera, renderer: new THREE.WebGLRenderer() };
  return draw;
}`;
  const runFinal = (source) => {
    writeFileSync(sceneFile, source);
    return film.render(
      "final",
      ["--chunks", "0", "--samples", "1", "--res", "1080", "--fresh-cache"],
      {},
      160000,
    );
  };

  const hidden = runFinal(sceneSource);
  assert.match(hidden.stdout, /not in the picture, not counted: steve 0\.50/);
  assert.match(hidden.stderr, /test final reached encoder/);

  const holed = `wall.material.onBeforeCompile = (s) => {
    s.vertexShader = "varying vec2 vCut;\\n" + s.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\\nvCut = position.xy;");
    s.fragmentShader = "varying vec2 vCut;\\n" + s.fragmentShader.replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\\nif (length(vCut) < 1.0) discard;");
  };`;
  const dithered = "Object.assign(wall.material, { alphaHash: true, opacity: 0.25 });";
  for (const seeThrough of [holed, dithered, "wall.visible = false;"]) {
    const shown = runFinal(sceneSource.replace("scene.add(actor, wall);", `${seeThrough} scene.add(actor, wall);`));
    assert.match(shown.stderr, /ERROR pops: 1 pop/, `${seeThrough}\n${shown.stdout}`);
    assert.match(shown.stdout + shown.stderr, /POP 0\.50 steve: root rotation 115°/);
  }
});
