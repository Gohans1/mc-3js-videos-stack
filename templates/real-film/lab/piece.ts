import { loadSky } from "film-stage/assets";
import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { setupLookdev } from "../src/lookdev";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const MODULES = import.meta.glob("../src/**/*.ts");
const USAGE =
  "bun run render stills --entry lab/piece.ts --lab module=src/<file>.ts --lab load=<export>";

const { W, H, lab = {} } = (await config()) as {
  W: number;
  H: number;
  lab?: Record<string, string>;
};
const open = MODULES[`../${lab.module}`];
if (!open)
  throw new Error(
    `${USAGE}: no module ${lab.module ?? "given"}, this film has ${Object.keys(MODULES)
      .map((path) => path.slice(3))
      .join(", ")}`,
  );
const exported = (await open()) as Record<string, unknown>;
const load = exported[lab.load ?? ""];
if (typeof load !== "function") {
  const functions = Object.keys(exported).filter((name) => typeof exported[name] === "function");
  throw new Error(
    `${USAGE}: ${lab.module} exports no function ${lab.load ?? "(none given)"}, it has ${functions.join(", ") || "none"}`,
  );
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, W / H, 0.05, 2000);
const look = setupLookdev({
  canvas: canvas(),
  width: W,
  height: H,
  scene,
  camera,
  profile: "photoreal",
});
const hdri = lab.sky ?? "demo/sky.hdr";
const sky = await loadSky(look.renderer, hdri, { sun: "key", backdrop: "sphere" }).catch(
  (cause: Error) => {
    throw new Error(
      `no sky from ${hdri} (${cause.message}): pass --lab sky=<an .hdr under assets/public/>`,
      { cause },
    );
  },
);
sky.apply?.(scene);

let made;
try {
  made = await load();
} catch (cause) {
  if (!load.length) throw cause;
  throw new Error(
    `${lab.load}() failed and this page calls it with no arguments: if it needs some, export a no-argument wrapper in ${lab.module} and load that. It threw: ${(cause as Error).message}`,
    { cause },
  );
}
const piece: unknown = made instanceof THREE.Object3D ? made : made?.group;
if (!(piece instanceof THREE.Object3D))
  throw new Error(`${lab.load}() must return an Object3D or { group }`);
if (lab.t !== undefined) made.update?.(Number(lab.t));
scene.add(piece);
piece.updateMatrixWorld(true);
const box = new THREE.Box3();
const part = new THREE.Box3();
piece.traverseVisible((node) => {
  if (node instanceof THREE.Mesh) box.union(part.setFromObject(node));
});
if (box.isEmpty())
  throw new Error(
    `${lab.load}() returned no visible mesh: if its meshes show only once animated, pass --lab t=<s>`,
  );
const size = box.getSize(new THREE.Vector3());
const centre = box.getCenter(new THREE.Vector3());
const radius = size.length() / 2;
const shown = (v: THREE.Vector3) => v.toArray().map((n) => n.toFixed(2));
await log(`piece size ${shown(size)} m, centre ${shown(centre)}, lowest y ${box.min.y.toFixed(2)}`);

const { key: sun, fill, rim, hemisphere } = look.lightingRig;
fill.visible = rim.visible = hemisphere.visible = false;
sun.color.set(sky.sun.hard ? sky.sun.color : "#ffffff");
sun.intensity = sky.sun.hard ? sky.sun.intensity : 1.5;
sun.position.setFromSphericalCoords(
  radius * 4,
  THREE.MathUtils.degToRad(90 - Math.max(20, sky.sun.elevation)),
  THREE.MathUtils.degToRad(sky.sun.azimuth),
);
sun.position.add(centre);
sun.target.position.copy(centre);
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = Math.min(0.02, radius * 0.003);
const reach = radius * 1.5;
Object.assign(sun.shadow.camera, {
  left: -reach,
  right: reach,
  top: reach,
  bottom: -reach,
  near: radius,
  far: radius * 8,
});
sun.shadow.camera.updateProjectionMatrix();
camera.near = Math.min(0.05, radius / 10);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(radius * 40, radius * 40).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x55585b, roughness: 0.95 }),
);
floor.position.set(centre.x, Number(lab.floor ?? 0), centre.z);
floor.receiveShadow = true;
scene.add(floor);

const rise = Math.tan(THREE.MathUtils.degToRad(15));
const corners = Array.from({ length: 8 }, (_, i) =>
  new THREE.Vector3(
    i & 1 ? box.max.x : box.min.x,
    i & 2 ? box.max.y : box.min.y,
    i & 4 ? box.max.z : box.min.z,
  ).sub(centre),
);
const around = Object.entries({
  front: [0, 0.25, 1],
  side: [1, 0.25, 0],
  quarter: [0.8, 0.55, 1],
  top: [0, 1, 0.02],
}).map(([name, way]) => {
  const back = new THREE.Vector3().fromArray(way).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const away = Math.max(
    ...corners.map(
      (c) =>
        c.dot(back) +
        (1.1 * Math.max((Math.abs(c.dot(right)) * H) / W, Math.abs(c.dot(up)))) / rise,
    ),
  );
  const eye = back.multiplyScalar(away).add(centre);
  return `${name}:${[...eye.toArray(), ...centre.toArray(), 30].join(",")}`;
});

for (const spec of lab.views?.split(";") ?? around) {
  const [name, numbers = ""] = spec.split(":");
  const [px, py, pz, lx, ly, lz, fov = 30] = numbers.split(",").map(Number);
  if (![px, py, pz, lx, ly, lz, fov].every(Number.isFinite))
    throw new Error(`--lab views=name:px,py,pz,lx,ly,lz,fov;name:... (got ${spec})`);
  camera.position.set(px!, py!, pz!);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.lookAt(lx!, ly!, lz!);
  camera.updateMatrixWorld();
  look.post.syncCamera(camera);
  look.post.render(camera);
  look.post.render(camera);
  await still(`${lab.tag ?? "piece"}_${name}.jpg`, canvas());
}
await done();
