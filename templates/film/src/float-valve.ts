import type { AssetsInput } from "block-model-renderer";
import { createOutlineHighlight } from "film-stage/highlight";
import { createPhysicalMaterial } from "film-stage/surfaces";
import { createMinecraftWater } from "mc-assets/environment";
import { animatedTexture } from "mc-assets/model";
import * as THREE from "three";

import { floatValveAt } from "./float-valve-motion";

export async function makeFloatValve(sources: AssetsInput) {
  const tank = new THREE.Group();
  tank.name = "Float tank";
  tank.position.set(4.24, 0.06, 3.67);
  const steel = createPhysicalMaterial("brushed-metal", { color: "#243a48", metalness: 0.42 });
  const edge = createPhysicalMaterial("matte-plastic", { color: "#d0e0ec", roughness: 0.4 });
  const brass = createPhysicalMaterial("brass", { color: "#ffaa43" });
  const orange = createPhysicalMaterial("glossy-plastic", { color: "#ffb133" });

  function box(
    group: THREE.Group,
    material: THREE.Material,
    size: [number, number, number],
    at: [number, number, number],
  ) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...at);
    mesh.castShadow = mesh.receiveShadow = !material.transparent;
    group.add(mesh);
    return mesh;
  }

  box(tank, steel, [2, 0.14, 1.0], [0, 0.1, 0]);
  box(tank, steel, [2, 1.54, 0.12], [0, 0.88, -0.44]);
  for (const x of [-0.94, 0.94]) {
    box(tank, steel, [0.12, 1.54, 0.96], [x, 0.88, 0]);
    box(tank, edge, [0.12, 0.045, 0.99], [x, 1.66, 0]);
    box(tank, edge, [0.09, 1.53, 0.033], [x, 0.89, 0.49]);
  }
  let highlight: ReturnType<typeof createOutlineHighlight> | undefined;
  const disposeTankMeshes = () => {
    highlight?.dispose();
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>([steel, edge, brass, orange]);
    tank.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.geometry) geos.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) if (m) mats.add(m);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    tank.removeFromParent();
  };
  let surfaceGeo: THREE.BufferGeometry | null = null;
  let surface: Awaited<ReturnType<typeof createMinecraftWater>> | null = null;
  let flowing: Awaited<ReturnType<typeof animatedTexture>> | null = null;
  try {
  const front = box(tank, steel, [1.78, 0.43, 0.045], [0, 0.35, 0.48]);
  const notch = box(tank, edge, [1.8, 0.062, 0.034], [0, 0.57, 0.51]);
  const glass = box(
    tank,
    createPhysicalMaterial("clear-glass", { color: "#cde4ea", opacity: 0.18 }),
    [1.78, 1.06, 0.025],
    [0, 1.115, 0.49],
  );
  glass.renderOrder = 2;
  const upperRim = box(tank, edge, [1.8, 0.045, 0.045], [0, 1.66, 0.49]);
  surfaceGeo = new THREE.PlaneGeometry(1.74, 0.83).rotateX(-Math.PI / 2);
  const [surfaceRes, flowingRes] = await Promise.allSettled([
    createMinecraftWater(sources, {
      geometry: surfaceGeo,
    }),
    animatedTexture(sources, "block/water_flow"),
  ]);
  if (surfaceRes.status === "fulfilled") surface = surfaceRes.value;
  if (flowingRes.status === "fulfilled") flowing = flowingRes.value;
  if (surfaceRes.status === "rejected" || flowingRes.status === "rejected") {
    throw surfaceRes.status === "rejected" ? surfaceRes.reason : (flowingRes as PromiseRejectedResult).reason;
  }
  const liveSurface = surface!;
  const liveFlowing = flowing!;
  const water = new THREE.MeshLambertMaterial({
    color: liveSurface.material.color,
    transparent: true,
    depthWrite: false,
    map: liveFlowing.frames[0] ?? null,
  });
  tank.add(liveSurface.mesh);
  const waterBody = box(tank, water, [1.74, 1, 0.83], [0, 0.5, 0]);

  const lever = new THREE.Group();
  lever.position.set(0.76, 1.51, 0.09);
  tank.add(lever);
  box(lever, brass, [1.25, 0.055, 0.065], [-0.55, 0, 0]);
  for (const offset of [-0.056, 0.056]) {
    box(tank, edge, [0.19, 0.105, 0.036], [0.85, lever.position.y, lever.position.z + offset]);
  }
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.158, 10), brass);
  axle.rotation.x = Math.PI / 2;
  axle.position.copy(lever.position);
  tank.add(axle);
  const float = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), orange);
  float.position.x = -1.15;
  float.castShadow = true;
  lever.add(float);

  const inlet = new THREE.Group();
  inlet.name = "Inlet valve";
  inlet.position.set(0.48, 1.76, 0.09);
  tank.add(inlet);
  box(inlet, brass, [0.21, 0.18, 0.18], [0, 0, 0]);
  const outlet = new THREE.Mesh(
    new THREE.CylinderGeometry(0.059, 0.056, 0.10, 12, 1, true),
    brass,
  );
  outlet.position.set(0.134, -0.079, -0.1);
  outlet.castShadow = true;
  inlet.add(outlet);
  const outletLip = new THREE.Mesh(new THREE.RingGeometry(0.041, 0.056, 12), brass);
  outletLip.rotation.x = Math.PI / 2;
  outletLip.position.copy(outlet.position);
  outletLip.position.y -= 0.05;
  inlet.add(outletLip);
  box(tank, brass, [0.13, 0.1, 0.48], [0.48, 1.83, -0.16]);
  box(tank, brass, [0.13, 0.39, 0.13], [0.48, 1.98, -0.42]);
  box(lever, orange, [0.08, 0.07, 0.085], [-0.28, 0, 0]);
  const link = box(tank, brass, [0.038, 1, 0.038], [0, 0, 0]);
  const armPin = new THREE.Vector3();
  const plugPin = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const seatHeight = -0.15;
  const closed = floatValveAt(0).lever;
  const plug = box(inlet, orange, [0.09, 0.12, 0.09], [0, -0.14, 0]);
  const stream = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1, 0.055), water);
  inlet.add(stream);
  const liveHighlight = createOutlineHighlight(plug, { mode: "rim", color: "#76e0f5", intensity: 1.35 });
  highlight = liveHighlight;
  const sealCue = [{ start: 10.55, end: 11.55, rampIn: 0.1, rampOut: 0.22 }];

  function draw(t: number) {
    const { level, lever: angle, flow } = floatValveAt(t);
    const section = t >= 7 && t < 14;
    front.visible = notch.visible = glass.visible = upperRim.visible = !section;
    waterBody.scale.y = level - 0.17;
    waterBody.position.y = (level + 0.17) / 2;
    liveSurface.mesh.position.y = level;
    liveSurface.update(t);
    water.map = liveFlowing.frames[liveFlowing.frameAt(t)] ?? water.map;
    lever.rotation.z = angle;
    const travel = 0.28 * (Math.sin(angle) - Math.sin(closed));
    plug.position.y = seatHeight - travel;
    armPin.set(-0.28 * Math.cos(angle), -0.28 * Math.sin(angle), 0).add(lever.position);
    plugPin.copy(inlet.position).add(plug.position);
    plugPin.y -= 0.06;
    direction.subVectors(plugPin, armPin);
    link.position.lerpVectors(armPin, plugPin, 0.5);
    link.scale.y = direction.length();
    link.quaternion.setFromUnitVectors(up, direction.normalize());
    const length = inlet.position.y + outletLip.position.y - level;
    stream.visible = flow > 0;
    stream.position.copy(outletLip.position);
    stream.position.y -= length / 2;
    stream.scale.set(Math.sqrt(flow), length, Math.sqrt(flow));
    liveHighlight.apply(t, sealCue);
  }

  draw(0);
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    liveSurface.dispose();
    surfaceGeo?.dispose();
    liveFlowing.dispose();
    disposeTankMeshes();
  }
  return { group: tank, inlet, draw, dispose };
  } catch (err) {
    surface?.dispose();
    surfaceGeo?.dispose();
    flowing?.dispose();
    disposeTankMeshes();
    throw err;
  }
}
