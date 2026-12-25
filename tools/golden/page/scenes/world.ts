import { PARTS as buffetParts } from "film-worlds/grand-buffet/parts";
import { PARTS as officeParts } from "film-worlds/office-tower/parts";
import { PARTS as savannaParts } from "film-worlds/savanna-highway/parts";
import { drawScene } from "golden/side";
import * as THREE from "three";

import { area, boundsOf, daySky, look, sunlight, type V3 } from "../kit";
import { display } from "../shelf";
import type { Scene, Stage } from "../stage";

const buffet = area("film-worlds", "grand-buffet");
const office = area("film-worlds", "office-tower");
const savanna = area("film-worlds", "savanna-highway");

const WORLDS = [
  [buffet, buffetParts, () => import("film-worlds/grand-buffet")],
  [office, officeParts, () => import("film-worlds/office-tower")],
  [savanna, savannaParts, () => import("film-worlds/savanna-highway")],
] as const;

/** Skies and lights surround the camera; everything else is looked at from outside. */
async function shown(stage: Stage, id: string, object: THREE.Object3D) {
  const { scene, camera } = stage;
  if (/^(sky|light)-|sky-dome/.test(id)) {
    scene.add(object, new THREE.Mesh(new THREE.SphereGeometry(0.8, 64, 48), new THREE.MeshStandardMaterial({ color: 0xb8b2a8, roughness: 0.5 })));
    look(camera, [0, 1, 5], [0, 0.9, 0], 60);
    camera.far = 20_000;
    return;
  }
  const size = boundsOf(object).getSize(new THREE.Vector3());
  const flat = size.y < Math.min(size.x, size.z) * 0.1;
  const upright = size.z < Math.min(size.x, size.y) * 0.1;
  await display(stage, object, { from: flat ? [0.2, 1, 0.5] : upright ? [0.3, 0.12, 1] : undefined });
}

const lit = async ({ scene }: Stage, sunAt: V3) => {
  scene.background = scene.environment = await daySky();
  scene.environmentIntensity = 0.6;
  scene.add(sunlight(0xfff1dc, 3, sunAt, 30), new THREE.HemisphereLight(0xc8dcf5, 0x6b5a48, 0.8));
};

const BUFFET_EYES = { street: [[33, 21, 47], [2, 5, 8], 52], islands: [[5.6, 1.95, 9.6], [2.5, 0.85, 6.6], 52], counter: [[5.7, 1.6, 7.7], [9.1, 1.3, 10.2], 50], kitchen: [[-3.6, 1.75, -5.95], [4, 1.1, -7.2], 60] } as const;
const OFFICE_EYES = { tower: [25.6, [303.2, 7.4, -22.4], [300, 7.5, -4], 50], office: [19.05, [-2.05, 2.25, -4.15], [0.1, 0.85, -1], 55] } as const;
const SAVANNA_EYES = { valley: [4.98, [20, 8, 160], [-150, 40, 100], 55], crossing: [37.02, [70, 16, -60], [0, 8, -60], 55], bridge: [38.02, [65, 40, 45], [5, 3, -55], 55] } as const;

const entries = <T extends object>(table: T) => Object.entries(table) as { [K in keyof T]: [K & string, T[K]] }[keyof T][];

export const scenes: Scene[] = [
  ...WORLDS.flatMap(([world, parts, load]) =>
    Object.keys(parts).map((id) =>
      world(`part/${id}`, ["loadPart", "PARTS"], async (stage) => {
        const { loadPart } = await load();
        await shown(stage, id, await loadPart(stage.renderer as never, id));
      }),
    ),
  ),
  ...entries(BUFFET_EYES).map(([id, [from, at, fov]]) =>
    buffet(`place/${id}`, ["buildGrandBuffet"], async (stage) => {
      const { buildGrandBuffet } = await import("film-worlds/grand-buffet");
      const world = await buildGrandBuffet(stage.renderer as never, {});
      await lit(stage, [20, 26, 24]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 3000;
      stage.scene.add(world.group);
      return (t) => {
        world.update(t);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }, [1]),
  ),
  ...entries(OFFICE_EYES).map(([id, [second, from, at, fov]]) =>
    office(`place/${id}`, ["buildOfficeTower", "shotAt", "loadDaySky", "reflectSky"], async (stage) => {
      const { buildOfficeTower, shotAt } = await import("film-worlds/office-tower");
      const world = await buildOfficeTower(stage.renderer as never, {});
      await lit(stage, [20, 26, -24]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 3000;
      stage.scene.add(world.group);
      world.ready(stage.scene);
      return () => {
        world.update(second, shotAt(second));
        world.afterCamera?.(stage.camera, second);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }),
  ),
  ...entries(SAVANNA_EYES).map(([id, [second, from, at, fov]]) =>
    savanna(`place/${id}`, ["buildSavannaHighway", "lightAt", "footY", "standingY", "natural", "patchesAt"], async (stage) => {
      const { buildSavannaHighway } = await import("film-worlds/savanna-highway");
      const world = await buildSavannaHighway(stage.renderer as never, stage.scene);
      await lit(stage, [40, 30, 20]);
      look(stage.camera, [...from], [...at], fov);
      stage.camera.far = 6000;
      stage.scene.add(world.group);
      return () => {
        world.update(second);
        stage.camera.updateMatrixWorld();
        world.afterCamera(stage.camera, second);
        drawScene(stage.renderer, stage.scene, stage.camera);
      };
    }),
  ),
];
