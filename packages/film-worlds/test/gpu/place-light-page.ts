import { createLightingRig } from "film-stage/lights";
import * as THREE from "three";

import type { Area as AirportArea } from "../../src/airport/area";
import { lightArea as lightAirport } from "../../src/airport/light";
import type { Area as KoreaArea } from "../../src/korea-border/area";
import { lightArea as lightKorea } from "../../src/korea-border/light";

const SIZE = 64;
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE, false);
const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 20);
camera.position.set(0, 1.5, 1.9);
camera.lookAt(0, 1, 0);

function room() {
  const group = new THREE.Group();
  const loose = new THREE.Group();
  const cast = new THREE.Group();
  const walls = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 4), new THREE.MeshStandardMaterial({ color: 0x999999, side: THREE.BackSide }));
  walls.position.y = 1.5;
  const lamp = new THREE.Mesh(new THREE.PlaneGeometry(3, 2), new THREE.MeshBasicMaterial({ color: 0x888888 }));
  lamp.position.set(-1.9, 1.5, 0);
  lamp.rotation.y = Math.PI / 2;
  const standIn = new THREE.Mesh(new THREE.SphereGeometry(0.4, 32, 16), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
  standIn.position.y = 1;
  cast.add(standIn);
  loose.add(cast);
  group.add(walls, lamp, loose);
  const box = { min: [-2, 0, -2] as [number, number, number], max: [2, 3, 2] as [number, number, number] };
  return { name: "room", group, loose, cast, fixed: [], still: [], objects: [], room: box, probes: { ...box, spacing: [2, 2, 2] as [number, number, number] }, spacing: 2, eye: [0, 1.5, 1] as [number, number, number], exposure: 1, daylight: "day" as const, outside: {}, baked: false, rooms: [], update() {}, dispose() {} };
}

const PLACES = {
  airport: (scene: THREE.Scene, area: AirportArea) => lightAirport(renderer, scene, area, null, [area.cast]),
  "korea-border": (scene: THREE.Scene, area: KoreaArea) => lightKorea(renderer, scene, area, null, [], [area.cast]),
};

Object.assign(window, {
  ballInRoom: (place: keyof typeof PLACES, filmLamps: boolean) => {
    const scene = new THREE.Scene();
    const area = room();
    scene.add(area.group);
    const rig = createLightingRig(scene);
    const lamps = [rig.key, rig.fill, rig.rim, rig.hemisphere, rig.ambient];
    for (const lamp of lamps) lamp.visible = filmLamps;
    const light = PLACES[place](scene, area);
    const given = lamps.every((lamp) => lamp.visible === filmLamps);
    for (const lamp of lamps) lamp.visible = false;
    light.activate(scene);
    renderer.render(scene, camera);
    const pixel = new Uint8Array(4);
    const gl = renderer.getContext();
    gl.readPixels(SIZE / 2, SIZE / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    light.dispose();
    return { ball: pixel[1]!, given };
  },
});
