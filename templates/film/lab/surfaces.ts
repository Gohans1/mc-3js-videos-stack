import { createOutlineHighlight } from "film-stage/highlight";
import {
  createCausticsPlane,
  createFlame,
  createPhysicalMaterial,
  createWaterSurface,
  createXRayMaterial,
} from "film-stage/surfaces";
import * as THREE from "three";

import { floor, type LabSize, makeStage } from "./stage";

export async function surfaces(size: LabSize) {
  const stage = makeStage(size);
  let accent: ReturnType<typeof createOutlineHighlight> | null = null;
  let xray: ReturnType<typeof createXRayMaterial> | null = null;
  let water: ReturnType<typeof createWaterSurface> | null = null;
  let caustics: ReturnType<typeof createCausticsPlane> | null = null;
  let fire: ReturnType<typeof createFlame> | null = null;
  try {
    const { scene, camera } = stage;
    floor(scene);
    camera.position.set(0.9, 2.85, 6.5);
    camera.lookAt(0, 0.72, 0);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 10);
    const metal = createPhysicalMaterial("brushed-metal", {
      color: "#b0c6cb",
      clippingPlanes: [plane],
      side: THREE.DoubleSide,
    });
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.69, 0.69, 1.63, 40), metal);
    shell.position.set(0, 0.86, -0.09);
    const cap = new THREE.Mesh(
      new THREE.PlaneGeometry(1.38, 1.63),
      new THREE.MeshStandardMaterial({ color: "#237a87", roughness: 0.72 }),
    );
    cap.position.set(0, 0.86, -0.09);
    xray = createXRayMaterial({ rimColor: "#64dffa", coreColor: "#247a90", doubleSide: true });
    const skin = new THREE.Mesh(shell.geometry, xray);
    skin.position.copy(shell.position);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 26, 15),
      createPhysicalMaterial("brass", { color: "#efaf40" }),
    );
    core.position.set(0.02, 0.9, 0.04);
    scene.add(shell, skin, cap, core);
    accent = createOutlineHighlight(core, { mode: "rim", color: "#ffe65b" });

    water = createWaterSurface({ preset: "pool", size: [1.12, 1.3], y: 0.055 });
    water.mesh.position.set(-0.64, 0.055, 0.95);
    scene.add(water.mesh);
    caustics = createCausticsPlane({ size: 1.12, y: 0.07 });
    caustics.mesh.position.set(-0.64, 0.07, 0.95);
    scene.add(caustics.mesh);
    fire = createFlame({ width: 0.55, height: 0.81 });
    fire.mesh.position.set(0.85, 0, 0.98);
    const fireLight = new THREE.PointLight("#ffa45b", 4.8, 2.8, 2);
    fireLight.position.set(0.84, 0.51, 0.96);
    scene.add(fire.mesh, fireLight);

    for (const [name, t] of [
      ["materials", 0.25],
      ["section", 1.25],
      ["xray", 2.25],
    ] as const) {
      plane.constant = t < 1 ? 10 : -0.09;
      shell.visible = t < 2;
      cap.visible = t >= 1 && t < 2;
      skin.visible = t >= 2;
      core.visible = t >= 1;
      accent.set(t >= 2 ? 0.8 : 0);
      xray.update(t);
      water.update(t);
      caustics.update(t);
      fire.update(t);
      stage.picture();
      await stage.still(`surfaces-${name}.png`);
    }
    stage.key.color.set("#ffd0a0");
    stage.key.position.set(2.5, 4, -3);
    stage.fill.intensity = 0.75;
    stage.picture();
    await stage.still("surfaces-warm-rim.png");
    const grade = { basic: { saturation: -45, temp: -25 } };
    await stage.post.layerAdjust.prepare([grade]);
    stage.picture();
    stage.post.layerAdjust([{ grade }], 0.5);
    await stage.still("surfaces-cool-grade.png");
  } finally {
    accent?.dispose();
    xray?.dispose();
    water?.dispose();
    caustics?.dispose();
    fire?.dispose();
    stage.dispose();
  }
}
