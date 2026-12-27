# Airport

An invented airport, Halven International, with its airline Northway, one Boeing 737-800 and the places around the story. Every area is a room of its own at its own origin, in metres, y up. One area is on screen at a time and each takes loading time, so a film names only those its shots show. The last three shown stay on the graphics card.

## Take only what you need

The whole airport is about 1 GB. It comes apart in three sizes; each brings only its own files. `bun run find queue` (or scanner, boarding, loading, reclaim, house; add `--kind prop/airport` to see this world only) lists all three with their size, and `bun run find --show <id>` prints the command.

**An area**: one whole place with its baked light, sky, people and motion. The names and the size of each on disk are in [Areas](#areas); several go with commas.

```
bun run new-film myfilm --world airport --area house
bun run real-asset pack install airport --area security,lounge --film films/myfilm
```

```ts
const airport = await buildAirport(renderer, { areas: ["security"], people: true });
```

**A corner**: a small working piece of an area, standing on its own round 0,0,0, for a set of your own. Your film lights it; it has no floor of its own unless its line says so. The people come with it, `{ people: false }` leaves them out.

```
bun run real-asset pack install airport --part queue --film films/myfilm
```

```ts
import { loadPart } from "film-worlds/airport";
const queue = await loadPart(renderer, "queue");
scene.add(queue);
// every frame: queue.userData.update(t)
```

Corners: `queue`, `id-check`, `security-lane`, `bag-search`, `checkin-desks`, `kiosks`, `boarding-gate`, `gate-seats`, `passport-control`, `baggage-carousel`, `makeup-belt`, `loading-station`, `aircraft-stand`, `cabin-rows`, `aircraft-galley`, `house-front`, `taxi-dropoff`, `interview-table`, `valuables-cage`, `cargo-counter`. What happens in each is in `corners.ts` and in `find`.

**A single thing**: one bag, machine, vehicle or person, with the same command and the same `loadPart`; see [Single things](#single-things).

A film that shows a piece whose files it does not have stops with an error that names the command to run. The data behind all this is `parts.json` (corners and things) and `areas.json` (areas), each with one picture for areas and corners in `stills/`.

## Open a film in it

```
bun run new-film myfilm --world airport
cd films/myfilm
```

Each shot in `src/timeline/shots.json` has an `area`; `src/world.ts` loads the areas named there and shows the right one. `clock` is the area's own time in seconds at the start of the shot (0 when left out): it picks the moment, such as 46 on the runway for a landing seen from the holding point. Cameras are in `src/timeline/cam.json`, in the area's own metres.

`buildAirport(renderer, options)` in `src/world.ts`:

- `areas`: the list to load.
- `daylight`: `"day"`, `"overcast"`, `"sunset"` or `"night"` for all, or `{ apron: "night", lounge: "sunset" }`. Rooms without a window look the same at every hour. `"dark"` is night with the room's own lamps switched off, for den, office, hold, cargo and hangar: what is left comes through windows and doors, from screens and from small indicator lights; bring a torch. Aboard a wide-body or the domestic cabin two more exist: `"boarding"` (parked, bright, people finding their seats) and `"dawn"` (waking up over the clouds); day is the meal service, night the hours of sleep, and passengers, screens, blinds and beds follow.
- `weather`: `"rain"`, `"snow"` or `"fog"`, for all or per area as with `daylight`. It wets or whitens every surface that has open sky above it, runs drops down outer panes, and keeps halls, cabins and canopies dry. Without a `daylight` of its own a rainy area gets the overcast sky.
- `people`: `true` for the staff and passengers that belong to each area, `["checkin"]` for some, `false` to cast your own.
- `words`: other words on any sign, screen or label, by the exact line drawn now: `{ "Kestrel Bay": "Boston", "NORTHWAY": "SKYLARK" }`.

## Hours that have light now

State of 27 December 2026. Every area opens by day, except `business` and `domestic`: their curtains and galley were corrected after the bake, so they refuse to load until they are baked again. A film that asks for an hour without light stops with an error; bake that hour first (see [Changing an area](#changing-an-area)).

- All four hours: `kerb`, `coast` and `runway` (the last two need no bake).
- Day, sunset, night: `cockpit`, `house`, `hilltop`; with `dark` too: `den`, `office`.
- Day, boarding, sunset, night, dawn: `first`, `premium`.
- One light at every hour, no window: `radar`, `control`, `interview`, `lavatory`, `passport`, `reclaim`, `restroom`, `security`, `staffroom`.
- Day only so far: all others.

## Areas

Sitting aboard, by class: `first` (suites with doors), `business` (lie-flat, 1-2-1), `premium` (2-4-2) and `longhaul` (3-4-3) are one wide-body with two aisles; `domestic` (2-2 first, then 3-3) and `cabin` are the 737. Waiting, by class: `vip` and `lounge`. A baby sleeps in the pushchairs of `checkin` and in the cot of `longhaul`; both are parts too (`stroller-baby`, `bassinet`).

<!-- areas.json -->
| Area | What happens there | Size x, y, z (m) | Orientation | On disk |
|---|---|---|---|---|
| kerb | **Drop-off kerb**: arriving at the airport: drop-off, bus and taxi lanes, terminal front, trolleys, bag check at the kerb, car park | 76 x 7.2 x 22 | terminal at z 24, car park at z 46 | 275 MB |
| checkin | **Check-in hall**: sixteen check-in desks with scales and belts, priority desks for business and first, oversize baggage counter, queues, self check-in kiosks, departures board | 48 x 6.6 x 24 | desks at z 0 facing +z, doors at z 24 | 227 MB |
| security | **Security checkpoint**: scanning point: queue, ID check, four lanes with X-ray bag scanners, trays, body scanner and metal detectors, bag search | 24 x 5.2 x 30 | in at z 30, out to the gates at z 0 | 164 MB |
| lounge | **Gate lounge**: waiting for boarding: seats, gate 12 with desk, priority and general boarding lanes, shops, coffee bar, aircraft behind the glass | 60 x 5 x 21 | glass and apron at -z | 284 MB |
| vip | **Business and first lounge**: waiting in comfort: reception, armchairs, bar with barista, buffet, workplaces, first-class corner, aircraft behind the glass | 28 x 3.7 x 15 | glass and apron at -z | 249 MB |
| concourse | **Pier with moving walkways**: the way to the gates: moving walkways, escalators, lifts, shops, gates 14 and 16, 5.4 m up | 18 x 4.8 x 72 | from security at z 72 towards the gates at -z; aircraft on -x | 272 MB |
| bridge | **Boarding bridge**: boarding: the tunnel from the gate to the aircraft door | 4 x 3.4 x 25.8 | terminal at z 0, door at -z | 147 MB |
| passport | **Passport control**: border: queue, six booths with officers, six automatic gates | 26 x 3.7 x 24 | travellers walk towards -z | 124 MB |
| reclaim | **Baggage reclaim**: two carousels with riding bags, waiting passengers, lost baggage desk, customs dog | 34 x 4.1 x 28 | in at x 34, out at z 28 | 137 MB |
| arrivals | **Customs and arrivals hall**: customs channels with search bench, sliding doors, people meeting travellers, car hire | 30 x 5.4 x 34 | out towards +z | 213 MB |
| restroom | **Public toilets**: basins, mirrors and stalls | 8.4 x 2.8 x 6 | door at z 6 | 59 MB |
| interview | **Interview room**: airport police question the baggage handler behind one-way glass | 4.2 x 2.55 x 3.4 | one-way glass on +x | 43 MB |
| baggage | **Baggage hall**: behind check-in: bag scanner, sorter, chutes, make-up belts with carts, hand loading station, search room | 48 x 5.6 x 32 | service road at z 0 | 132 MB |
| staffroom | **Ground crew room**: lockers, break table and kitchen of the baggage handlers | 9 x 2.7 x 6.5 | lockers on x 0 | 64 MB |
| briefing | **Crew briefing room**: pilots and cabin crew before the flight: table, route on the screen, whiteboard, crew bags, glass corridor | 9.2 x 2.75 x 6.4 | screen on -x, window over the apron at -z | 109 MB |
| cargo | **Cargo shed**: cargo counter, racking, pallets, forklift, valuables cage, truck docks and yard | 40 x 8 x 30 | apron at z 0, truck docks at z 30 | 170 MB |
| apron | **Aircraft on the stand**: loading: stand 12 with a 737, boarding bridge, belt loaders, baggage tugs and carts, fuel truck | 58 x 9 x 54 | nose at z -24 facing +z; hold doors on -x; seen far beyond | 174 MB |
| hold | **Forward hold of the aircraft**: loading: cargo hold with stowed bags and net, seen by a hidden camera | 3.2 x 1.02 x 7.1 | x and z as on the apron, floor at 0 | 148 MB |
| freighter | **Freighter main deck**: cargo aircraft: main deck with ball mats, rollers, containers and netted pallets, open side door with a raised loader, cargo sheds outside | 3.2 x 2.14 x 23.75 | x and z as on the apron, floor at 0; side door on +x | 162 MB |
| runway | **Runway**: a landing and a take-off, taxiway, lamps, signs | 480 x 60 x 520 | runway along x at z -290; seen far beyond | 151 MB |
| tower | **Control tower cab**: controllers at their desks over the field, 38 m up | 14 x 3.55 x 14 | round | 148 MB |
| radar | **Radar control room**: controllers in the dark: five radar consoles with live traffic, flight strips, supervisor, overhead screens | 12 x 3.2 x 8.6 | consoles at z 0 | 70 MB |
| firestation | **Airport fire station**: three bays with crash tenders and ambulance, kit wall, watch room with a view of the apron | 27.8 x 6.6 x 28 | doors at z 0 towards -z | 125 MB |
| hangar | **Maintenance hangar**: a 737 between docks, stairs, engine on its stand, workbenches | 48 x 17 x 56 | doors at z 0 | 155 MB |
| cabin | **Aircraft cabin**: inside the plane: 737 cabin with passengers, front and rear galley, row 6 to 32, seatback screens | 3.6 x 2.24 x 27.78 | nose at -z | 181 MB |
| first | **First class cabin**: inside a wide-body: suites with sliding doors, bed made up, dinner on the table, wardrobe, desk lamp | 5.88 x 2.49 x 7.52 | nose at -z | 135 MB |
| business | **Business class cabin**: inside a wide-body: lie-flat suites 1-2-1, aisle access for all, galley, meals, sleepers by night | 5.9 x 2.35 x 11 | nose at -z | not recorded yet |
| premium | **Premium economy cabin**: inside a wide-body: wide recliners 2-4-2, leg rests, bigger screens | 5.88 x 2.35 x 8.65 | nose at -z | 213 MB |
| longhaul | **Long-haul economy cabin**: inside a wide-body: 3-4-3 seats on two aisles, front row with a baby's cot, galley and lavatories at the back | 5.88 x 2.35 x 12 | nose at -z | 168 MB |
| domestic | **Domestic front cabin**: inside a 737: first class 2-2, divider and curtain, economy behind | 3.6 x 2.24 x 10 | nose at -z | not recorded yet |
| lavatory | **Aircraft lavatory**: inside the plane: basin, mirror and toilet | 0.88 x 1.95 x 0.98 | door at z 0 | 38 MB |
| cockpit | **Flight deck**: inside the plane: two pilots in cruise, live displays, yokes, overhead panel | 3 x 2.1 x 1.8 | seats face -z | 95 MB |
| bunk | **Crew rest**: hidden bunks for the crew of a long-range aircraft, not a 737 | 3.9 x 1.32 x 6.3 | way in at z 0 | 32 MB |
| simulator | **Flight simulator hall**: two full-motion simulators on six legs, bridges | 27 x 10 x 19 | cabs face -z | 88 MB |
| house | **House front and street**: suburban home with drive, porch, lawn, neighbours and street | 28 x 9 x 27 | front faces -z | 162 MB |
| den | **Spare room with a workbench**: at home: electronics bench, 3D printer, bed, window | 4.4 x 2.45 x 3.8 | window at z 0 | 150 MB |
| office | **Agents' office**: case board with photos and string, desks | 5.4 x 2.75 x 4.6 | board on x 0 | 125 MB |
| control | **Agents' control room**: video wall, desks, agents watching | 15 x 3.9 x 12 | screens at z 0 | 80 MB |
| hilltop | **Ground station**: nine-metre satellite dish, mast and trailer on a hill | 32 x 12 x 32 | dish at the origin; seen for km | 103 MB |
| coast | **City and coast from the air**: a real town, bay and waterfront airfield, traffic, lights at night | 6000 x 1500 x 6000 | cameras from 200 m up; sharp in the middle 5 km | 97 MB |
<!-- end -->

Good first cameras for each area are in `views.json` beside this file, as `name:camera x,y,z,target x,y,z,lens degrees`; `name@22.8` is a view worth its moment, in seconds (the airliner touching down). What each thing follows, with its measures, is in `NOTES.md`.

## What an area costs

Measured with `lab/memory.ts` on the software renderer (1920x1080, with its people): seconds to load, megabytes on the graphics card, and megabytes still held after the area is put away. The picture chain itself takes 232 MB. Shared cast and textures are counted in every area that uses them, so the column adds up to more than the pack on disk.

| area | load (s) | VRAM (MB) | kept (MB) |
| --- | --- | --- | --- |
| apron | 17.8 | 2009 | 78 |
| arrivals | 10.5 | 1544 | 0 |
| baggage | 17.2 | 1339 | 0 |
| bridge | 12 | 1522 | 0 |
| bunk | 2.5 | 261 | 0 |
| cabin | 14.2 | 1292 | 0 |
| cargo | 18.6 | 1567 | 89 |
| checkin | 17.4 | 2107 | 14 |
| coast | 7.4 | 1556 | 0 |
| cockpit | 6.5 | 1010 | 43 |
| concourse | 22.7 | 2563 | 28 |
| control | 3.6 | 501 | 0 |
| den | 5.6 | 1181 | 0 |
| hangar | 9.9 | 1620 | 27 |
| hilltop | 5.7 | 1078 | 36 |
| hold | 10.7 | 1837 | 27 |
| house | 58.5 | 1156 | 7 |
| interview | 4.8 | 676 | 0 |
| kerb | 11.8 | 1929 | 28 |
| lavatory | 3.1 | 332 | 0 |
| lounge | 21.2 | 2681 | 28 |
| office | 3.8 | 1166 | 0 |
| passport | 9.9 | 1056 | 0 |
| reclaim | 21.3 | 1000 | 0 |
| restroom | 3.5 | 403 | 0 |
| runway | 11.2 | 1857 | 72 |
| security | 14.5 | 1319 | 0 |
| simulator | 5.2 | 902 | 0 |
| staffroom | 6.2 | 510 | 0 |
| tower | 30.8 | 2094 | 94 |

## People

`people.ts` lists the cast in `ROLES`: ground crew, check-in, security, police, customs, crew, agents, tower, medics, firefighters, fifty passengers from their twenties to their seventies, two children, the thieving `handler` and the `hijacker`. Your own cast, in place of or beside the area's people:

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

People who walk through an area walk back and forth along their path, turning at each end; they never jump. Their rounds go on for 90 seconds, longer than any shot. Cast that person yourself if you need a different route.

## Single things

Every prop, bag, vehicle, machine and person is a part that any film can load, just like a corner:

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
