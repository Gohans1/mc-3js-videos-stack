import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createBanknote,
  createCashBrick,
  createMemoStack,
  createPoleBill,
  createReportPage,
  createSilverGelatinPrint,
} from "../src/documents";
import { createCrtTv, createExternalSSD } from "../src/electronics";
import {
  createCoffeeTable,
  createDiamondRug,
  createDiningBooth,
  createFuton,
  createKamidana,
  createKotatsu,
  createLampShade,
  createPendantLamp,
} from "../src/home";
import {
  createAcousticCeiling,
  createBattenWall,
  createBookRow,
  createClosedDoor,
  createOpenCarton,
  createPressDesk,
  createShelfSprigs,
  createSkirtingBoard,
  fillBookShelf,
} from "../src/office";
import {
  createCampTent,
  createCaptureNet,
  createGardenHose,
  createHideHut,
  createRope,
  createTrackerTag,
  createWaterJet,
  createWebbing,
  createWoodenPier,
} from "../src/outdoor-kit";

function expectFiniteBox(obj: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3().setFromObject(obj);
  expect(box.isEmpty()).toBe(false);
  expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.x)).toBe(true);
  expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
  expect(Number.isFinite(box.min.z) && Number.isFinite(box.max.z)).toBe(true);
  return box;
}

