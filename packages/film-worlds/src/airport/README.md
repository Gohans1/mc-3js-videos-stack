# Airport

An invented airport, Halven International, with its airline Northway, one Boeing 737-800 and the places around the story. Every area is a room of its own at its own origin, in metres, y up. One area is on screen at a time and each takes loading time, so a film names only those its shots show. The last three shown stay on the graphics card.

## Open a film in it

```
bun run new-film myfilm --world airport
cd films/myfilm
```

Each shot in `src/timeline/shots.json` has an `area`; `src/world.ts` loads the areas named there and shows the right one. `clock` is the area's own time in seconds at the start of the shot (0 when left out): it picks the moment, such as 46 on the runway for a landing seen from the holding point. Cameras are in `src/timeline/cam.json`, in the area's own metres.

`buildAirport(renderer, options)` in `src/world.ts`:

- `areas`: the list to load.
- `daylight`: `"day"`, `"sunset"` or `"night"` for all, or `{ apron: "night", lounge: "sunset" }`. Rooms without a window look the same at every hour. `"dark"` is night with the room's own lamps switched off, for den, office, hold, cargo and hangar: what is left comes through windows and doors, from screens and from small indicator lights; bring a torch.
- `people`: `true` for the staff and passengers that belong to each area, `["checkin"]` for some, `false` to cast your own.
- `words`: other words on any sign, screen or label, by the exact line drawn now: `{ "Kestrel Bay": "Boston", "NORTHWAY": "SKYLARK" }`.

## Areas

| Area | What | Size (m) | Orientation |
|---|---|---|---|
| kerb | drop-off, bus and taxi lanes, terminal front, car park | 76 x 22 | terminal at z 24, car park at z 46 |
| checkin | check-in hall | 48 x 24 | desks at z 0 facing +z, doors at z 24 |
| security | checkpoint, 4 lanes | 24 x 30 | in at z 30, out to the gates at z 0 |
| lounge | gate lounge with shops, gate 12 | 88 x 21 | glass and apron at -z |
| concourse | pier with moving walkways, escalators, lifts, gates 14 and 16 | 18 x 72, 5.4 m up | from security at z 72 towards the gates at -z; aircraft on -x |
| bridge | boarding bridge to the aircraft door | 25.8 long | terminal at z 0, door at -z |
| passport | passport control, six booths, six gates | 26 x 24 | travellers walk towards -z |
| reclaim | two carousels, baggage service desk, customs | 34 x 28 | in at x 34, out at z 28 |
| arrivals | customs channels and arrivals hall | 30 x 34 | out towards +z |
| restroom | public toilets | 8.4 x 6 | door at z 6 |
| interview | airport police interview room | 4.2 x 3.4 | one-way glass on +x |
| baggage | baggage hall: scanner, sorter, make-up belts, search room | 48 x 32 | service road at z 0 |
| staffroom | ground crew lockers and break room | 9 x 6.5 | lockers on x 0 |
| cargo | cargo shed, counter, racking, valuables cage, yard | 40 x 30 | apron at z 0, truck docks at z 30 |
| apron | stand 12 with a 737, bridge, loaders, tugs, fuel | 58 x 54, seen far beyond | nose at z -24 facing +z; hold doors on -x |
| hold | forward hold of the 737 on the stand | 1.02 high | x and z as on the apron, floor at 0 |
| runway | runway 09-27, taxiway; a landing and a take-off play | 480 x 520, seen far beyond | runway along x at z -290 |
| tower | control tower cab, 38 m up | 14 across | round |
| hangar | maintenance hangar with a 737 | 48 x 56 | doors at z 0 |
| cabin | 737 cabin, galley side, row 6 to 32 | 3.54 wide | nose at -z |
| lavatory | aircraft lavatory | 0.88 x 0.98 | door at z 0 |
| cockpit | flight deck in cruise | 3 x 2 | seats face -z |
| bunk | crew rest (long-range aircraft, not a 737) | | |
| simulator | hall with full-motion simulators | 27 x 19 | cabs face -z |
| house | suburban house front and street | | front faces -z |
| den | spare room with workbench and printer | 4.4 x 3.8 | window at z 0 |
| office | agents' office with a case board | 5.4 x 4.6 | board on x 0 |
| control | agents' control room | 15 x 12 | screens at z 0 |
| hilltop | ground station with a 9 m dish | seen for km | dish at the origin |
| coast | a real town, bay and waterfront airfield from the air, traffic, lights at night | 100 km, sharp in the middle 5 km | cameras from 200 m up |

Good first cameras for each area are in `views.json` beside this file, as `name:camera x,y,z,target x,y,z,lens degrees`; `name@22.8` is a view worth its moment, in seconds (the airliner touching down). What each thing follows, with its measures, is in `NOTES.md`.

## People

`people.ts` lists the cast in `ROLES`: ground crew, check-in, security, police, customs, crew, agents, tower, medics, firefighters, thirty passengers, two children, the thieving `handler` and the `hijacker`. Your own cast, in place of or beside the area's people:

```ts
import { makePeople } from "film-worlds/airport/people";

const people = await makePeople([
  { role: "handler", at: [23, 4], yaw: Math.PI, act: "stand", size: 2048 },
  { role: "agent", cues: [{ t: 0, at: [30, 12], act: "walk" }, { t: 6, at: [23.8, 5], act: "talk" }] },
]);
airport.place("baggage", people.group, "Cast"); // before airport.ready(scene, renderer)
// every frame: people.update(t)
```

`yaw` 0 looks towards +z. Acts: stand, talk, phone, arms, walk, stroll, carry, push, lift, kneel, sit, chat, drive, reach. A seated person's `at` is `[x, seat height - 0.47, z]`. `size: 2048` gives a face for close-ups; 1024 is enough further away. `pose(body, t)` puts hands and eyes on things after the motion; `rides: "Baggage tug"` seats a driver. `extras.ts` holds worked examples: hands on a tray, a case pulled along, a dog on a leash, a tug driver.

People who walk through an area start again from their first place when they reach the last one; they jump there. Their rounds go on for 90 seconds, longer than any shot. Set the shot's `clock` so that no jump is in view, or cast that person yourself.

## Single things

Every prop, bag, vehicle, machine and person is a part that any film can load:

```
bun run find suitcase --kind prop
bun run real-asset pack install airport --part suitcase-open
```

```ts
import { loadPart } from "film-worlds/airport";
const suitcase = await loadPart(renderer, "suitcase-open");
```

A part that moves has `userData.update(t)`. The packed suitcase opens with its child `"Case lid"`: `lid.rotation.x` 0 is shut, about -1.9 is open. Bags `bag-1` to `bag-14` are drawn here in any colour; the six `bag-*-close` are scanned and stay shut.

## Changing an area

Fixed things carry baked light. After any change to them the old light is refused with an error; bake again, from the folder of a film that holds the airport's files (Blender is needed, `BLENDER` in `.env.local`):

```
bun ../../packages/film-worlds/tools/bake-airport.mjs security baggage --samples 512
```

`--times day` bakes daylight only; `--times sunset,night,dark` adds the others later, as long as no fixed thing has changed. Blender gets half the processor threads. People, bags and everything made with `stage.piece` or `stage.add` are lit by probes and need no new bake when they move, though their soft shadow on the floor stays in the light where they stood when it was baked.

## Rights

Models by others need a credit: `bun run real-asset credits --used` prints the lines. People are Microsoft Rocketbox (MIT). Airport, airline, firms, seals and people are invented; keep it so when you change `words`.
