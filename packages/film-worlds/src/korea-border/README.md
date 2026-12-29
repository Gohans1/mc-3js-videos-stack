# Korea Border

The two edges of North Korea, built for escape stories. One world, five areas, each at its own origin in metres, y up. A film names only the areas its shots show; the last three shown stay on the graphics card.

Built to real photographs of each place, plain daylight first.

- **DMZ**: the southern edge. The double GOP fence with razor wire, a guard post on the rise with its rooms open to look into, tank traps, a mined strip of tall weeds and thicket, the northern fence and posts, and hills of forest behind.
- **JSA**: Panmunjom. The blue and grey huts on the line, the slab across the gravel, Freedom House with its pavilion to the south, Panmungak to the north; the conference hut is furnished, with the table on the line.
- **Yalu**: Dandong facing Sinuiju. The promenade with its balustrade and stalls, the Friendship Bridge with its lorries, the Broken Bridge ending in the river, tour boats, the towers of Dandong and the low far bank of the North.
- **Tumen**: the narrow river valley. The Chinese fence and border road, the old bridge cut off in the water, corn fields, a northern village, river posts, bare farmed hills.
- **Checkpoint**: the Chinese crossing. Boom gate, booth, spike strips and barriers, lorries waiting, the customs hall, and the bridge gate with the North behind it.

## Take only what you need

```
bun run new-film myfilm --world korea-border --area dmz,jsa
bun run real-asset pack install korea-border --area dmz,jsa --film films/myfilm
```

```ts
import { buildKoreaBorder } from "film-worlds/korea-border";
const place = await buildKoreaBorder(renderer, { areas: ["dmz"], people: true });
```

A single thing: one post, sign, building, bridge panel, vehicle or person. `parts.json` lists all of them, and `bun run find watchtower --kind prop/korea-border` searches them.

```
bun run real-asset pack install korea-border --part kpa-post --film films/myfilm
```

```ts
import { loadPart } from "film-worlds/korea-border";
const post = await loadPart(renderer, "kpa-post");
scene.add(post);
```

## Areas

<!-- areas.json -->
| Area | What happens there | Size x, y, z (m) | Orientation | On disk |
|---|---|---|---|---|
| dmz | **DMZ fence line**: the southern edge: double razor-wire fence with patrols, guard post on the rise, tank traps, mined strip of tall weeds and thicket, northern fence and posts, forest hills | 280 x 50 x 260 | south fence at z 18, north fence at z -18, MDL at z 0 | 212 MB |
| jsa | **JSA at Panmunjom**: the blue and grey huts on the line, furnished conference hut, Freedom House, Panmungak, guards of both sides | 160 x 30 x 160 | south at +z, north at -z, MDL along x at z 0 | 272 MB |
| yalu | **Yalu River at Dandong**: Dandong promenade and towers facing Sinuiju: Friendship Bridge with lorries, Broken Bridge, tour boats, barges, viewers and stalls | 600 x 123 x 1150 | China at +z, North Korea at -z, river along x | 265 MB |
| tumen | **Tumen River crossing**: narrow river valley between China and North Korea: border fence and road, old bridge cut off in the water, corn fields, northern village, river posts, farmed hills | 400 x 70 x 280 | China at +z, North Korea at -z, river along x at z 0 | 256 MB |
| checkpoint | **Chinese border checkpoint**: road crossing on the Chinese side: boom gate, booth, spike strips and barriers, armed guards, waiting lorries, customs hall, bridge gate with the North behind | 220 x 48 x 350 | road along z, gate at z 0, China at +z | 282 MB |
<!-- end -->

Good first cameras are in `views.json` as `name:camera x,y,z,target x,y,z,lens degrees`.

## People

`people.ts` lists 62 roles in `ROLES`, all Microsoft Rocketbox bodies with East Asian heads and uniforms painted to match photographs: KPA soldiers and officers, ROK JSA guards and field soldiers, PLA soldiers, Chinese checkpoint officers, tourists, farmers, drivers, boatmen, North Korean villagers, defectors and children. Your own cast:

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

Each area has `day`, `sunset` and `night` in `lighting.ts`. Pass `daylight` for all or per area:

```ts
await buildKoreaBorder(renderer, { areas: ["yalu"], daylight: { yalu: "sunset" }, people: true });
```

At night the lamps you see are the lamps that light the ground: `LAMPS` in `lighting.ts` holds one spot for each, over a dim moon.

`BAKED_HOURS` in `lighting.ts` lists the hours whose light is baked: `jsa` day and night, `tumen` day, `checkpoint` day. Those have

- the light of the sky, the lamps and the sun's bounce on every building and room, baked in Cycles (`light/<area>-<hour>.exr`); the sun itself stays live
- light probes for people, things and ground (`light/<area>-<hour>.probes`)
- a reflection probe in each room a camera goes into (`heroRoom`), and an exposure that opens up inside
- sun shadows that soften with height, contact shadows, and a thin ground mist (`atmosphere.ts`)

Every other hour runs on the live sun, sky and lamps. To bake one, from a film that has the world installed, then add it to `BAKED_HOURS`:

```
bun ../../packages/film-worlds/tools/bake-korea.mjs dmz --hours day,sunset,night --samples 96
```

It needs `BLENDER` in `.env.local` and takes about ten minutes per hour of day. After moving a wall or anything in a room, bake that area again: the world stops with a message until you do.

Grade with `"look": { "toneMapping": "agx", "agxLook": "punchy" }` in `edit.json`, as the starter does. Plain AgX turns the hills milky.

## Rights

Nothing here needs a credit line. People are Microsoft Rocketbox (MIT; keep `LICENSE-rocketbox.txt` with the files). Vehicles are by tevy (CC0). Textures, plants, props and skies are Poly Haven and ambientCG (CC0). Motion is Quaternius UAL (CC0). `SOURCES.json` beside the files names the source of each.
