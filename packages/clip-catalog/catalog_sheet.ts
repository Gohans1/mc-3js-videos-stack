import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { DEG, loadBody, loadClip } from "./stage";

const COLUMNS = 4;
const ROWS = 2;
const POSES = COLUMNS * ROWS;
const WIDTH = 1280;
const HEIGHT = 720;

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const lib = lab.lib ?? "mixamo";
if (!lab.clips) throw new Error("name the clips: --lab lib=ual1 --lab clips=Walk_Loop,Idle_Loop");
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");
const renderer = new THREE.WebGLRenderer({
  canvas: element,
  antialias: true,
  preserveDrawingBuffer: true,
});
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setScissorTest(true);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa3ad);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(2, 4, 3);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshStandardMaterial({ color: 0x6f7780 }),
);
floor.rotation.x = -Math.PI / 2;
const body = await loadBody(lab.who);
body.person.traverse((o) => {
  o.frustumCulled = false;
});
scene.add(
  new THREE.HemisphereLight(0xffffff, 0x777777, 2.4),
  sun,
  floor,
  new THREE.GridHelper(40, 40, 0xd5dbe2, 0xb4bcc6),
  body.person,
);

const [wide, high] = [WIDTH / COLUMNS, HEIGHT / ROWS];
const camera = new THREE.PerspectiveCamera(32, wide / high, 0.05, 60);
const up = new THREE.Vector3(0, 1, 0);

function frameHim() {
  const box = body.bounds();
  box.min.y = Math.min(box.min.y, 0);
  const look = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  const from = new THREE.Vector3(0, 0, 1).applyQuaternion(body.turn("Hips")).setY(0);
  if (from.lengthSq() < 1e-4) from.set(0, 0, 1);
  from.normalize().applyAxisAngle(up, Math.PI / 4);
  camera.position
    .copy(look)
    .addScaledVector(from, (0.5 * size) / camera.aspect / Math.tan(camera.fov / 2 / DEG))
    .addScaledVector(up, 0.25 * size);
  camera.lookAt(look);
}

async function sheet(name: string) {
  const clip = await loadClip(body, `${lib}/${name}`);
  try {
    for (let k = 0; k < POSES; k++) {
      clip.show(Math.round((k * (clip.frames - 1)) / (POSES - 1)));
      frameHim();
      const x = (k % COLUMNS) * wide;
      const y = (ROWS - 1 - Math.floor(k / COLUMNS)) * high;
      renderer.setViewport(x, y, wide, high);
      renderer.setScissor(x, y, wide, high);
      renderer.render(scene, camera);
    }
    await still(`sheet_${lib}__${name}.jpg`, element as HTMLCanvasElement);
  } finally {
    clip.leave();
  }
}

for (const name of lab.clips.split(","))
  await sheet(name).catch((e: unknown) =>
    log(`SHEET FAIL ${lib}/${name}: ${e instanceof Error ? e.message : String(e)}`),
  );
await done();
