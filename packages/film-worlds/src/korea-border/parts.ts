import type * as THREE from "three";

import type { WorldPart } from "../types";
import { Stage } from "./area";
import type { Kit } from "./kit";
import { makePerson, type RoleName } from "./people";
import { barbedWireFence, boat, chainLinkFence, concreteBunker, flagpole, guardTower, jerseyBarrier, sandbagWall, signPost, tent, utilityPole, woodenWatchtower } from "./things/shared";

export const PARTS: Record<string, WorldPart> = {};

const staged = (id: string, area: string, label: string, set: (stage: Stage) => void | Promise<void>) => {
  PARTS[id] = {
    label,
    area,
    async load(renderer) {
      const stage = new Stage();
      await set(stage);
      const { group, update } = await stage.finish(renderer, { name: id, room: { min: [0, 0, 0], max: [1, 1, 1] }, eye: [0, 0, 0], exposure: 1, outside: {} }, { baked: false });
      update(0);
      group.userData.update = update;
      return group;
    },
  };
};
const drawn = (id: string, area: string, label: string, draw: (k: Kit) => void) => staged(id, area, label, (stage) => draw(stage.kit));

drawn("razor-fence", "fortifications", "Chain-link fence with razor wire, 12 m", (k) => chainLinkFence(k, 0, 0, 12, 0, { height: 3.4, seed: 11 }));
drawn("barbed-fence", "fortifications", "Barbed-wire fence with concertina, 12 m", (k) => barbedWireFence(k, 0, 0, 12, 0, { height: 2.3, seed: 21 }));
drawn("guard-tower", "fortifications", "Concrete guard tower with red star and searchlight", (k) => guardTower(k, 0, 0, 0, { height: 7.5 }));
drawn("wooden-watchtower", "fortifications", "Wooden watchtower", (k) => woodenWatchtower(k, 0, 0, 0, { height: 5.5 }));
drawn("sandbag-wall", "fortifications", "Sandbag wall, 4 m", (k) => sandbagWall(k, 0, 0, 0, 4, 4));
drawn("jersey-barrier", "fortifications", "Concrete jersey barrier", (k) => jerseyBarrier(k, 0, 0, 0));
drawn("concrete-bunker", "fortifications", "Concrete bunker with firing slit", (k) => concreteBunker(k, 0, 0, 0));
drawn("utility-pole", "fortifications", "Timber utility pole with crossarms", (k) => utilityPole(k, 0, 0, 0));
drawn("flagpole-un", "flags", "UN flag on a 12 m pole", (k) => flagpole(k, 0, 0, 12, "print_un_flag"));
drawn("flagpole-kpa", "flags", "KPA flag on a 12 m pole", (k) => flagpole(k, 0, 0, 12, "print_kpa_flag"));
drawn("flagpole-china", "flags", "Chinese flag on a 12 m pole", (k) => flagpole(k, 0, 0, 12, "print_china_flag"));
drawn("boat", "river", "Wooden river boat, 5.2 m", (k) => boat(k, 0, 0, 0, { length: 5.2 }));
drawn("tent", "camp", "Canvas tent, 4.5 m", (k) => tent(k, 0, 0, 0));
drawn("sign-dmz-mines", "signs", "Korean/English minefield warning sign", (k) => signPost(k, 0, 0, 0, "print_dmz_mines", 1.2, 0.8, { height: 1.8 }));
drawn("sign-dmz-warning", "signs", "Korean/English civilian control line sign", (k) => signPost(k, 0, 0, 0, "print_dmz_warning", 1.0, 0.7, { height: 1.8 }));
drawn("sign-china-warning", "signs", "Chinese border warning sign", (k) => signPost(k, 0, 0, 0, "print_china_warning", 1.8, 0.9, { height: 2.0 }));
drawn("sign-china-border", "signs", "Chinese border checkpoint sign", (k) => signPost(k, 0, 0, 0, "print_china_border", 2.2, 0.7, { height: 2.6 }));
drawn("sign-dandong", "signs", "Dandong Yalu River Broken Bridge sign", (k) => signPost(k, 0, 0, 0, "print_dandong_sign", 3.2, 0.8, { height: 2.8 }));

const personPart = (id: string, area: string, label: string, role: RoleName) =>
  staged(id, area, label, async (stage) => {
    const person = await makePerson(role, 1024);
    person.position.set(0, 0, 0);
    stage.add(person, label);
  });

personPart("kpa-soldier", "people", "KPA border guard", "kpaSoldier");
personPart("rok-soldier", "people", "ROK JSA guard", "rokSoldier");
personPart("pla-soldier", "people", "PLA border guard", "plaSoldier");
personPart("north-villager", "people", "North Korean villager", "northVillager");
personPart("defector", "people", "North Korean defector", "defector");
personPart("chinese-tourist", "people", "Chinese tourist", "chineseTourist");
