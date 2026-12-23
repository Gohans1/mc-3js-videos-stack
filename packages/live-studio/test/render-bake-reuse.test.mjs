import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { STUDIO } from "../src/film.mjs";

const room = (body) => `import { bakeBounceLight, bounceBake } from "film-stage/bounce";
import * as THREE from "three";
import words from "./timeline/text.json";
import sound from "./timeline/audio.json";
export const DURATION = 6, SHOTS_OUT = [];
export const buildScene = async (canvas, W, H) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  renderer.autoClear = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 20);
  camera.position.set(0, 1.5, 1.9);
  const box = (w, h, d, x, y, z, material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial(material));
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  const texels = new Uint8Array(8).fill(255);
  const pattern = new THREE.DataTexture(texels, 2, 1);
  box(4, 0.2, 4, 0, -0.1, 0, { map: pattern });
  box(4, 3, 0.2, 0, 1.5, -2, { color: "#d8d8d8" });
  const wall = box(0.2, 3, 4, -2, 1.5, 0, { color: "#c03020" });
  const lamp = new THREE.PointLight(0xffffff, 12);
  lamp.position.set(0.5, 2.2, 0);
  scene.add(lamp);
  const sky = (color) => {
    const source = new THREE.Scene();
    source.background = new THREE.Color(color);
    return new THREE.PMREMGenerator(renderer).fromScene(source, 0, 0.1, 10, { size: 16 }).texture;
  };
  const skies = [sky("#606060"), sky("#205080")];
  wall.material.envMap = skies[0];
  renderer.shadowMap.enabled = true;
  const sun = new THREE.DirectionalLight(0xffffff, 0);
  sun.castShadow = true;
  scene.add(sun);
  renderer.render(scene, camera);
  sun.shadow.intensity = 0;
  sun.shadow.autoUpdate = false;
  const ink = document.createElement("canvas");
  ink.width = 256;
  ink.height = 64;
  const pen = ink.getContext("2d");
  pen.fillStyle = "#fff";
  pen.font = "40px sans-serif";
  pen.fillText(words.title, 8, 48);
  const caption = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(ink), transparent: true }));
  caption.position.y = -0.6;
  const over = new THREE.Scene().add(caption), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const bake = () => bakeBounceLight(renderer, scene, { center: [0, 1.5, 0], size: [4, 3, 4], spacing: 2, bounces: 1, cubemapSize: 8 });
  const show = () => { renderer.clear(); renderer.render(scene, camera); renderer.render(over, flat); };
  ${body}
};`;

const CHANGES = room(`const baked = new Map();
  return (t) => {
    const change = Math.floor(t);
    lamp.intensity = change === 1 ? 6 : 12;
    wall.material.color.set(change === 2 ? "#2040c0" : "#c03020");
    texels[0] = change === 3 ? 40 : 255;
    pattern.needsUpdate = true;
    wall.position.z = change === 4 ? 0.5 : 0;
    wall.material.envMap = skies[change === 5 ? 1 : 0];
    for (const light of baked.values()) light.grid.removeFromParent();
    if (!baked.has(change)) baked.set(change, bake());
    scene.add(baked.get(change).grid);
    show();
  };`);

const LOSES_ONCE = room(`const lose = (await (await fetch(words.ask)).text()) === "lose";
  const tell = bounceBake.onSlice;
  const drop = renderer.getContext().getExtension("WEBGL_lose_context");
  bounceBake.onSlice = (label) => {
    tell?.(label);
    if (lose) drop.loseContext();
  };
  bake();
  return show;`);

const TWO_ROOMS = room(`const tint = { value: new THREE.Color("#80c080") };
  const paint = new THREE.MeshStandardMaterial({ color: "#c03020" });
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.tint = tint;
    shader.uniforms.scale = { value: words.scale };
    shader.fragmentShader = "uniform vec3 tint; uniform float scale;\\n" +
      shader.fragmentShader.replace("#include <color_fragment>", "diffuseColor.rgb *= tint * scale;");
  };
  wall.material = paint;
  wall.customDistanceMaterial = new THREE.MeshDistanceMaterial();
  wall.castShadow = lamp.castShadow = true;
  lamp.shadow.mapSize.set(16, 16);
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(bake().grid, bake().grid);
  return show;`);

