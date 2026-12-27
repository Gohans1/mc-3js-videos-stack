import { canvas, config, done, log, still } from "live-studio/lab";
import { castPerson, motionLibrary, perform } from "real-actor/perform";
import * as THREE from "three";

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
if (!lab.clips) throw new Error("name the clips: --lab clips=walking,sitting-idle");
const names = lab.clips.split(",");
const LIBRARIES: Record<string, string> = {
  ual1: "motion/ual1/AnimationLibrary_Godot_Standard.gltf",
  ual2: "motion/ual2/UAL2_Standard.glb",
};
const fileOf = (name: string) => {
  const [, library = "", own = name] = /^(mixamo|ual1|ual2)\/(.+)$/.exec(name) ?? [];
  if (LIBRARIES[library]) return [LIBRARIES[library], own];
  return library || !name.includes("/") ? [`motion/mixamo/${own}.fbx`] : name.split("#");
};
const COLS = 9;
const ROWS = Number(lab.rows ?? Math.min(7, names.length));
const CELL_W = 1.5;
const CELL_H = 2.35;
const PX_PER_M = 147;
const width = COLS * CELL_W;
const height = ROWS * CELL_H;

const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");
const renderer = new THREE.WebGLRenderer({ canvas: element, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(Math.round(width * PX_PER_M), Math.round(height * PX_PER_M), false);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa3ad);
scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.4));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(4, 8, 12);
scene.add(sun);

const camera = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.1, 100);
camera.position.set(0, 0, 40);

for (let page = 0; page * ROWS < names.length; page++) {
  const sheet = new THREE.Group();
  scene.add(sheet);
  for (const [row, spec] of names.slice(page * ROWS, (page + 1) * ROWS).entries()) {
    const [name = "", a, b] = spec.split("@");
    const [file = "", clip] = fileOf(name);
    const motion = await motionLibrary(file);
    for (let col = 0; col < COLS; col++) {
      const person = await castPerson(lab.who ?? "cast/Male_Adult_08.glb");
      const act = perform(
        person,
        { a: { motion, ...(clip ? { clip } : {}), once: true } },
        [{ t: 0, at: [0, 0], act: "a" }],
        { quiet: true },
      );
      const from = Number(a ?? 0);
      const to = Number(b ?? 0) || act.facts.a!.duration;
      act.at(Math.min(from + ((to - from) * col) / (COLS - 1), to - 0.01));
      if (col === 0)
        await log(`sheet ${page} row ${row + 1}: ${name} ${from}-${to.toFixed(2)} s, ${((to - from) / (COLS - 1)).toFixed(2)} s per cell`);
      if (lab.keep !== "1") person.position.set(0, person.position.y, 0);
      const cell = new THREE.Group().add(person);
      cell.rotation.y = Number(lab.turn ?? Math.PI / 2);
      cell.position.set((col - (COLS - 1) / 2) * CELL_W, height / 2 - (row + 1) * CELL_H + 0.2, 0);
      sheet.add(cell);
    }
  }
  sheet.traverse((o) => {
    if (o instanceof THREE.Mesh) o.frustumCulled = false;
  });
  renderer.render(scene, camera);
  await still(`clips_${page}.jpg`, element);
  sheet.removeFromParent();
}
await done();
