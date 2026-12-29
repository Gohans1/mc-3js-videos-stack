import * as THREE from "three";

import { buildActors, loadCast, SHOT } from "./actors";
import { buildBubbles } from "./bubbles";
import { buildDesks } from "./desks";
import { buildHook } from "./hook";
import { asWritten, type Say, tag } from "./kit";
import { LAPTOP_AT, OWEN_SEAT } from "./layout";
import { driveOnDesk } from "./props";
import { takePortraits } from "./portraits";
import { buildSlam } from "./slam";
import { loadBubbleFont, paintMail } from "./screens";
import { type Building, buildBuilding } from "./sets/building";
import { type Dressing, loadDressing } from "./sets/dressing";
import { employeeDesk, type Furniture, loadFurniture, makeLaptop, seatChair } from "./sets/furniture";
import { buildPrison } from "./sets/prison";
import { buildTower } from "./sets/tower";

export interface StageOptions {
  people?: boolean;
  tower?: boolean;
  prison?: boolean;
  say?: Say;
}

const castFaces = (renderer: THREE.WebGLRenderer, cast: Awaited<ReturnType<typeof loadCast>>) =>
  takePortraits(renderer, {
    "OWEN HARTLEY": cast.owen,
    "CLARA VOSS": cast.clara,
    "DEREK HALE": cast.derek,
    "YUNA PARK": cast.yuna,
    "LEO BRANDT": cast.leo,
  });

export async function buildStory(renderer: THREE.WebGLRenderer, f: Furniture, dressing: Dressing, building: Building, opts: StageOptions = {}) {
  const { people: peopled = true, say = asWritten } = opts;
  const [cast] = await Promise.all([loadCast(say), loadBubbleFont()]);
  const faces = castFaces(renderer, cast);
  const [prison, tower] = await Promise.all([
    opts.prison === false ? { group: new THREE.Group() } : buildPrison(),
    opts.tower === false ? { group: new THREE.Group(), rooms: [], showCards: () => {}, glazing: [] } : buildTower(f, dressing, { say }),
  ]);
  const desks = buildDesks(f, faces, say);
  const people = new THREE.Group();
  people.name = "People";
  let act: (t: number, shot: number) => { lead: number; swing: number } | null = () => null;
  let afterCamera: (camera: THREE.Camera, t: number) => void = () => {};
  let warnings: string[] = [];
  if (peopled) {
    const actors = await buildActors(cast, desks);
    const bubbles = buildBubbles(actors.speakers, faces, say);
    people.add(actors.group, bubbles.group);
    [act, afterCamera, warnings] = [actors.update, bubbles.face, actors.warnings];
  } else {
    const { drive, drivePlug } = driveOnDesk();
    const kit = new THREE.Group();
    kit.add(drive, drivePlug);
    desks.group.add(kit);
    act = (_t, shot) => ((kit.visible = shot === SHOT.email), null);
  }
  const update = (t: number, shot: number) => {
    desks.update(t);
    for (const r of tower.rooms) r.laptop.screen.show("mail", (c) => paintMail(c, 5.2, faces, say));
    tower.showCards(t);
    const pulled = act(t, shot);
    if (pulled) building.curtain.draw(pulled.lead, pulled.swing);
    else building.curtain.show(t);
  };
  return { prison, tower, desks, people, faces, update, afterCamera, warnings };
}

export function neighbourDesk(f: Furniture, x: number, name: string, say: Say = asWritten) {
  const area = [x < 0 ? "left" : "right"];
  const d = tag(employeeDesk(f, name, { simple: true, say }).group, "staff-desk", area);
  d.scale.x = x > 0 ? 0.72 : 1;
  d.position.x = x;
  const c = tag(seatChair(f.chair, 1.16, [x, 0, OWEN_SEAT[1] + 0.1], Math.PI + 0.3, "Office chair"), "office-chair", area);
  const l = makeLaptop(f);
  l.group.position.set(x, LAPTOP_AT[1], LAPTOP_AT[2]);
  return [d, c, tag(l.group, "laptop", area)] as const;
}

export async function buildStage(renderer: THREE.WebGLRenderer, opts: StageOptions = {}) {
  const dressing = await loadDressing();
  const f = await loadFurniture(dressing);
  const building = await buildBuilding(dressing, { say: opts.say });
  const story = await buildStory(renderer, f, dressing, building, opts);
  building.group.add(story.desks.group);
  for (const [x, name] of [[-4.6, "CLARA VOSS"], [3.4, "DEREK HALE"]] as const) building.group.add(...neighbourDesk(f, x, name, opts.say));
  const { desks, people } = story;
  const objects: [THREE.Object3D, string][] = [
    [desks.laptop.group, "Owen's laptop"],
    [desks.desk.group, "Owen's desk"],
    [desks.bossDesk, "Boss desk"],
  ];
  if (opts.people !== false) objects.push([people, "People"]);
  const hook = buildHook(building, desks);
  building.group.add(hook.group);
  for (const o of hook.group.children) o.userData.areas = ["owen"];
  const slam = buildSlam(building, desks);
  const update = (t: number, shot: number) => {
    hook.update(t);
    slam(t);
    story.update(t, shot);
  };
  return { ...story, update, building, cast: people, objects };
}
