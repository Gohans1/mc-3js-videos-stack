import { copyKey, paintCopy, paintSheet, paintMail, mailKey, type Avatars } from "./screens";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { asWritten, plain, type Say, tag } from "./kit";
import { LAPTOP_OPEN } from "./hook-plan";
import { PLUG, SCENE } from "./story-plan";
import { BOSS_SEAT, OWEN_SEAT, DESK_TOP, LAPTOP_AT, PAPERS } from "./layout";
import { bossFurniture, employeeDesk, type Furniture, makeLaptop, seatChair, sideboard } from "./sets/furniture";

export const sheetZ = (i: number) => PAPERS.z0 + i * PAPERS.step;
const SHEET_ORDER = ["CLARA VOSS", "DEREK HALE", "YUNA PARK", "LEO BRANDT", "OWEN HARTLEY"];

export function owenStation(f: Furniture, say: Say = asWritten) {
  const desk = employeeDesk(f, "OWEN HARTLEY", { say });
  const side = tag(sideboard(f), "sideboard");
  side.position.set(-2.22, 0, -2.95);
  const chair = tag(seatChair(f.chair, 1.16, [OWEN_SEAT[0], 0, OWEN_SEAT[1] + 0.12], Math.PI, "Owen's chair"), "office-chair");
  const laptop = makeLaptop(f);
  laptop.group.name = "Owen's laptop";
  laptop.group.position.set(...LAPTOP_AT);
  tag(laptop.group, "laptop");
  const parts = [desk.group, side, chair, laptop.group];
  for (const o of parts) o.userData.areas = ["owen"];
  return { parts, desk, chair, laptop };
}

export const letter = (name: string, faces: Avatars, say: Say = asWritten) => {
  const sheet = tag(new THREE.Group(), "dismissal-letter", ["boss"]);
  sheet.name = `Letter ${name}`;
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(PAPERS.w, PAPERS.h),
    new THREE.MeshStandardMaterial({
      roughness: 0.86,
      map: createCanvasTexture(PAPERS.w, PAPERS.h, paintSheet(name, faces, say), { pxPerM: 6400 }),
    }),
  );
  const back = new THREE.Mesh(new THREE.BoxGeometry(PAPERS.w, PAPERS.h, 0.0004), plain("#e9e7e1", 0.9));
  back.position.z = -0.0003;
  for (const m of [face, back]) m.receiveShadow = true;
  back.castShadow = true;
  sheet.add(face, back);
  return sheet;
};

export function letterFan(faces: Avatars, say: Say = asWritten) {
  const sheets = SHEET_ORDER.map((name, i) => {
    const sheet = letter(name, faces, say);
    sheet.rotation.set(-Math.PI / 2, 0, -Math.PI / 2, "XYZ");
    sheet.position.set(PAPERS.x, DESK_TOP + 0.0012 + i * 0.0008, sheetZ(i));
    return sheet;
  });
  const fan = (t: number) => {
    sheets.forEach((sheet, i) => {
      sheet.visible = t >= SCENE.boss;
      sheet.position.z = sheetZ(i);
      sheet.rotation.z = -Math.PI / 2 + Math.sin(i * 2.4) * 0.012;
    });
  };
  return { sheets, fan };
}

export function bossStation(f: Furniture, faces: Avatars, say: Say = asWritten) {
  const { group: desk, loose } = bossFurniture(f);
  const chair = tag(seatChair(f.execChair, 1.24, [BOSS_SEAT[0] + 0.14, 0, BOSS_SEAT[1]], -Math.PI / 2, "Boss chair"), "executive-chair");
  for (const o of [desk, chair]) o.userData.areas = ["boss"];
  return { parts: [desk, chair], desk, loose, ...letterFan(faces, say) };
}

type Screen = ReturnType<typeof makeLaptop>["screen"];

export const paintCopyScreen = (screen: Screen, t: number) => screen.show(copyKey(t), (c) => paintCopy(c, t));

export const paintMailScreen = (screen: Screen, t: number, faces: Avatars, say: Say = asWritten) => screen.show(mailKey(t), (c) => paintMail(c, t, faces, say));

export const paintLaptop = (screen: Screen, t: number, faces: Avatars, say: Say = asWritten) => {
  if (t >= PLUG.in && t < SCENE.monday) paintCopyScreen(screen, t);
  else paintMailScreen(screen, t, faces, say);
};

export function buildDesks(f: Furniture, faces: Avatars, say: Say = asWritten) {
  const group = new THREE.Group();
  group.name = "Office desks";
  const own = owenStation(f, say);
  const boss = bossStation(f, faces, say);
  group.add(...own.parts, ...boss.parts, ...boss.sheets);
  const { desk, chair, laptop } = own;

  const update = (t: number) => {
    if (t >= 0) laptop.open(LAPTOP_OPEN);
    paintLaptop(laptop.screen, t, faces, say);
    boss.fan(t);
  };
  return { group, laptop, desk, chair, bossDesk: boss.desk, bossLoose: boss.loose, update };
}
export type Desks = ReturnType<typeof buildDesks>;