function makeFilm(t, scene, words) {
  const dir = mkdtempSync(join(tmpdir(), "render-bake-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 }));
  for (const sub of ["src/timeline", "node_modules", "assets/public"])
    mkdirSync(join(dir, sub), { recursive: true });
  symlinkSync(resolve(STUDIO, "../film-stage"), join(dir, "node_modules/film-stage"), "junction");
  const file = (name, text) => writeFileSync(join(dir, name), text);
  file("package.json", JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }));
  file("src/edit.json", JSON.stringify({ end: 6 }));
  file("src/edit.ts", 'export { EDIT } from "live-studio/edit";\n');
  file("src/timeline/audio.json", JSON.stringify({ beds: [{ file: "room.wav" }], sfx: [] }));
  file("src/timeline/text.json", JSON.stringify(words));
  file("src/scene.ts", scene);
  const render = async (...args) => {
    const child = spawn("bun", [join(STUDIO, "render.mjs"), ...args], {
      cwd: dir,
      timeout: 240_000,
      env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1", LIVE_GPU_LOCK: join(dir, "gpu.lock") },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const [status] = await once(child, "close");
    assert.equal(status, 0, output);
    return output;
  };
  const still = (second) => readFileSync(join(dir, `renders/still_${second}s.jpg`));
  return { file, render, still };
}

const count = (text, part) => text.split(part).length - 1;

test("a bake is reused only where the scene it sees is the same", { timeout: 900_000 }, async (t) => {
  const { file, render, still } = makeFilm(t, CHANGES, { title: "before" });

  assert.doesNotMatch(await render("stills", "--at", "0.5"), /reused/);

  const after = [1.5, 2.5, 3.5, 4.5, 5.5];
  const changed = await render("stills", "--at", after.join(), "--keep");
  const drawn = after.map(still);
  await render("stills", "--at", after.join(), "--redraw", "--keep");
  assert.deepEqual(after.map(still), drawn);
  assert.doesNotMatch(changed, /reused/);
  assert.equal(count(changed, "bounce light baked"), 5, changed);

  assert.match(await render("stills", "--at", "1.7", "--keep"), /bounce light reused/);
  const reused = still(1.7);
  assert.doesNotMatch(await render("stills", "--at", "1.7", "--redraw", "--keep"), /reused/);
  assert.deepEqual(still(1.7), reused);

  assert.match(await render("clip", "--span", "0.6,0.8"), /bounce light reused/);
  assert.match(await render("stills", "--at", "0.7", "--keep"), /bounce light reused/);

  file("src/timeline/text.json", JSON.stringify({ title: "after the edit" }));
  assert.match(await render("stills", "--at", "0.9", "--keep"), /bounce light reused/);
  assert.notDeepEqual(still(0.9), still(0.5));
});

test("every bake of a film with two rooms is reused, until a hook's own uniform changes", { timeout: 900_000 }, async (t) => {
  const { file, render } = makeFilm(t, TWO_ROOMS, { scale: 1 });
  const baked = /of it bounce light \(/;

  assert.match(await render("stills", "--at", "1"), baked);
  for (const at of ["2", "3"]) assert.doesNotMatch(await render("stills", "--at", at), baked);

  file("src/timeline/text.json", JSON.stringify({ scale: 0.5 }));
  const changed = await render("stills", "--at", "4");
  assert.match(changed, baked);
  assert.doesNotMatch(changed, /reused/);
});

test("a bake made while the GPU context was lost is not kept", { timeout: 600_000 }, async (t) => {
  let asked = 0;
  const server = createServer((_, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.end(asked++ ? "keep" : "lose");
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const ask = `http://127.0.0.1:${server.address().port}/`;
  const { render, still } = makeFilm(t, LOSES_ONCE, { title: "", ask });

  const retried = await render("stills", "--at", "1");
  assert.match(retried, /CONTEXT_LOST/);
  assert.doesNotMatch(retried, /reused/);
  const drawn = still(1);
  assert.doesNotMatch(await render("stills", "--at", "1", "--redraw"), /reused/);
  assert.deepEqual(still(1), drawn);
});
