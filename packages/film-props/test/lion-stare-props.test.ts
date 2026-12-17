import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  applyTealVelvet,
  createCoffeeTable,
  createDiamondRug,
  createFloatingHearts,
  createFloorLamp,
  createFramedPainting,
  createFramedPhoto,
  createHouseExterior,
  createLampShade,
  createRollerBlinds,
  createRoundTable,
  createTableLamp,
  createTerracottaJar,
  createWindowBookcase,
} from "../src/home";
import { clearMaterialCache } from "../src/materials";
import {
  createCampfire,
  createChainFence,
  createDryingRack,
  createEnclosureBin,
  createFelledLog,
  createFlyingSaucer,
  createGardenHose,
  createHideHut,
  createKickedDust,
  createRawSteak,
  createWaterJet,
} from "../src/outdoor-kit";
import { disposeObject3D, markOwnedTexture } from "../src/shared";

function boundsOf(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

describe("Lion's Stare outdoor-kit upgrades and new props", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("createCampfire layered mode builds 2-half flames, halo sprite, deep char, and embedded stones", () => {
    const ownedBarkMap = markOwnedTexture(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
    const callerBark = new THREE.MeshStandardMaterial({ color: "#4e392a", map: ownedBarkMap });
    const callerStoneMat = new THREE.MeshStandardMaterial({ color: "#686662" });
    const ownedBarkMapTracked = trackDispose(ownedBarkMap);
    const barkTracked = trackDispose(callerBark);
    const stoneTracked = trackDispose(callerStoneMat);

    const layered = createCampfire({
      style: "layered",
      barkMaterial: callerBark,
      stoneMaterial: callerStoneMat,
      lightPower: 10,
    });

    const farFlames = layered.group.getObjectByName("Flames") as THREE.Mesh;
    const nearFlames = layered.group.getObjectByName("NearFlames") as THREE.Mesh;
    const halo = layered.group.getObjectByName("FireHalo") as THREE.Sprite;
    const coals = layered.group.getObjectByName("Coals") as THREE.Mesh;

    expect(farFlames).toBeDefined();
    expect(nearFlames).toBeDefined();
    expect((farFlames.material as THREE.ShaderMaterial).side).toBe(THREE.BackSide);
    expect((nearFlames.material as THREE.ShaderMaterial).side).toBe(THREE.FrontSide);
    const nearFrag = (nearFlames.material as THREE.ShaderMaterial).fragmentShader;
    expect(nearFrag).toContain("smoothstep(0.14, 0.36, p.y)");
    expect(nearFrag).not.toContain("smoothstep(0.36, 0.14");
    expect(halo).toBeInstanceOf(THREE.Sprite);
    expect(halo.userData.borrowedGeometry).toBe(true);
    expect((coals.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("020202");

    const lights = layered.group.children.filter((c): c is THREE.PointLight => c instanceof THREE.PointLight);
    expect(lights).toHaveLength(2);
    layered.update(0, 10);
    expect(lights[1]!.intensity / lights[0]!.intensity).toBeCloseTo(0.15, 5);

    const haloTex = (halo.material as THREE.SpriteMaterial).map!;
    const haloTexTracked = trackDispose(haloTex);
    const spriteGeoTracked = trackDispose(halo.geometry);

    layered.dispose();
    expect(haloTexTracked.count).toBe(1);
    expect(spriteGeoTracked.count).toBe(0);
    expect(barkTracked.count).toBe(0);
    expect(ownedBarkMapTracked.count).toBe(0);
    expect(stoneTracked.count).toBe(0);

    const classic = createCampfire({ style: "classic" });
    expect(classic.group.getObjectByName("NearFlames")).toBeUndefined();
    expect(classic.group.getObjectByName("FireHalo")).toBeUndefined();
    classic.dispose();

    ownedBarkMap.dispose();
    callerBark.dispose();
    callerStoneMat.dispose();
  });

  test("createHideHut supports high/standard detail, top smoke-hole poles, and material overrides", () => {
    const bark = new THREE.MeshStandardMaterial({ color: "#4e392a" });
    const leather = new THREE.MeshStandardMaterial({ color: "#6b482e" });
    const barkTracked = trackDispose(bark);
    const leatherTracked = trackDispose(leather);

    const std = createHideHut({ detail: "standard", barkMaterial: bark, leatherMaterial: leather });
    const high = createHideHut({ detail: "high" });

    let stdMeshes = 0;
    let highMeshes = 0;
    std.group.traverse((o) => {
      if (o instanceof THREE.Mesh) stdMeshes++;
    });
    high.group.traverse((o) => {
      if (o instanceof THREE.Mesh) highMeshes++;
    });
    expect(highMeshes).toBeGreaterThan(stdMeshes);
    expect(boundsOf(high.group).isEmpty()).toBe(false);

    std.dispose();
    high.dispose();
    expect(barkTracked.count).toBe(0);
    expect(leatherTracked.count).toBe(0);
    bark.dispose();
    leather.dispose();
  });

  test("createChainFence, createGardenHose, and createWaterJet support polish options", () => {
    const fence = createChainFence({
      from: -12,
      to: 12,
      gate: { z: 0, width: 1.2, height: 2.2 },
      curbBottomY: -0.07,
      barbedDistanceThickening: true,
    });
    const fBox = boundsOf(fence.group);
    expect(fBox.min.y).toBeCloseTo(-0.07, 3);
    fence.dispose();

    const hose = createGardenHose({ bumpScale: 0.6 });
    const tube = hose.group.children[0] as THREE.Mesh;
    expect((tube.material as THREE.MeshStandardMaterial).bumpScale).toBeCloseTo(0.6, 5);
    hose.dispose();

    const jet = createWaterJet({ from: [0, 1, 0], to: [0, 0.2, 5] });
    const ropes = jet.group.getObjectByName("WaterRopes") as THREE.Mesh;
    const drops = jet.group.getObjectByName("WaterDrops") as THREE.Mesh;
    const mist = jet.group.getObjectByName("WaterMist") as THREE.Mesh;
    expect((ropes.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(1500);
    expect((drops.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(3600);
    expect((mist.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(90);
    expect((ropes.material as THREE.ShaderMaterial).vertexShader).toContain("length(m.xy)");
    jet.update(0);
    expect(jet.group.visible).toBe(false);
    jet.update(0.35);
    expect(jet.group.visible).toBe(true);
    jet.dispose();
  });

  test("createDryingRack, createFelledLog, createKickedDust, createRawSteak, createEnclosureBin, createFlyingSaucer", () => {
    const bark = new THREE.MeshStandardMaterial({ color: "#4e392a" });
    const leather = new THREE.MeshStandardMaterial({ color: "#6b482e" });
    const barkTracked = trackDispose(bark);
    const leatherTracked = trackDispose(leather);

    const rack = createDryingRack({ barkMaterial: bark, leatherMaterial: leather });
    const rackBox = boundsOf(rack.group);
    expect(Math.abs(rackBox.min.y)).toBeLessThan(0.05);
    expect(rackBox.max.y).toBeGreaterThan(1.8);
    rack.dispose();
    expect(barkTracked.count).toBe(0);
    expect(leatherTracked.count).toBe(0);
    bark.dispose();
    leather.dispose();

    const log = createFelledLog({ length: 2.0, radius: 0.2, resolution: 128 });
    expect(Array.isArray(log.mesh.material)).toBe(true);
    expect(boundsOf(log.group).getSize(new THREE.Vector3()).x).toBeGreaterThan(1.8);
    log.dispose();

    const dust = createKickedDust({
      kicks: [
        { at: [0, 0, 0], born: 0.2, way: [1, 0, 0] },
        { at: [1, 0, 0.5], born: 0.4, way: [1, 0, 0] },
      ],
    });
    dust.update(0.6);
    expect(((dust.mesh.material as THREE.ShaderMaterial).uniforms.uClock as { value: number }).value).toBeCloseTo(0.6, 5);
    dust.dispose();

    const steakProc = createRawSteak({ count: 2, length: 0.36 });
    expect(steakProc.each).toHaveLength(2);
    steakProc.droop(0, 0.85);
    const firstMeat = steakProc.each[0]!.children[0] as THREE.Mesh;
    expect(firstMeat.morphTargetInfluences![0]).toBeCloseTo(0.85, 5);
    steakProc.dispose();

    const templateGeo = new THREE.BoxGeometry(0.4, 0.2, 0.06);
    const templateMat = new THREE.MeshStandardMaterial({ color: "#aa6666" });
    const geoTracked = trackDispose(templateGeo);
    const matTracked = trackDispose(templateMat);
    const templateModel = new THREE.Group().add(new THREE.Mesh(templateGeo, templateMat));
    const steakGlb = createRawSteak({ model: templateModel, count: 1 });
    steakGlb.droop(0, 1);
    steakGlb.dispose();
    expect(geoTracked.count).toBe(0);
    expect(matTracked.count).toBe(0);
    templateGeo.dispose();
    templateMat.dispose();

    const bin = createEnclosureBin();
    const binBox = boundsOf(bin.group);
    expect(Math.abs(binBox.min.y)).toBeLessThan(1e-4);
    expect(binBox.max.y).toBeGreaterThan(0.7);
    bin.dispose();

    const embeddedBin = createEnclosureBin({ embed: 0.06 });
    expect(boundsOf(embeddedBin.group).min.y).toBeCloseTo(-0.06, 4);
    const legBoxes: THREE.Box3[] = [];
    embeddedBin.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const b = boundsOf(o);
        if (b.min.y < -0.01) legBoxes.push(b);
      }
    });
    expect(legBoxes.length).toBeGreaterThanOrEqual(4);
    for (const lb of legBoxes) {
      expect(lb.max.y).toBeGreaterThanOrEqual(0.2);
    }
    embeddedBin.dispose();

    const ufo = createFlyingSaucer();
    expect(ufo.group.visible).toBe(false);
    ufo.fly(0.5, [-10, 8, -10], [10, 8, 10], 1.2);
    expect(ufo.group.visible).toBe(true);
    expect(ufo.group.position.x).toBeCloseTo(0, 4);
    ufo.fly(1.1, [-10, 8, -10], [10, 8, 10], 2.0);
    expect(ufo.group.visible).toBe(false);
    ufo.dispose();
  });
});

describe("Lion's Stare home upgrades, furniture, and house exterior", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("upgraded createCoffeeTable, createDiamondRug, and createLampShade honor overrides", () => {
    const customWood = new THREE.MeshStandardMaterial({ color: "#8a684a" });
    const customSteel = new THREE.MeshStandardMaterial({ color: "#222426" });
    const woodTracked = trackDispose(customWood);
    const steelTracked = trackDispose(customSteel);
    const coffee = createCoffeeTable({ woodMaterial: customWood, steelMaterial: customSteel, books: false });
    expect(boundsOf(coffee.group).min.y).toBeCloseTo(0, 3);
    coffee.dispose();
    expect(woodTracked.count).toBe(0);
    expect(steelTracked.count).toBe(0);
    customWood.dispose();
    customSteel.dispose();

    const weave = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    weave.needsUpdate = true;
    const weaveTracked = trackDispose(weave);
    const rug = createDiamondRug({ width: 3.1, depth: 2.5, resolution: 256, weaveNormalMap: weave });
    const rugMesh = rug.group.children[0] as THREE.Mesh;
    expect((rugMesh.material as THREE.MeshStandardMaterial).normalMap).not.toBeNull();
    rug.dispose();
    expect(weaveTracked.count).toBe(0);

    const shade = createLampShade({ weaveNormalMap: weave });
    expect((shade.material as THREE.MeshStandardMaterial).normalMap).toBe(weave);
    shade.dispose();
    weave.dispose();
  });

  test("createRoundTable, lamps, terracotta jar, roller blinds, framed art, bookcase, hearts, and applyTealVelvet", () => {
    const round = createRoundTable({ radius: 0.6, height: 0.74 });
    expect(Math.abs(boundsOf(round.group).min.y)).toBeLessThan(1e-4);
    expect(boundsOf(round.group).max.y).toBeCloseTo(0.74, 2);
    round.dispose();

    const tLamp = createTableLamp({ withLight: true, on: true });
    expect(Math.abs(boundsOf(tLamp.group).min.y)).toBeLessThan(1e-4);
    expect(tLamp.light).not.toBeNull();
    const tShadeMeshes: THREE.Mesh[] = [];
    tLamp.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material === tLamp.shadeMaterial) tShadeMeshes.push(o);
    });
    expect(tShadeMeshes.length).toBeGreaterThan(0);
    for (const m of tShadeMeshes) expect(m.castShadow).toBe(false);
    const tBasePower = tLamp.light!.intensity;
    expect(tBasePower).toBeGreaterThan(0);
    tLamp.setOn(true, 0.85);
    expect(tLamp.light!.intensity).toBeCloseTo(tBasePower * 0.5, 4);
    tLamp.setOn(false);
    expect(tLamp.shadeMaterial.emissiveIntensity).toBe(0);
    expect(tLamp.light!.intensity).toBe(0);
    tLamp.dispose();

    const fLamp = createFloorLamp({ withLight: true, on: true });
    expect(Math.abs(boundsOf(fLamp.group).min.y)).toBeLessThan(1e-4);
    expect(boundsOf(fLamp.group).max.y).toBeGreaterThan(1.55);
    const fShadeMeshes: THREE.Mesh[] = [];
    fLamp.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material === fLamp.shadeMaterial) fShadeMeshes.push(o);
    });
    expect(fShadeMeshes.length).toBeGreaterThan(0);
    for (const m of fShadeMeshes) expect(m.castShadow).toBe(false);
    const fBasePower = fLamp.light!.intensity;
    expect(fBasePower).toBeGreaterThan(0);
    fLamp.setOn(true, 0.85);
    expect(fLamp.light!.intensity).toBeCloseTo(fBasePower * 0.5, 4);
    fLamp.setOn(false);
    expect(fLamp.shadeMaterial.emissiveIntensity).toBe(0);
    expect(fLamp.light!.intensity).toBe(0);
    fLamp.dispose();

    const jar = createTerracottaJar({ height: 0.3 });
    expect(Math.abs(boundsOf(jar.group).min.y)).toBeLessThan(1e-4);
    expect(boundsOf(jar.group).max.y).toBeCloseTo(0.3, 2);
    jar.dispose();

    const blinds = createRollerBlinds({ resolution: 256 });
    const bBefore = boundsOf(blinds.group).min.y;
    blinds.setOpen(0, 1);
    blinds.setOpen(1, 1);
    blinds.setOpen(3, 1);
    blinds.setOpen(4, 1);
    expect(boundsOf(blinds.group).min.y).toBeGreaterThan(bBefore + 0.2);
    blinds.dispose();

    const painting = createFramedPainting({ width: 0.62, height: 0.46 });
    expect(boundsOf(painting.group).isEmpty()).toBe(false);
    painting.dispose();

    const photo = createFramedPhoto({ width: 0.96, height: 0.75 });
    expect(boundsOf(photo.group).isEmpty()).toBe(false);
    photo.dispose();

    const bookcase = createWindowBookcase({ width: 2.64, height: 0.66, bays: 4 });
    expect(bookcase.bayCentersZ).toHaveLength(4);
    expect(Math.abs(boundsOf(bookcase.group).min.y)).toBeLessThan(1e-4);
    expect(boundsOf(bookcase.group).max.y).toBeCloseTo(0.66, 3);
    bookcase.dispose();

    const hearts = createFloatingHearts({ born: [1.0, 1.2] });
    expect(hearts.group.visible).toBe(false);
    hearts.set(1.5, [0, 0.8, 0], 0.4);
    expect(hearts.group.visible).toBe(true);
    hearts.set(5.0, [0, 0.8, 0], 0.4);
    expect(hearts.group.visible).toBe(false);
    hearts.dispose();

    const origMat = new THREE.MeshStandardMaterial({ color: "#808080" });
    const sofa = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 0.9), origMat));
    const applied = applyTealVelvet(sofa);
    expect(applied).toHaveLength(1);
    expect(applied[0]).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(applied[0]!.sheen).toBeGreaterThan(0);
    expect(origMat.color.getHexString()).toBe("808080");
    disposeObject3D(sofa);
    origMat.dispose();
  });

  test("createHouseExterior builds exterior shell, lawn, garden trees, and facing neighbor house", () => {
    const ext = createHouseExterior();
    expect(ext.neighbour).not.toBeNull();
    expect(ext.neighbour!.position.x).toBeLessThan(-15);
    expect(ext.group.getObjectByName("HouseSiding")).toBeDefined();
    expect(ext.group.getObjectByName("ExteriorLawn")).toBeDefined();
    expect(ext.roof).toBeInstanceOf(THREE.Group);
    expect(ext.roof.children.length).toBeGreaterThan(0);
    expect(ext.group.getObjectByName("HouseRoof")).toBe(ext.roof);
    ext.roof.visible = false;
    expect(ext.group.getObjectByName("HouseSiding")!.visible).toBe(true);
    expect(ext.neighbour!.visible).toBe(true);
    ext.roof.visible = true;
    expect(ext.neighbourWindowMaterial!.emissiveIntensity).toBeCloseTo(1.6, 4);

    ext.setNeighbourWindow(false);
    expect(ext.neighbourWindowMaterial!.emissiveIntensity).toBe(0);
    ext.setNeighbourWindow(true, 2.0);
    expect(ext.neighbourWindowMaterial!.emissiveIntensity).toBeCloseTo(2.0, 4);

    expect(boundsOf(ext.group).isEmpty()).toBe(false);
    ext.dispose();
  });
});
