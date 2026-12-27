# Korea Border

The two edges of North Korea, built for escape stories. One world, five areas, each at its own origin in metres, y up. A film names only the areas its shots show; the last three shown stay on the graphics card.

- **DMZ** — the southern edge: no-man's land, double razor-wire fence, minefield signs, guard posts, overgrown hills and bare northern mountains.
- **JSA** — Panmunjom: three UN-blue huts on the MDL, the concrete slab, Freedom House, Panmungak, flags and guards.
- **Yalu** — Dandong facing Sinuiju: the Chinese promenade and skyline, the Sino-Korean Friendship Bridge, the Broken Bridge, tourist boats and sunset haze.
- **Tumen** — the narrow shallow river crossing: barbed wire on both banks, corn fields, the Chinese border road, a North Korean village, a guard post and mountains.
- **Checkpoint** — a Chinese road checkpoint: boom gate, booth, barriers, PLA guard, warning signs, patrol vehicle and fields.

## Take only what you need

```
bun run new-film myfilm --world korea-border --area dmz,jsa
bun run real-asset pack install korea-border --area dmz,jsa --film films/myfilm
```

```ts
import { buildKoreaBorder } from "film-worlds/korea-border";
const place = await buildKoreaBorder(renderer, { areas: ["dmz"], people: true });
```

A single thing:

```
bun run real-asset pack install korea-border --part guard-tower --film films/myfilm
```

```ts
import { loadPart } from "film-worlds/korea-border";
const tower = await loadPart(renderer, "guard-tower");
```

## Areas

| Area | What happens there | Size x, y, z (m) | Orientation |
|---|---|---|---|
| dmz | **DMZ fence line**: no-man's land at dawn, razor-wire fences, minefield signs, guard posts, hills | 280 x 40 x 260 | south fence at z 18, north fence at z -18, MDL at z 0 |
| jsa | **JSA conference row**: blue huts on the MDL, Freedom House, Panmungak, flags, guards | 140 x 24 x 140 | south at +z, north at -z, MDL along x at z 0 |
| yalu | **Yalu River at Dandong**: promenade, skyline, Friendship Bridge, Broken Bridge, boats, Sinuiju | 440 x 90 x 460 | China at +z, North Korea at -z, river along x |
| tumen | **Tumen River crossing**: narrow river, barbed wire both banks, corn fields, village, guard post | 340 x 60 x 300 | China at +z, North Korea at -z, river along x at z 0 |
| checkpoint | **Chinese border checkpoint**: road gate, booth, barriers, PLA guard, signs, patrol vehicle | 180 x 32 x 180 | road along z, gate at z 0, China at +z |

Good first cameras are in `views.json` as `name:camera x,y,z,target x,y,z,lens degrees`.

## People

`people.ts` lists 59 roles in `ROLES`, built from 44 Rocketbox GLBs with East Asian heads and painted uniforms: KPA border guards (male and female) and officer, ROK JSA military police (male and female) and officers, PLA border guards and officer, Chinese checkpoint officers, Chinese tourists and a tourist child, farmers, a driver, a boatman, North Korean villagers (men, women, old), defectors (men, women, a child), children, a guide and a boatman. Your own cast:

```ts
import { makePeople } from "film-worlds/korea-border/people";

const people = await makePeople([
  { role: "kpaSoldier", at: [0, 2], yaw: Math.PI, act: "stand", size: 2048 },
  { role: "rokSoldier", cues: [{ t: 0, at: [2, 4], act: "stand" }, { t: 6, at: [2, 4], act: "talk" }] },
]);
place.place("jsa", people.group, "Cast");
```

`yaw` 0 looks towards +z. Acts: stand, talk, phone, arms, walk, stroll, carry, push, lift, kneel, sit, chat, drive, reach.

## Light

Each area has day, sunset and night in `lighting.ts` (`ATMOSPHERE`). Pass `daylight` globally or per area:

```ts
await buildKoreaBorder(renderer, { areas: ["yalu"], daylight: { yalu: "sunset" }, people: true });
```

## Rights

People are Microsoft Rocketbox (MIT). Textures and skies are Poly Haven / ambientCG (CC0). Motion is Quaternius UAL (CC0). Vehicles are CC BY 4.0 from Sketchfab; `bun run real-asset credits --used` prints the lines. The places are real, the people and events you stage in them are yours.