describe("upgraded office, electronics, home, documents, and outdoor-kit props", () => {
  test("office architectural and shelf upgrades build with accurate metrics", () => {
    const ceiling = createAcousticCeiling({ width: 4, depth: 4 });
    expectFiniteBox(ceiling.group);
    ceiling.dispose();

    const batten = createBattenWall({ width: 3, height: 2.5 });
    expectFiniteBox(batten.group);
    expect(batten.frontZ).toBeGreaterThan(0);
    batten.dispose();

    const door = createClosedDoor();
    expectFiniteBox(door.group);
    door.dispose();

    const skirt = createSkirtingBoard({ length: 3 });
    expectFiniteBox(skirt);

    const carton = createOpenCarton({ width: 0.4, height: 0.3, depth: 0.3, label: "DOCS" });
    expectFiniteBox(carton.group);
    carton.dispose();

    const row = createBookRow({ count: 5 });
    expectFiniteBox(row.group);
    row.dispose();

    const sprigs = createShelfSprigs({ height: 0.25, stems: 5 });
    expectFiniteBox(sprigs.group);
    sprigs.dispose();

    const filled = fillBookShelf({ items: [{ books: 4 }, { binders: 2 }, { vase: true, sprigs: 3 }] });
    expectFiniteBox(filled.group);
    filled.dispose();

    const desk = createPressDesk();
    expectFiniteBox(desk.group);
    expect(desk.topY).toBeGreaterThan(0.5);
    desk.dispose();
  });

  test("electronics upgrades toggle LED emissive state cleanly", () => {
    const ssd = createExternalSSD({ ledOn: true });
    expectFiniteBox(ssd.group);
    let ssdMat: THREE.MeshStandardMaterial | undefined;
    ssd.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const m = obj.material as THREE.MeshStandardMaterial;
      if (m.name === "SSDStatusLED") ssdMat = m;
    });
    expect(ssdMat).toBeDefined();
    expect(ssdMat!.emissiveIntensity).toBeCloseTo(1.8, 5);
    ssd.setLed(false);
    expect(ssdMat!.emissiveIntensity).toBe(0);
    ssd.setLed(true);
    expect(ssdMat!.emissiveIntensity).toBeCloseTo(1.8, 5);
    ssd.dispose();

    const crt = createCrtTv({ width: 0.52, emissiveIntensity: 0.9, antenna: true });
    expectFiniteBox(crt.group);
    crt.dispose();
  });

  test("home upgrades update kotatsu hang morphs and Pastifact dining booth/pendant build cleanly", () => {
    const kotatsu = createKotatsu({ width: 0.9, height: 0.42 });
    expectFiniteBox(kotatsu.group);
    const quilt = kotatsu.group.getObjectByName("KotatsuQuilt") as THREE.Mesh;
    expect(quilt.morphTargetInfluences![0]).toBe(0);
    kotatsu.hang(0.5);
    expect(quilt.morphTargetInfluences![0]).toBeCloseTo(0.5, 5);
    kotatsu.hang(2);
    expect(quilt.morphTargetInfluences![0]).toBe(1);
    kotatsu.dispose();

    const kamidana = createKamidana();
    expectFiniteBox(kamidana.group);
    kamidana.dispose();

    const futon = createFuton({ folded: false, sleeperBump: true });
    expectFiniteBox(futon.group);
    futon.dispose();

    const rug = createDiamondRug();
    expectFiniteBox(rug.group);
    rug.dispose();

    const shade = createLampShade();
    expectFiniteBox(shade.group);
    shade.dispose();

    const coffee = createCoffeeTable();
    expectFiniteBox(coffee.group);
    coffee.dispose();

    const booth = createDiningBooth({ width: 1.5, height: 0.98 });
    expectFiniteBox(booth.group);
    booth.dispose();

    const lamp = createPendantLamp({ drop: 0.5, bulbEmissiveIntensity: 1.2 });
    expectFiniteBox(lamp.group);
    lamp.dispose();
  });

  test("documents upgrades use uniform-parameterized silver-gelatin shader and support setReveal", () => {
    const memo = createMemoStack();
    expectFiniteBox(memo.group);
    memo.dispose();

    const report = createReportPage({ title: "CONFIDENTIAL", bars: [0.8, 0.5, 0.9] });
    expectFiniteBox(report.mesh);
    report.dispose();

    const note = createBanknote();
    expectFiniteBox(note.mesh);
    note.dispose();

    const brick = createCashBrick({ bundles: 2 });
    expectFiniteBox(brick.group);
    brick.dispose();

    const bill = createPoleBill({ kind: "rent" });
    expectFiniteBox(bill.mesh);
    bill.dispose();

    const printA = createSilverGelatinPrint({ width: 0.24, height: 0.36, rim: 0.012, seed: 1 });
    const printB = createSilverGelatinPrint({ width: 0.3, height: 0.4, rim: 0.03, seed: 2 });
    expectFiniteBox(printA.mesh);
    const matA = printA.mesh.material as THREE.MeshPhysicalMaterial;
    const matB = printB.mesh.material as THREE.MeshPhysicalMaterial;
    expect(matA.customProgramCacheKey()).toBe(matB.customProgramCacheKey());

    const stubShader = {
      vertexShader: "",
      fragmentShader: "#include <map_pars_fragment>\n#include <map_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    const stubShaderB = {
      vertexShader: "",
      fragmentShader: "#include <map_pars_fragment>\n#include <map_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    matA.onBeforeCompile(stubShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    matB.onBeforeCompile(stubShaderB as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    printA.setReveal({ zoom: 0.65, sweep: 0.4 });
    expect(stubShader.uniforms.uZoom?.value).toBeCloseTo(0.65, 5);
    expect(stubShader.uniforms.uSweep?.value).toBeCloseTo(0.4, 5);
    expect((stubShader.uniforms.uRim!.value as THREE.Vector2).x).toBeCloseTo(0.012 / 0.24, 5);
    expect((stubShaderB.uniforms.uRim!.value as THREE.Vector2).x).toBeCloseTo(0.03 / 0.3, 5);

    printA.dispose();
    printB.dispose();
  });

  test("outdoor-kit additions parameterize hide-hut shader uniforms, toggle tracker LED, and seek cleanly", () => {
    const tent = createCampTent();
    expectFiniteBox(tent.group);
    tent.dispose();

    const pier = createWoodenPier();
    expectFiniteBox(pier.group);
    pier.glow.value = 0.8;
    pier.dent.value.set(1, 0, 0.25, 0.01);
    expect(pier.glow.value).toBeCloseTo(0.8, 5);
    pier.dispose();

    const jetA = createWaterJet({ from: [0, 0.5, 0], to: [1.5, 0.2, 0], seed: 4 });
    const jetB = createWaterJet({ from: [0, 0.5, 0], to: [1.5, 0.2, 0], seed: 4 });
    expectFiniteBox(jetA.group);
    jetA.update(0.2);
    jetA.update(0.75);
    jetB.update(0.75);
    const boxA = new THREE.Box3().setFromObject(jetA.group);
    const boxB = new THREE.Box3().setFromObject(jetB.group);
    expect(boxA.max.y).toBeCloseTo(boxB.max.y, 4);
    jetA.dispose();
    jetB.dispose();

    const hose = createGardenHose();
    expectFiniteBox(hose.group);
    hose.set(
      [
        [0, 0.02, 0],
        [0.4, 0.02, 0.2],
        [0.8, 0.2, 0.3],
      ],
      [1.1, 0.25, 0.35],
    );
    expect(Number.isFinite(hose.tip.x)).toBe(true);
    hose.dispose();

    const hutA = createHideHut({ radius: 1.8, height: 2.0, seed: 10 });
    const hutB = createHideHut({ radius: 2.4, height: 2.6, seed: 20 });
    expectFiniteBox(hutA.group);
    const findMat = (root: THREE.Object3D, name: string) => {
      let hit: THREE.Material | undefined;
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.name === name) hit = o.material;
      });
      return hit;
    };
    const hidesA = findMat(hutA.group, "StitchedHides")!;
    const hidesB = findMat(hutB.group, "StitchedHides")!;
    const rimA = findMat(hutA.group, "DoorRim")!;
    expect(hidesA.customProgramCacheKey()).toBe(hidesB.customProgramCacheKey());
    expect(rimA.customProgramCacheKey()).not.toContain("stitched-hides");
    const hShaderA = {
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <map_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    const hShaderB = {
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <map_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    hidesA.onBeforeCompile(hShaderA as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    hidesB.onBeforeCompile(hShaderB as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(hShaderA.uniforms.uHutTall?.value).toBeCloseTo(2.0, 5);
    expect(hShaderB.uniforms.uHutTall?.value).toBeCloseTo(2.6, 5);
    hutA.dispose();
    hutB.dispose();

    const net = createCaptureNet();
    net.pose({ open: 0.7, hang: 0.2 });
    expectFiniteBox(net.group);
    const edgePt = net.edge(-1, 0.5);
    expect(Number.isFinite(edgePt.y)).toBe(true);
    expect(net.corners).toHaveLength(4);
    net.dispose();

    const rope = createRope();
    expectFiniteBox(rope.mesh);
    rope.dispose();

    const webbing = createWebbing();
    expectFiniteBox(webbing.mesh);
    webbing.dispose();

    const tracker = createTrackerTag({ ledOn: true });
    expectFiniteBox(tracker.group);
    const trackerLamp = tracker.group.getObjectByName("TrackerLamp") as THREE.Mesh | undefined;
    expect(trackerLamp).toBeDefined();
    const ledMeshMat = trackerLamp!.material as THREE.MeshStandardMaterial;
    expect(ledMeshMat.emissiveIntensity).toBeCloseTo(2.2, 5);
    tracker.setLed(false);
    expect(ledMeshMat.emissiveIntensity).toBe(0);
    tracker.setLed(true);
    expect(ledMeshMat.emissiveIntensity).toBeCloseTo(2.2, 5);
    tracker.dispose();
  });
});
