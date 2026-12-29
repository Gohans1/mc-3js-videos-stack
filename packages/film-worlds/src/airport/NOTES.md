# Builder notes

What the code follows and why, by file and name. Metres unless said otherwise. Sources and photographs of each thing are in the film `films/airport-world/FACTS.md`; how to use the world is in `README.md`.

## `corners.ts`

- **CORNERS** Working pieces of the areas for a film's own set, drawn by the same functions as the areas, in the area's own metres; `middle` is the point that comes to 0,0,0, its y the lowest ground of the piece.
- **about** What happens there, in the words somebody looks for; `find` searches it.
- **from** The area's own people who stay inside the box x0, z0, x1, z1 at every cue.
- **cornerPart** Hands and eyes of the people aim at points in the area's metres. So the corner is taken out of the scene and put on its area place while the people are posed, and put back after; the film may place and turn it freely.
- **aircraft-stand** The passing tug and its carts are left out, they cross 90 m; stairs take the place of the boarding bridge, which hangs on the terminal wall.

## `areas.json`, `parts.json`, `stills/`

- **areas.json** `label`, `about`, `faces` and `view` are written by hand; `size`, `files` and `mb` come from `lab/areas.ts` and `tools/parts.py` of the film `films/airport-world`, which also write the README's table. `view` is a camera of `views.json`: the still is taken there and `new-film --area` opens there.
- **parts.json** Objects and corners, recorded by `lab/parts.ts`. Corners have `area` "corners", `about` and `still`.

## `air.ts`

- **air** Light haze indoors: `air` in an area's spec is its density per metre (0.002 clean lounge, 0.004 dusty shed). Every surface is veiled by what lies between it and the camera inside the room's box, and the sun's own shadow map cuts that veil into shafts. Outdoors the haze is the fog of `outside.<hour>.haze`.
- **0.3** The even part of the veil is held back: at full strength white rooms wash out, while the shafts stay readable.
- **uniforms** The dusty air of a hall: it veils what is far away and shows the sun as shafts where the shadow map lets it through.
- **fillAir** `density`: share of the sun one metre of air scatters; the veil of the room's own light is thinner, or everything black near the camera goes grey. Returns how to clear the air again.

## `area.ts`

- **haze** Haze over distance: colour and density per metre.
- **mood** Dimmer and tint of the lamps drawn with "mood<n>" keys, such as cabin lighting.
- **dark** Exposure of the state with the room's lamps off; an area without it has no such state. Off are the lamps drawn with "room<n>" and "mood<n>"; "glow<n>" is what nobody switches: yard lamps, indicators. Its light is baked as `<area>-dark`. A room with its lamps off still needs a light of its own outside: a street lamp or flood lamp as a night `spot` that falls through the window (office, den, hangar). The sky at night and the lit windows opposite give a five-hundredth of that, which draws black.
- **OUTSIDE** Sun and sky shared by every area with windows. x and z follow the site plan: airside is -z.
- **room** Inside size of the room in its own metres, used to place light probes and fit reflections.
- **probes** Where people and loose things get their light, when that reaches past the room: a yard or pavement before its doors.
- **floor** Height of the floor in the area's own metres, when that is not 0: the whole area is lowered by it, so that cameras and people have the floor at 0.
- **seen** How much of the sky's brightness shows behind the panes; the light it gives stays whole. The film crew's dark sheet on a window.
- **eye** Where the reflection picture is taken, at about eye height in the open.
- **near** Nearest and farthest metres a camera must draw here; 0.05 and 600 when left out.
- **screens** Brightness of screens and lit signs, times their own. Left out, they are turned down where the exposure is high, as real ones are in the dark, so that a white page is never drawn brighter than 1.5.
- **shadow** A spot with `shadow: false` is a small lamp near what it lights, such as a reading lamp. Shadow maps cost every material a texture slot, so only the few big lamps get one. A narrow spot is one that shines through a window: it gets a map of 4096, fine enough for the slats of a blind.
- **spacing** Metres between light probes for people and loose things.
- **exposure** Brings the picture to a normal level; the baked light keeps real ratios between lamps, windows and shade.
- **live** The box in which the sun casts shadows. Left out, it is drawn round the room; give it where things in the sun stand outside the room, such as a yard behind open doors. Sun and spots are live in every area, so that people and loose things have a sunlit side and a shadow; the bake holds only what they bounce.
- **outside** Light from outside per time of day; a room without windows needs only "day".
- **fixed** Everything in the light map, one mesh per material.
- **loose** Everything lit by probes: signs, screens, trays, bags, people.
- **still** The loose things that never move, whose shadow is already in the baked floor.
- **ceiling** `floor(..., true)` is one sheet with open sky above it. Where a beam ends flush with it, lay a slab 2 cm above, or the bake draws a bright line along the beam. Floorboards the same: a solid slab under them, not a sheet, or their ends glow.
- **cast** Holds people and what a film adds, in the metres cameras use: floor at y 0.
- **Stage** What an area draws with: `kit` goes into the light map, `loose` stays movable.
- **put** Stands an object in the area at a place, turned about its upright axis.
- **piece** A movable thing made of kit pieces, named in the studio when `name` is given.
- **repeat** Furniture that stands in many places [x, y, z, turn], drawn once: fine shapes that a light map would smear take their light from the probes instead. In a bake it still blocks and bounces light where it stands.
- **leaveGpu** Takes an area's pictures and shapes off the graphics card; three.js sends them again when the area is next drawn.
- The plain versions: the asset cache puts its own dispose on a copy, which would also throw the picture away.
- **lampsAtFullPower** Lamps are drawn dimmed; probes must see them at full strength. Returns the undo.
- **lightByProbes** Loose things take diffuse light from the probe grid, so the reflection picture must not add its own. Where the grid says it is darker than the area's mean, reflections are dimmed too: the reflection picture is taken from one point, so a seat back in a row would otherwise mirror lamps it cannot see. The grid is baked before the reflection picture, so that loose things are lit in it.
- **reachPastTheGrid** three.js r187 gives no probe light at all to a point whose half-cell offset along its normal leaves the grid: undersides near the floor, sides facing a wall and everything beyond the room turn black. Here they take the nearest probe.
- **Daylight** Aircraft cabins also have "dawn" (wake-up light, breakfast) and "boarding" (parked at the gate, as "overcast" is too); other areas fall back to the nearest sky.
- **haze** `up`: degrees above the horizon to which it veils the sky, 9 unless given.
- **air** Haze in the room itself, per metre: 0.003 in a public hall. The sky's own haze is `outside.*.haze`.

## `areas/apron.ts`

- **LOUNGE** Stand 12 and what surrounds it, in site metres: the terminal is at z > -12, the runway at z = -290. The aircraft is parked nose-in on x = 8; its port side, with the jet bridge, faces +x, its hold doors -x.
- **parked** From aircraft coordinates (nose tip at the origin, z to the tail) to the stand.
- **airside** Everything outside the terminal; the gate lounge looks out on it. `forwardHold: false` leaves the forward hold to its own area.
- Service road along the terminal.
- Stand: lead-in line with stop bars, safety lines, equipment boxes, numbers.
- Drain with its grating, hydrant pits.
- **terminalFront** What is seen of the building from outside: bag hall doors below, the lounge behind glass above.
- The lit hall behind.
- Upper floor overhang on columns.
- The lounge seen from below: ceiling lamps, back wall, a few lit shop fronts.
- **insides** Seen through the open doors: the entry with its galley side, and both lined holds with bags.
- **neighbours** Aircraft on the stands either side, so that no view ends in an empty apron.
- **far** Taxiway, grass, runway, tower, hangars, tree line and hills.
- Hangars and the cargo area.
- **reach** Belt loaders at both holds, pointing +x, their ends just clear of the skin.
- **tug** Cart train beside its low end, with a tug.
- **passing** A second train on the service road, driving past.
- Ahead of the right wing, its hose to the coupling under the leading edge 7.6 m out (Boeing D6-58325-7, sheets 5-3 and 5-22).
- Wide-body gear waiting in the hatched boxes.
- Chocks at the wheels, cones at the nose, wing tips, engines and tail.

## `areas/arrivals.ts`

- **ARRIVE** Customs and the public arrivals hall. Travellers leave reclaim at z = 0, walk one of two customs channels to the one-way doors at z = 12, come out between barriers where people wait, and leave by the street doors at z = 34. 30 m wide.
- **customs** z 0 to 12: red channel on the left with search benches and an X-ray, green channel on the right.
- Channel strips on the floor, running from the gantries to the doors.
- Search area along the red channel: X-ray, three benches, officers' desk.
- The blind wall to the hall with its two sets of one-way doors.
- **hall** The public side: high ceiling, rail that keeps the way clear, seats, columns, board.
- Ceiling: white blades with a dark void above, lamps between them.
- Rail that spreads the arriving people to both sides, with the waiting crowd behind it.
- Arrivals board on the wall between the doors.
- **desks** Car hire along the right wall, the information desk in the middle, a currency window on the left.
- Leaflets in a rack.
- Currency exchange set into the left wall.
- **street** Glass front, pavement and road outside; the kerb area has the full street.
- Car park across the road.

## `areas/baggage.ts`

- **BAGGAGE** 48 x 32 m under the check-in hall. z = 0 opens to the service road; bags come down from check-in at the far right.
- **WALKWAY** The marked footpath starts here: further left the chutes come down across it at 1.85 m.
- **serviceRoad** What is seen through the dock doors: canopy, road, the pier opposite.
- **island** Middle of the make-up carousel: deck plates, control cabinet, cables, torn bag tags.
- **frame** Concrete columns and downstand beams, with bump protection and grid numbers.
- **services** Cable ladders, duct, sprinkler mains and hung lamps.
- **infeed** Down from check-in, along the back wall, through the scanner and up to the sorter.
- **belt** Suspect bags are pushed off here towards the inspection room.
- **chuteOf** Every third tray carries a bag to one of the chutes on the far straight, which runs towards -x.
- **handStation** The roller line and scan post of make-up 1, where the handlers of the story work.
- **INSPECTION** Glazed room at the back left where a bag is opened by hand and staff are searched.
- **unclaimed** Unclaimed bags on open racking behind a mesh fence.
- **inUse** What a shift leaves behind: worn floor, notices, mats, bins and things put down for a moment.
- Straps, a torn tag and paper on the floor by the rollers.

## `areas/bridge.ts`

- **BRIDGE** Inside a passenger boarding bridge. Passengers walk towards -z: gate door at z = 0 (floor 1.2 m up), rotunda at -4.2, two telescoping tunnels sloping down 1 in 13, the turning cab at -24 and, on its left (-x), the open front door of the 737 with its sill at y = 0.
- **tunnel** One tunnel from its upper end towards -z: panelled below, glass strip at eye height, lamps, handrails, ribbed floor.
- Step in size where the inner tunnel slides into the outer one: steel lip and warning tape.
- **gate** Fixed end at the terminal wall: glazed doors folded back and the last sign before the aircraft.
- The lounge beyond the doors.
- **rotunda** Round joint that lets the bridge swing: slatted curved walls and a ring lamp.
- **cab** Turning cab: slatted walls, operator's console, roller shutter up, bumper and canopy on the fuselage.
- Shutter box over the aircraft opening, side frames, tape at the edge of the floor.
- Open at the foot, or the cut-out would touch the outline and the cap would close over the way through.
- **serviceDoor** Way down to the ramp for crew.
- **consoleDesk** The driver's console: sloping top with buttons, joystick and stop button, and a camera picture of the wheels.
- **outside** The aircraft against the cab, the stand below, the terminal's face beside the gate.

## `areas/bunk.ts`

- **BUNK** Crew rest above the cabin of a long-haul aircraft: people climb in at z = 0 and crawl along the walk strip to six bunks, three each side, under a roof that follows the fuselage. x runs across, z towards the tail.
- **ROOF** Roof and side: half width against height, a low arch that meets the mattress line.
- Light line along the edge of the walk strip and a warm line up by the crown.
- Handrail down the middle of the roof, with smoke detector and air outlets.
- **berth** One bunk: mattress, folded blanket, pillow, belt, reading lamp, curtain, sign.
- Belt across the mattress.
- **px** Service panel at the head: reading lamp on a neck, air outlet, switches, oxygen door.
- Bulkhead between bunks at head height, with a grab handle.
- Curtain on a rail, pushed to the foot end or drawn across.
- **entry** Hatch and stairhead at z = 0 with its rail, the notice, an interphone and an extinguisher.
- Pillows and blankets come from `softGoods`; the beds keep clear of the drawn curtain.

## `areas/cabin.ts`

- **CRUISE** Sky at cruise height, drawn by tools/cruise-sky.py; the sun directions are the ones used there.
- **HERO_SEAT** The seat whose screen can be taken off: row 10, aisle seat on the port side, seen from row 11.
- **STATES** Rows left in this many different states; neighbours never share one.
- **heroScreen** The one live screen: a flight map whose aircraft creeps along its track.
- **front** Entry with the flight-deck door, crew seats, wardrobe and the forward galley.
- Lavatory to port, wardrobe to starboard, both only as deep as the door allows.
- **aftGalley** Lavatories, service doors and the rear galley. `open` leaves out the port lavatory, whose room is an area of its own.
- **seatPoint** A gauge for people in seats: hip point of a seated passenger, area coordinates.

## `areas/cargo.ts`

- **CARGO** Cargo shed, 40 x 30 m. z = 0 opens to the apron at floor level; trucks back up to z = 30, where the yard lies 1.15 lower.
- **CAGE** Valuables cage: the corner of the shed fenced with steel mesh.
- **shell** Portal frames, block and sheet walls, floor marks.
- The bays leave every apron door and dock clear of a column.
- **roof** Sheets between rooflights, purlins, cable ladders, sprinkler main, high bays.
- **docks** Dock doors seen from inside: three shut, one rolled up over the truck.
- Leveller plate in the floor with its yellow edge.
- Foam shelter round the opening.
- The other side of the yard: wall and fence, grass bank, lamp posts.
- The neighbour across the road: another shed with its own docks.
- **storage** Racking with mixed freight, and what waits on the floor.
- Floor scale with its display.
- **inUse** What a shift leaves behind.
- Forklift tracks, both wheels 0.95 m apart: along the lane, into each dock, out of the apron doors, turning.
- Wrapping bench by dock 1.
- **cage** Mesh cage for valuables with its gate, shelves, table and the bullion cases on a pallet.
- **shelf** Steel shelf bay with small consignments, facing +z.
- **airside** Container build-up on ball decks by the apron doors, and the apron outside them.
- Containers and dollies parked along the edge of the apron.
- **netPallet** A full-size aircraft pallet built up with freight under film and a diamond net.
- **net** Diamonds on a flat sheet of width l, laid on each side; clipped at the edges.
- **traffic** Truck at the dock, forklift with a pallet on its way there, a hand pallet truck.
- Lip of the leveller down onto the truck bed.
- Rows of containers wait on dollies outside, as at Taipei Songshan (`cargo/taipei-songshan-airport-air-cargo-warehouse`). Loose, so they cost no bake.

## `areas/checkin.ts`

- **CHECKIN** 48 x 24 m. The desks stand with their backs to z = 0; the doors to the kerb are at z = 24.
- Back wall behind the collector belt: white panels under a navy fascia.
- Side walls with a way through to the rest of the terminal.
- **roof** Steel trusses along z with glazed strips between them, so the sun lies in bars on the floor.
- **tx** Truss under the solid part, triangular in section.
- Lamps on the truss: tubes shining down.
- Columns carrying every second truss.
- **outside** The kerb: canopy, pavement, road with a crossing, and a car park across the street.
- **pz** Car park: slabs, parapets and columns.
- **cz** Collector belt behind the agents, dropping to the baggage hall at the far right.
- **hz** Header beam with numbers and one screen for each desk.
- Light washing the wall from behind the timber's lower edge.
- Name of the airline on the timber above.
- Two serpentine queues in front of the open desks.
- Departures board, hung in the middle, read from the doors.
- Hanging direction signs.
- Trolleys nested by the doors, some left about; bins, light boxes, cameras, a cleaner's cone.
- Beside the passengers in the queue and at the desks.
- A yellow line to wait behind at each open desk.
- **PRIORITY** The two desks at the left end are for first and business: a carpet, brass posts and a sign over its foot.
- **OVERSIZE** Oversize baggage at the left wall, with the things people bring to it.

## `areas/coast.ts`

- **HAZE** The town, its bay and the airport from the air: for cameras from 200 m up. Nothing here is meant to be seen from the street.
- **coastline** Lit by sun and sky alone, so there is no light map to bake.

## `areas/cockpit.ts`

- **cockpit** Flight deck in cruise. `state` gives the displays another flight than the calm one.
- Two dome lamps in the ceiling dimmed with the cabin's mood light.

## `areas/control.ts`

- **CONTROL** Agents' control room, 15 x 12 m. Everyone faces the wall of screens at z = 0; the row at the back stands on a step.
- Walls: fabric acoustic panels on a dark wall, timber low down at the back.
- Back wall: oak panels with a run of shelves.
- Ceiling: dark void, acoustic rafts with a line of light round each, spots on the wall.
- **videoWall** Eight 55-inch class panels in a thin-frame wall, with a ledge, sign, clocks and speakers.
- Panel joints: 1.8 mm glass edges.
- The light the wall throws into the room.
- **position** One operator's place: console, three monitors on arms, chair and what gathers on a desk. The operator sits at z + 0.75.
- Console body: dark metal carcass, linoleum top, slatted back rail.
- Headset on its stand, a radio, a pen.
- **edges** Side of the room: printer, files, plan table, coat rack.

## `areas/den.ts`

- **DEN** The dishonest handler's spare room upstairs in the house, 4.4 x 3.8 m: window at z = 0, workbench on x = 0, bed on the other side.
- Old pine boards, each its own piece with its own shade.
- Skirting and picture-rail moulding, mitred in the corners by overlap.
- Sash window: box frame, two sashes with one bar, sill, outside reveal.
- Curtains drawn half back, hung in folds from a pole.
- **IN** More daylight than outdoors, so that one exposure holds the room and its lamps; the window goes bright, as on film.
- **street** Outside: the garden fence, trees and the houses behind.
- **drape** One curtain hung from y down to `drop`, gathered into `width`, falling in deep folds.
- Workbench along x = 0; its user sits at x + and faces the wall.
- Tool holder, pliers, spool of filament, small parts boxes.
- **lap** Open laptop.
- **bed** Single bed with a rumpled blanket and, open on it, a case that is not his.
- Bedside table with a lamp that is on when it is dark.
- Chest of drawers beside the door, low enough to look over; rug; paper-globe ceiling lamp; poster.
- **GEL** Dark sheet outside the window, as a film crew hangs it: the room is lit by full daylight and the street still keeps its colours.
- Socket with an adaptor and the bench's cables.
- The pillow comes from `softGoods`.

## `areas/hangar.ts`

- **HANGAR** Maintenance hangar for one 737: 48 m wide, 56 m deep, 17 m to the trusses. The doors at z = 0 stand open to the apron (-z); the aircraft faces them.
- Sealed pale floor with a clearance outline of the aircraft and walkways.
- Walls: block to 3 m, sheet above, columns every 8 m with their yellow feet.
- Sliding door leaves on three rails, stacked to the right; header over them.
- **roof** Lattice trusses across the hall, purlins, bay lamps, an overhead crane and heaters.
- Sheet above the wall heads closes the depth of the trusses.
- Travelling crane.
- **lining** Lined hold behind the open cargo door, so that the skin does not look hollow.
- Stairs at the front door on the port side, a platform at each engine, one at the wing's rear edge and a tail dock.
- Jacks beside the wheels, chocks, drip trays under the engines.
- **workshop** Benches, tool boards and chests along the left wall; oil drums; extinguisher trolleys.
- Vice, and brake discs from a wheel under repair.
- **stores** Right wall: racking with cartons, wheels on a stand, a spare engine on its cradle.
- Inlet blanked with its red cover.
- **glassOffice** Lit office in the back left corner with a look over the floor.
- **SIGN_X** The sign over the doors hangs between two columns, not behind one.

## `areas/hilltop.ts`

- **HILL** Hilltop ground station: the dish at the origin, trailer to +x, track in from +z, hills falling away all round. The sun sets behind it at -z.
- **noise** Smooth noise from -1 to 1.
- **hillAt** Height of the ground: level by the dish, then slopes, then ridges out to three kilometres.
- **land** Rings of ground, finer near the middle: turf, then the far hills in the same sheet.
- **strip** Gravel yard and the track down the hill, laid over the turf.
- **mast** Lattice mast with whip antennas and a wind vane.
- **fence** Chain-link fence with barbed strands, open at the track.
- **l** Diamond mesh as real wire: two sets of slanting strands per bay.
- Cable trench covers from dish to trailer, drums, cones of spare conduit, stones.
- **scrub** Low scrub in drifts over the slopes, from the fence out to a kilometre and a half: the crowns of small trees, their trunks below the ground.

## `areas/hold.ts`

- **HOLD_SPEC** The forward hold of the aircraft on stand 12, its door open on the apron.
- **HOLD_CAMERA** The security camera over the forward bulkhead, in the area's own coordinates: position, target, vertical field of view.

## `areas/house.ts`

- **STREET** Suburban street at the dishonest handler's house. The house faces -z; kerb at z = -9, road to z = -16, more houses round about.
- Pavement slabs, a grass strip, the lawn, the drive with its joints.
- Path from the pavement to the porch steps.
- **run** Board fences between the back gardens, set back from the front.
- Letter box, wheelie bins by the garage, a hose on its reel, a doormat's worth of clutter.
- Overhead lines on timber poles across the road.
- **PARKED** Cars at the kerb and on the drives.
- Both ends of the street run into a cross street with a house facing it, so that no view down the road meets a side wall.

## `areas/interview.ts`

- **INTERVIEW** Airport police interview room, 4.2 x 3.4 m, no window: table, recorder, camera, one-way glass in the +x wall, door in the +z wall.
- Fabric sound panels round the table, a timber rail below them, skirting.
- One-way mirror in a deep frame.
- **recorder** Recorder on a wall shelf beside the table with its running clock, and a camera in the corner.
- **plainChair** Stacking chair, bent tube with padded seat and back, seat 0.48 m high; the sitter faces +z.
- The one-way glass is a real `mirror` on the lit side.

## `areas/kerb.ts`

- **KERB** Departures kerb outside the check-in hall, in that hall's own metres: the doors stand in the glass front at z = 24 (x = 9, 12, 36 and 39), the pavement runs to z = 31.5. Traffic keeps right and comes from +x: a drop-off lane, two through lanes, an island with the bus stop, the bus lane, then the car park. The canopy covers everything as far as the island.
- **front** Glass front with the lit check-in hall behind it.
- The wall is built looking out of the hall, so its openings are mirrored about x = 24.
- Pavement: 60 cm slabs, a dished channel, granite kerb, tactile strips at the crossings.
- Drop-off lane line, lane line, edge line, bus lane.
- Zebra on a flat-topped hump, with dropped kerbs and studs for blind walkers.
- Oil, tyre marks, patches, gum and stains on the slabs, drains.
- **canopy** Steel canopy on raking columns, soffit of white boards with strip lamps and spots over the pavement.
- **carPark** Multi-storey car park across the road, with parked cars' shapes left to `traffic`.
- Hung across the pavement, read by people walking along it.
- Gantry over the road, read by drivers coming from +x.
- No stopping plates on the columns, and a crossing sign at each zebra.
- Trolley bay: rails with nested trolleys, fee machine.
- Kerbside bag check: a stand with a scale, tags and a small canopy sign.
- Bus stop on the island: glass shelter, bench, flag.
- **WEST** Kerb on the driver's right, so every car points to -x.
- **colours** Cars in the car park: along the front row of the ground and first floors.
- **passing** Three cars and a coach that keep passing in the through lanes.
- **beyond** What a camera at the kerb sees past the hall: the road and its kerbs 420 m each way, the building's next bays, hills on three sides.
- **carParkGate** Way in and out of the car park: ticket posts, arms, height bars.

## `areas/lavatory.ts`

- **LAV** Aircraft toilet, about the size of the 737's forward one: 0.88 m wide, 0.98 m deep, 1.95 m high. The folding door is at z = 0, the toilet stands against the back wall (-z), the basin on the right (+x).
- The left wall leans in towards the ceiling as the cabin's side does.
- The corridor outside.
- **bowl** Vacuum toilet: moulded shroud, dark seat and raised lid, steel bowl, flush button.
- **basin** Steel basin in a corner shelf, tap with two push heads, mirror, towels, soap and the waste flap.
- **front** Curved cupboard front that follows the shelf, with the waste door in it.
- **small** Paper, grab handle, placards, call button, changing table.
- Changing table, folded shut.
- **door** Two-leaf folding door hinged on the left; closed when its angle is 0.
- **outside** The rear galley and three rows of the cabin, seen when the door is open.

## `areas/lounge.ts`

- **LOUNGE_SPEC** Gates 10 to 14, one floor above the apron.
- Pale stone tiles along the shops and the glass, a carpet island for the seats.
- Warm-air convector under the glass.
- End walls in stacked stone-coloured panels.
- Timber ceiling with dark slots, lifted along the middle.
- Light lines set into the slots between the slats, small downlights between them.
- **chargers** Charging posts between the rows.
- **gate** Gate 12: counter, boarding gates, doors to the bridge.
- The bridge just behind the doors.
- Wall panel with the gate number behind the counter.
- **SHOPS** Shop units along the back, open to the concourse.
- **shelves** Goods as rows of small boxes and jars, wall units at the back and gondolas in front.
- Till.
- Plants stand in the planters as models.
- **at** Gate screens and hung signs.

## `areas/office.ts`

- **BUREAU** Investigator's office, third floor, 5.4 x 4.6 m. Windows in the wall z = 0, the case board on x = 0, the door at z = 4.6.
- **panelLamp** One tube panel lit over the desk, one at the door off at this hour of the shift.
- Radiator under each window.
- **street** What the windows look onto: a brick block of flats over the road, its roof line and the sky.
- The investigator sits with the window behind, facing the door.
- Pens in a tin, stapler, open notebook.
- Visitor's side: two chairs, filing cabinets, boxes of case files, coat stand, bookcase.
- Bookcase on the door wall.

## `areas/passport.ts`

- **PASSPORT** Border control on the way from an international flight to reclaim. 26 x 24 m, 3.7 m high. Travellers come in at z = 24, queue, pass a booth (left) or an automatic gate (right) at z = 9.5 and leave at z = 0 for baggage reclaim.
- Way in from the pier, way out to reclaim, and the lit corridors beyond them.
- Ceiling: 60 cm metal tiles, lines of light across the queue, a lowered navy raft over the control line.
- **queue** Two switchback queues: all passports to the booths, chipped passports to the gates.
- Wait-here lines: a yellow bar two steps before each counter.
- **inUse** Signs of use: worn lanes, notices, forms, sanitiser, bins.

## `areas/reclaim.ts`

- **RECLAIM** 34 x 28 m under the gates. Passengers come in at x = 34; customs and the way out are at z = 28.
- Walls: large porcelain panels, one wall in deep blue behind the carousels.
- Beyond the openings: the arrivals corridor and the way out.
- Ceiling: white metal planks with dark gaps, lines of light over the carousels.
- **carousel** Sloped-plate carousel; bags slide in from a hooded feed on the island.
- Island: steel deck, feed hood with rubber curtain, number totem.
- Screens over both ends.
- Baggage service desk on the left wall.
- Rows of trolleys, seats, bins, and the queue to customs.

## `areas/restroom.ts`

- **RESTROOM** Public toilets of the terminal, 8.4 x 6 m: the way in at the front left (z = 6), five basins on the +x wall, five cubicles along z = 0, the last one `wide` for a wheelchair.
- **tiles** Wall of 60 x 30 cm tiles with grey joints, along x from 0 to `l`, facing +z.
- Way in: an open passage without a door, as in most terminals, and the corridor beyond it.
- Ceiling: white metal strips, spots, a light line over the mirrors, a floor drain.
- **toilet** Wall-hung toilet with its duct panel, flush plates, paper drum, brush and bin; back to z = 0.
- **accessible** Grab rails beside and behind the seat of the wide cubicle, 0.86 m up, and the wall beside its toilet.
- **cubicles** Laminate walls on steel feet; the doors are pieces that turn on their left edge.
- **x0** Baby-change shelf beyond the last cubicle.
- **basin** Oval bowl under the counter with its tap and soap spout; the wall is at z = 0.
- **counter** Counter with a hole over each bowl, mirrors, and hand dryers on the end wall.
- **wetFloor** Folding yellow warning board.

## `areas/runway.ts`

- **RUNWAY_SPEC** The runway from its threshold at the origin to -z, taxiway Alpha at x = 122 with the holding point at x = 76, the fire station and terminal beyond it. Every 160 seconds one airliner lands, a second lines up behind it and takes off, and a third rolls up.
- **runway** Lit by sun and sky alone and all of it seen in the open, so there is no light map to bake.
- **TOWER** Foot of the control tower.
- **airfield** The whole field with its traffic, as one group a stage can put anywhere: the control tower looks down on it.
- Joints of the paving lanes and patches of newer asphalt.
- **LINKS** Connectors from taxiway Alpha to the runway, by the z of their centre line.
- **on** Lead-in from Alpha, lead-on to the runway centre line; the first link serves only take-offs to -z.
- Enhanced centre line and painted runway number before the line.
- **exit** Fast exit after the touchdown zone.
- To the terminal.
- Runway guard lamps: a pair of flashing ambers either side of the line is drawn steady.
- **taxi** read by a pilot rolling to -x
- Distance left, in thousands of feet.
- Fire station with its bays open to the taxiway, at a point it can reach both runway ends from.
- Terminal and stands, seen across the taxiway.
- Glide-slope mast and its hut.
- **RUNWAY_TREES** The wood outside the fence along the whole field, the one behind the far end, and the trees of `landsideTrees`.
- **apronPaint** Joints, taxilane, service road and stand lines of the apron, drawn for a camera in the tower.
- **origin** Where the field's zero lies in the area: the tower has it 372 m off and 31.6 m down.
- Layers of ground a few millimetres apart flicker into each other from the tower, 600 m away. Each layer has its own step towards the lens instead: see `^` under materials.ts. The step has no slope factor: with one, the ground would climb over wheels and sign posts.
- Perimeter fence with its patrol track and a road outside.
- **grass** Mown grass between the runway and the holding point, where a camera at eye height sees single blades.
- **for** What the mower leaves standing: seed heads and tussocks in patches, thicker away from the pavement.

## `areas/security.ts`

- **SECURITY** Room 24 x 30 m, 5.2 m to the timber. People enter at z = 30 and leave to the gates at z = 0.
- Large-format terrazzo tiles 1.2 x 0.6 m with real joints, on both levels of the doorways.
- Side walls: painted board with a timber dado band and shadow joints.
- End walls with a wide way in and out.
- What is seen beyond the two openings: a lobby wall and its light.
- Ceiling: black void, services, timber baffles and lines of light between them.
- Tree columns: a steel stem that opens into four arms under the timber.
- Divest table with its fill-in on the passenger side.
- Operator, on the staff side.
- Glass between the lane and the walkway.
- The way through for people.
- Wrapped cable drop from the ceiling to the machine.
- Yellow line to wait behind.
- Lane number: a lit cube hung over the entry.
- **inUse** What a day of passengers and three shifts leave behind.
- Loaded trays on the way in and out, one bag on the bed.
- Search table: gloves, spray, cloths, forms; an officer's bits by the screens.
- Hazard tape where the cable crosses, worn yellow edge of the staff side.
- Bags kept back for a search, and the lost property of the morning.
- Serpentine before the four lanes, entered on the left from the hall.
- Document check desks.
- Bottle bins where the queue ends, with what people gave up.
- Hanging direction sign over the way in, seen from the queue.
- Wall screens with the tray advice, changing every six seconds.

## `areas/simulator.ts`

- **SIM_HALL** Simulator hall, 27 x 19 x 10 m. The cabs face -z; people cross from the gallery at z > 4.3 over a drawbridge.
- **simulator** The near one flies a session, slowly banking and riding small bumps; the other rests level.
- **wall** White block to 3 m, flat metal panels above; a band of industrial glazing in the wall at -x.
- Panel joints, steel frames, base rail.
- Equipment door for bringing a cab in.
- **gallery** Gallery along the back at cab height: deck, rails, stair, a drawbridge to each cab, the windows of the computer room below.
- Bridge: down onto the resting cab, folded up by the one that flies; then a yellow gate closes the gap in the rail.
- **steps** Stair down at -x.
- Under the gallery: computer room wall with a long window and server lights; above it, a door to the briefing rooms.
- **floorThings** Floor marks, barrier, workbench, trolley, spare parts.
- Workbench by the wall at -x with a vice, tool chest, drawings; a trolley with gas bottles.
- The rails of the raised gangway lie folded against it.

## `areas/staffroom.ts`

- **STAFF** Ground crew's room under the terminal, 9 x 6.5 m, no window: lockers along x = 0, roster and radios on z = 0, kitchen on the +x wall, door in z = 6.5.
- Cable tray and a duct cross under the tiles, as in any basement room.
- **lockers** Steel lockers 300 x 480 x 1800 mm on a plinth, sloping top, vents, number, padlock on most; the doors are pieces hinged at their +z edge.
- Inside the open one: a jacket on its hook, boots, a bag on the shelf.
- **bench** Slatted bench before the lockers, with boots under it and a vest thrown over.
- **briefing** Wall z = 0: shift board, flight screen, radios on charge, time clock, cork board, hooks with vests.
- Radios on a charging shelf.
- Time clock by the lockers with its card rack.
- Hooks with vests under the ceiling line at the left.
- **kitchen** Worktop with sink, kettle, microwave, coffee machine; fridge at its end; cupboards above.
- **middle** Table with chairs, a shift's leftovers on it.
- The vests on the hooks, over the bench and in the locker come from `softGoods`.

## `areas/tower.ts`

- **CAB** The glass cab on top of the control tower: twelve sides, 31.6 m above the airfield, whose runway lies 372 m off at -x. Local, ground and clearance controllers sit in that order from +z to -z behind a desk that follows the windows.
- **FIELD_LAMPS** Panel that switches the runway's, taxiways' and approach lamps.
- **consolePanel** What is let into the raked face of a desk: that panel with a handset, or key rows, knobs and a loudspeaker. The desks beside a radio panel carry only the right half.
- **MOOD** Lamps over the desks are turned low so that the glass stays clear; at night only these are lit.
- **toward** Draws in the frame of the wall at turn `a` (0 is +z, a quarter turn +x): +z points out, the origin is the cab's middle.
- **c** Mullion on the corner, leaning out with the glass.
- **down** Tinted sun films on rollers, pulled down by different amounts on the runway side.
- Ceiling: ring of dimmed spots over the desks, air outlets, smoke heads.
- **radar** Radar picture of the traffic round the field, turning with t.
- **seen** one turn of the aerial
- **weather** Wind, pressure and the runway in use: the figures read out with every clearance.
- **RADIO** Radio panel: rows of lit keys with frequencies.
- Eleven short tops make the curve, from +z round the runway side to -z.
- Raked face under the sill with the radio panels and phones let into it.
- Screens stand low so that nothing hides the runway.
- Strip board: a raked metal tray with rails of paper strips.
- Weather and clock hang over the glass, read with the head up.
- **toward** Signal lamp on its cord, for aircraft whose radio has failed, and two pairs of binoculars on the sill.
- **binoculars** Binoculars standing on their eyepieces' side, 17 cm long.
- **middle** Behind the controllers: the supervisor's island, the stair well with its rail, kettle corner.
- Stairs down, railed on three sides.
- Low cupboards round the back, with a kettle, cups and a printer.
- **gallery** Narrow walkway and rail outside the glass, and the edge of the roof.
- **SEQUENCE** The controllers' second screen: what is due to land and leave.

## `bake-export.ts`

- **packForBake** Packs an area for tools/bake-airport.py: a JSON header, then per mesh its positions, normals, colours and indices. `target` meshes receive light in the map; the rest only block, bounce or give it. Vertices are moved one by one into plain floats: `applyMatrix4` on the packed coordinates of a downloaded model would crush it into a 2 m box at the origin.
- **given** What a mesh gives off: the number in a lamp's key, or for a lit picture its brightness times the mean of a page. Both are packed at full strength; the bake turns moods and pictures down per state.

## `baked-light.ts`

- **means** Mean of the light map inside the room for each state, the level at which reflections are left at full strength. One mean for all states would kill reflections at night; ground in front of the doors would lift it.
- **geometryChecksum** Cheap fingerprint of a mesh, so that a light map baked for older geometry is refused instead of smeared.
- **attachBakedLight** Puts the light map `light/<name>.exr` on the kit meshes it was baked for.
- Cycles stores the radiance of a white surface; three.js wants irradiance.
- **lightByMapOnly** Diffuse light comes from the map alone, and reflections fade where the map is dark (under desks, behind cabinets).

## `contact.ts`

- **makeContactShade** Dark ground under people and loose things, which are not in the light map. A camera under the floor looks straight up and keeps how high the lowest loose thing stands over every point, 4096 x 4096, there only while the area is shown. The map goes with the film camera: wide lenses get a small sharp square, long lenses a larger one further out, so a texel stays about as small as a pixel. It moves in whole texels, otherwise the shade would crawl.
- **follow** Draws the map; `afterCamera` calls it, after the camera is set and before the picture. Repeated furniture is left out: its shade is in the light map.
- **contactShade** Part of the baked light that still reaches a point of a floor, a belt or a deck: 16 directions, 6 steps from 1 to 60 cm in each. A thing is taken to be half a metre tall. The start of each direction differs, so that the steps do not show as rings. Only the baked light is dimmed; the sun has its own shadow.
- Heights go to a filtered colour map: read from the depth buffer, which cannot be filtered, the shade came out in square blocks.

## `extras.ts`

- **CLIP_SEAT** The UAL sitting clips are made for a seat this high; a person on another seat is lifted or lowered by the difference.
- **walks** Walks a line over and over: out of the far end, back in at the near end.
- **downBridge** Down the boarding bridge over and over: level to the first tunnel, then along the slope to the cab.
- **tugDriver** At the wheel of the bag tractor, in its own metres: seat top 0.86 m, floor 0.4 m.
- **handsOn** Both hands flat on something: points in the area's metres, fingers pointing `along`, palms facing `palm`.
- **grips** Both hands on the two sides of a thing, palms towards each other.
- **drives** Sits in a car or bus of the area by its name and rides along; `seat` is the hip point in the vehicle's own metres. **CAR_SEAT** fits the sedan and taxi, **BUS_SEAT** the city bus.
- **leads** Leads a working dog on a slack leash, a step ahead on the person's left. Its paws follow the ground the person covers.
- **CREW_CASE** Black cabin trolley of the crew.
- **tows** Pulls a case along on its two back wheels, tilted, by the right hand.
- **lifts** The forklift driver: left hand on the wheel, right hand at the levers. The seat of that truck is 0.36 m above its floor plate and the clip sits at 0.47, so the feet are lifted onto the plate.
- **buckled** A passenger in a cabin seat, leaning back with the belt on: looking ahead, at the seatback screen or the phone, out of the window, asleep, or talking to the neighbour. The clips lean forward as on a bench, so the trunk is turned back to the seat first.
- **seatBack** The front of a row's backrest at a height. The passenger is moved until the root of the spine is 0.125 m in front of it (half a trunk), so that the back touches the seat and never comes out behind it.
- **EXTRAS** The people who belong in each area. A film may leave them out with `people: false` and cast its own with `makePeople`.
- **peopleOf** Who belongs in an area; aboard an airliner that depends on the hour.

## `flights.ts`

- **AIRPORT** The invented network of Halven International. No real airline, airport or city code.
- **flightTable** Flight table for boards and hung screens.
- **airlineMark** The airline's name with its mark: two rising bars.

## `kit.ts`

- **Mat** A material key from materials.ts, with an optional tint: "paint#f2c200".
- **bevel** Bevel width in metres; 0 keeps sharp edges.
- **PLAIN** Average albedo (or metal colour) of a material used without a tint.
- **Kit** Collects primitives into one mesh per material. x and z are a piece's centre, y its underside; UVs are in metres. The same calls always give the same vertices, which is what the baked light maps are keyed on.
- **at** Everything built inside `draw` is moved to (x, y, z) and turned by ry.
- **stamp** Copies what another kit holds, in the current frame: build a thing once, place it many times.
- **strap** A flat strap through points; `up` is the direction its flat side faces.
- **geo** Adds raw geometry (indexed or not) in the current frame.
- **cyl** An upright cylinder; `r2` is the top radius, `axis` lays it along x or z instead (y is then its axis height).
- **pipe** A round pipe through points; `bend` rounds the corners by that radius.
- **extrude** A flat outline (metres, x right and y up) pushed `depth` along z, centred on z.
- **lathe** Turned profile: [radius, height] pairs from the bottom up; from the top down it is seen from inside, as a bowl is.
- **sheet** A single-sided sheet centred on (x, y, z), facing +z before it is turned.
- **print** A printed sheet from prints.ts, at any size, facing +z before it is turned; `repeat` runs a strip on along x.
- **stain** Dirt from materials.ts (stain_oil, stain_tyre) lying on the ground.
- **floor** A floor (or, with `down`, a ceiling) between two corners.
- **wall** A straight wall from (x0, z0) to (x1, z1) with rectangular holes: u along the wall, v up from its foot.
- **build** One mesh per material key, named after it.
- **bevelledBox** A box with chamfered edges whose normals blend across the chamfer, so every edge catches a highlight.
- **length** TubeGeometry samples evenly by length, so short bends need a dense walk along the whole path.
- **creaseNormals** Splits normals where faces meet at more than `angle`, keeps them smooth elsewhere.
- **insideOut** The same shape seen from inside, for bowls: faces and normals turned round.
- Wood grain runs along the longest side of every `timber` and `wood` box.

## `light.ts`

- **activate** Makes this area's probes and reflections the ones the scene uses.
- **dress** Sky, haze and reflections again, for a film whose light timeline also writes them every frame.
- **loadOutside** The sky seen through windows and over the apron, or null for a closed room.
- **liveLights** Sun, floodlights and reading lamps as real lights. Up to 35 m round, a 4096 shadow map gives 17 mm per texel; larger areas take 8192. The shadow maps leave the graphics card when the area is left. Both sides of every surface throw a shadow: a wall is often one sheet, and with only its back drawn the sun came through at the corners.
- about 1 cm of the sun's 300 m range
- **gel** Dark see-through sheet for a window; hidden while light is measured, so it only changes the picture.
- **sunbox** Middle and radius of the space the sun's shadow map covers.
- **lightArea** Takes the light of a baked room for everything that is not in its light map: reflections and a grid of light probes.
- **filmLamps** The film's own lamps (key, fill, rim of its light rig) shine at their default strength while the film opens. Taken into the probes, they made people and loose things twice as bright in the shadows.
- **first** Two rounds: metal is black in the first picture because it has nothing to reflect yet.
- **mistTheHorizon** Where an area has haze, the sky's own picture is lifted to the haze's colour from 9 degrees above the horizon down, and is that colour below it. Distant ground and sky then meet in one tone in every direction. Brighter parts of the sky, such as a sunset, keep their light.
- The sun is 0.53 degrees wide: its shadows blur by 9 mm for every metre to what throws them.

## `lookdev.ts`

- **PCSS_LIGHT** The sun is 0.53 degrees wide, so a shadow is sharp at a foot and soft from a roof. `light.ts` sets each light's `shadow.radius` so that this one number means the true angle of the sun or the size of the lamp.
- **AIRPORT_CDL** AgX alone leaves sunlit white paint at mid grey. This lifts it to paper white with a camera's contrast; every area's exposure is set under it. The small offset is a lens's flare: measured over all areas, real photographs keep their darkest hundredth at 0.04 of white, not at black (`tools/tones.py` in films/airport-world compares stills with the reference photographs).
- **setupLookdev** The red film halo round lamps is off: these halls have dozens of bare lamps, digital cameras show no such halo, and a white lamp blooms white. `post.physicalHalation` brings it back.
- **PCSS_LIGHT** Size of a shadow's light at shadow.radius 1; light.ts sets each radius from the true size of its lamp or of the sun.

## `materials.ts`

- **ceramic** Tile joints drawn in the shader. Never model them: a light map is too coarse for a 3 mm gap and smears it into a black band.
- **turned** The picture's grain runs across; it is turned a quarter so that every grain runs along v, which is what the kit lays along a plank.
- **colour** Folder under textures/ and the files used from it.
- **rough** Green channel is roughness.
- **mean** Mean linear colour and roughness of the maps, divided out so that a tint is the real average albedo.
- **tile** One tile in metres.
- **mown** Width of a mower's lanes on grass, laid light and dark by turns, with dry patches.
- **tiled** Carpet laid in 50 cm tiles, each turned a quarter from the next, with streaks in the yarn; the number is their strength. `carpetStreak` follows the gate carpet photographed in `lounge/`, `carpetTile` the quiet one of offices.
- **wear** How strongly slow, world-placed variation shows in colour and gloss: 0 new, 1 used hard. It has two scales (hand and room), dirt that rises 40 cm from the floor on anything upright, and faint runs down walls.
- **smudge** How much of the roughness map's contrast is kept.
- **grey** 0 keeps the texture's own hues, 1 greys them so only the tint colours the surface.
- **LAMP_DRAWN** Lamps are drawn no brighter than this, so they bloom a little and never flood; the bake uses the full value.
- **loadMaterials** Loads the surfaces named in `keys`; "glow<n>" and "mood<n>" keys are lamps of radiance n, the second kind turned by `mood` (red, green, blue).
- **STAINS** Dirt that only darkens what it lies on, so it needs no light of its own. UVs run 0..1.
- **stain_tyre** Rubber laid down along the piece's depth: `stain(key, width, length, ...)`.
- **makeWrap** Stretch film round a pallet: many clear layers, creased and shiny.
- Edges of the overlapping turns, climbing a little as the wrapper goes round.
- **makeMesh** Welded wire mesh, 50 mm squares of 4 mm wire; UVs in metres.
- **SKIN_ROUND** Metres of skin per radian round a fuselage, the second coordinate of "airframe" UVs; the first is the station.
- **airframeNormals** Aircraft skin: flush rivets an inch apart along frames and stringers, and sheets that bulge a few tenths of a millimetre between them, which is what makes reflections in a real fuselage wobble. Half floats, because those slopes vanish in 8 bits.
- **applySkinDirt** Each sheet a shade off its neighbour; oil and dust drawn back along the belly.
- **lightLamp** Sets what a lamp gives off; it is drawn capped at LAMP_DRAWN.
- **layer** A key with `^n` before its colour, as in `paint^5#d9d9d3`, is the same surface drawn n steps nearer to the lens, for flat things that lie on each other out of doors.
- **applySkinDirt**, the streaks: they fade out where one is thinner than a pixel. Left in, they turned white aircraft grey and mottled from 30 m on.
- **ceramic** Size in metres of the ceramic tiles drawn on it; walls are laid half over.
- **clearGlass** Opacity is only the film of dust on the pane; the mirror image keeps its full strength and hides what is behind by as much as the glass reflects.
- **applyCeramic** Joints are drawn, not modelled: a light map is too coarse for a 3 mm gap and smears it into a black band.

## `models.ts`

- **FILES** Models kept as a folder with their textures; the rest are models/<name>.glb.
- **TURN** Downloaded models whose front does not face +z in the file, in radians.
- **model** A downloaded model at a real height in metres, standing on y = 0 at its middle, front to +z.
- **holder** Measured as posed: a rigged model's own bounds say nothing about its size.
- **car** A plain, unbranded car in any paint, front to +z.
- **BAG_HEIGHT** Real heights of the scanned bags, handles up. They stay shut; bags that open are drawn in things/luggage.ts.
- The scan's red is a toy's; polycarbonate in a hall is darker.
- **truckChassis** The box truck without the closed body it came with, front to +z: cargo's `truckBody` sits on it.

## `parts.ts`

- **staged** Anything a stage can hold. `object.userData.update(t)` moves the parts that move.
- Every area whole, without its baked light.

## `people.ts`

- **blackCloth** The darkest cloth there is still gives back about 3 % of the light. The clothes in the Rocketbox pictures go down to nothing, which turns a black suit into a hole in the picture.
- **hiVis** High-visibility waistcoat with two silver bands, painted over whatever the trunk wears.
- **brightVest** The waistcoat Rocketbox workers already wear is a washed-out tan: its cloth becomes fluorescent, its silver bands stay.
- **boots** Black safety boots.
- **dark** Every cloth and hat pixel darkened: a light blue foreign uniform becomes a midnight blue one.
- **darkCap** The cap is painted on the head's picture: its light blue cloth goes dark too.
- **plainPatch** The words on the chest and the cap go.
- **head** Someone else's head.
- **without** Left at home: pieces of the body's own file, by the end of their material's name.
- **pass** Wears a staff pass with this name on it.
- **CLIPS** Free UAL motion clips, by what a person is doing.
- **built** Kit pieces as one movable group, for something a person carries.
- **ownHands** Keeps the body's own skin after a change of head. Business_Female_02 has trousers so near to skin that matching them to the face turned the trousers brown and the hands white.
- **hang** Hangs a thing on a bone, `at` in metres from it along the body's own left, up and forward while it stands in its bind pose.
- **wearPack** Rucksack on the back, its straps laid over whatever this body wears; `pack` in an extra gives the colour.
- **noChestPrint** The maker's name on a tracksuit top goes.
- **wearPass** Staff pass on a ribbon round the neck, laid on the chest wherever this body's cloth is.
- The belly comes forward once the body leaves its bind pose, so the ribbon hangs further out the lower it gets.
- **makePerson** A person in uniform. `size` caps the pictures: 2048 for a face near the lens, 1024 for everyone else. `indoors` leaves the ear defenders off.
- **without** Ground staff wear ear defenders, not the hard hats Rocketbox gives its workers.
- **at** Standing or sitting: where, facing (0 is +z) and what they do. Give `cues` instead for a walk.
- **indoors** Ear defenders left off.
- **rides** Label of the vehicle this person moves with; `at` and `yaw` are then in its own metres.
- **pose** Runs after the motion clip: hands onto things, eyes onto someone, things into hands.
- **bring** Built once with the person, for `pose` to move.
- **makePeople** `vehicles` are the objects an extra may ride, by label.
- **newHandset**, **onThePhone** Everybody whose act is `phone` holds a handset at the ear; nothing has to be asked for. A hand that is `busy`, such as with a case it pulls, is left alone and the other one takes the call.
- **pilotShirt**, **serviceShirt** White or tinted shirt painted over what the body wears: collar, tie, shoulder bars with their stripes. **firmMark** takes a maker's badge away.
- **pilotTie** Black tie painted on the open-collar white shirt of the first officer, knot under the collar and blade down the chest.
- **wearPlate** Two words on the chest: BORDER CONTROL, CUSTOMS. It is laid on the cloth with the arm hanging, because the chest moves with the shoulder and would swallow the outer half.
- **captainFlying**, **copilotFlying** The same two pilots in shirt sleeves with headsets, for the flight deck; `captain` and `copilot` wear their jackets.
- **CALM** Rocketbox heads frown at rest; everybody wears this unless a pose sets another face.
- **lying** On their back in bed: where the top of the head rests on the mattress, and the way the feet point (a yaw). Pose and `bring` still see them standing at 0, 0.
- **hangs** The idle clip holds the arms well away from the body, like somebody ready to run; people who wait let them hang.

## `prints.ts`

- **Print** Printed matter used as a kit material "print_<name>", drawn once and shared. Sizes in metres.
- **pictures** Files of this world that `draw` gets loaded, such as faces/captain.jpg.
- **plateKey** Declares a plate once and returns its material key.
- **idPhoto** Draws an ID photograph of the cast (faces/<role>.jpg, 4:5) into a box, filling it.

## `signs.ts`

- **panel** A printed or lit panel facing +z before it is turned; (x, y, z) is its centre.
- **screen** A screen whose picture is drawn again whenever `key(t)` changes, so any frame can be asked for in any order.
- **reword** From now on every sign, screen and label whose whole line is a key here is drawn with the words given for it.
- **pictogram** Pictograms drawn from plain shapes, in a square of side `s` centred on (x, y).

## `things/aircraft.ts`

- **AIRCRAFT** A 737-800 sized airliner in metres: nose tip at the origin, z towards the tail, wheels on y = 0, port side at -x. Published figures: length 39.47, span 35.79 with winglets, height 12.37-12.62, fuselage 3.76 x 4.01, wheelbase 15.60, track 5.72, sills: door 1 2.59-2.74, forward hold 1.30-1.45, aft hold 1.65-1.80 (a real one sits 0.8 degrees nose down; this one is level).
- **DOORS** Openings: station range and height range of the skin that is cut away.
- **SECTIONS** Station, top, bottom, half width: Boeing D6-58325-7 (planning manual) sheets 2-13 and 2-18, the nose and tail profile off square-on photographs.
- **track** Smooth curve through one column of the table that never overshoots (Fritsch-Carlson).
- **angleOf** Angle from the crown (0) down the side to the keel (pi) of height y at station s.
- **skin** Point on the skin; positive angles are on the +x (starboard) side.
- **halfWidthAt** Half width of the body inside the skin at a height, for what is built into it.
- **onSkin** Bends a flat outline onto the skin. Outline points are [station, angle] when `polar`, else [station, height]; `inside` faces it to the cabin.
- **holes** triangulateShape wants the holes to run the other way round than the outline.
- **seam** A thin closed line on the skin along an outline: door gaps, hatches.
- **reveal** The cut edge of an opening, going `depth` metres into the aircraft.
- **foil** NACA four-digit half thickness for a chord of 1.
- **lean** Lean of the rib out of the vertical, for the winglet.
- **surface** A lifting surface through ribs, on side s (1 or -1); `upright` for fins, whose ribs climb in y.
- **strip** A patch of the wing's skin between two spans and two chord fractions.
- Flap track fairings.
- **flaps** Flaps run out behind the trailing edge and slats out ahead of the leading edge, both turned nose down by the setting.
- Double-slotted: a main panel and a smaller one behind it.
- **engine** CFM56 style nacelle: flat-bottomed inlet, fan, exhaust, pylon. `pylon: false` for one that stands on a cradle.
- **loft** Rings of [z, radius, share of the squashed belly], front to back.
- **fanBlade** One twisted fan blade along +y, seen from both sides.
- **noseGear** Nose gear with the ground under its wheels at the origin.
- **mainGear** Main gear of side s (1 is starboard) with the ground under its wheels at the origin.
- **tyre** Aircraft tyre with rain grooves and a bolted hub, axle along x, centred on the origin.
- **finBar** One of the two rising bars of the airline's mark, laid on the fin.
- **PANES** Cockpit glass of one side as [station, degrees from the crown]: front, sliding and rear pane.
- Lap joints along the body, sealed and a little dirty.
- **plate** Static ports, probe plate, placards, the tow limit line by the nose gear.
- Access panels low on the body, drain mast streaks.
- Entry doors to port, lower service doors to starboard.
- **sweep** Navy sweep up into the fin, and the gold line along the body.
- **lettering** Printed words laid on the skin around station `s` and height `y`, readable on both sides.
- **belly** Bulge where wing and body meet.
- **open** Openings that are cut out; what is seen inside is up to the area.
- **flaps** Trailing-edge flap angle in degrees: 0 parked and cruising, 5 for take-off, 30 for landing. The leading-edge slats go out with them.

## `things/airfield.ts`

- **RUNWAY** Runway, taxiway, lights and signs in metres after FAA AC 150/5340-1M (markings), 150/5340-18 (signs) and the Aeronautical Information Manual 2-1 and 2-3. A runway starts at z = 0 and runs to -z; landing traffic comes from +z.
- **mark** Paint on the ground, `x` and `z` its middle.
- **designator** Runway numbers are 18.3 m tall and read by a pilot on approach, so their top is at -z.
- **runwayMarkings** Everything painted on a 45 m precision runway, numbers at both ends.
- Touchdown zone: three, two, two, one, one bars a side, 152 m apart.
- Chevrons on the blast pads before both ends.
- **random** Rubber laid down by the main wheels where aircraft touch, thinning out along the roll.
- **taxiLine** Yellow centreline through points, with the double edge line of a paved shoulder when `half` is given.
- **holdLine** Hold position marking across a taxiway along z at x = `x`: solid lines on the side aircraft wait, dashed towards the runway (at -x).
- **taxiSign** Lit airfield sign on frangible legs, its front to +z; parts side by side as on the real boards.
- **to** Unit direction the lamp shines; left out it is seen from all round.
- **slope** Approach-slope lamp: white seen from above this angle in degrees, red from below.
- **fieldLights** Lamps of an airfield as points that stay visible for kilometres, the way real ones do, though each is only 20 cm wide. `gain` is their brightness: about 3 by day, 9 at night.
- **runwayLights** Edge, threshold, centreline, touchdown and approach lamps of the runway, with its two approach-slope units.
- The last 600 m show amber to the pilot running towards them.
- Approach lamps: bars of five every 60 m out to 730 m, a wide bar at 300 m.
- **lampFittings** The hardware the lamps sit in: approach bars on frangible masts, slope units, edge lamps near `around`.
- **edgeLamp** Elevated edge lamp: base plate, yellow stem, glass dome.
- **windsock** Orange and white windsock on a mast, streaming to +x.
- **localizer** Landing-system aerials: a row of orange frames across the far end.
- **FIELD_TREES** The open field as a building beside it sees it: apron slabs, one taxiway, grass and a hill, all towards -z from z = 0. Its trees: FIELD_TREES.
- **ridge** Hills along x, `h` metres high: a slope with spurs and a wooded skyline that sinks to the ground at both ends. Its picture is laid at 8 m a tile; at the turf's own 1.4 m it drew stripes over kilometres.
- **FlightPose** Where an aircraft is: main wheels' contact point, compass turn about y (0 flies to -z), nose-up pitch, gear 0 down to 1 up.
- **flyer** The airliner as a thing that flies and rolls: gear that folds, lamps that flash. `pose` is asked at every frame.
- **follow** Follows points on the ground at a steady speed.
- **landing** One landing, `u` seconds after the main wheels touch: a 3 degree path at 70 m/s (136 knots) over the threshold at 15 m, a flare from 8.5 m, 2.2 m/s² of braking, and off to the right at a fast exit after 1040 m.
- **takeOff** One take-off, `u` seconds after the brakes come off at z = -90: 2.3 m/s² to 75 m/s (146 knots), nose up at 3 degrees a second to 15, wheels leave the ground at 8 degrees, gear up once it climbs.
- **departure** The whole run of a departure, `t` seconds into the cycle: waits at the line, lines up behind the landing, goes once the runway is clear; then the next one rolls up.
- **arrival** The landing of the same cycle touches down at t = 22.
- Chevrons before the threshold point at the runway (FAA AC 150/5340-1, figure A-9, note 3). Holding signs read 27-9: the threshold on the left of the reader comes first.

## `things/bag-wrap.ts`

- **bagWrapper** Bag wrapping station after a photo from Boryspil: cabinet with film roll, controls and price sign at -x, table with turntable to +x, 2.8 m high with the sign; its working side faces +z.
- **floorScale** Platform scale 60 x 45 cm with its display on a post at the back left.

## `things/board.ts`

- **photo** Photographs pinned up in the case: faces of the cast, and stills from the security cameras.
- **caseBoard** Cork board 1.8 x 1.2 m centred on the origin, facing +z, with a case pinned to it. Returns the drawing of the red thread between the pins, to go on a loose piece: thread is too thin for a light map.

## `things/border.ts`

- **passportBooth** Passport officer's booth, centred on x, the traveller's counter facing +z. The officer sits on a raised floor so that seated eyes are level with standing ones; travellers pass on the +x side.
- Counter: a low writing shelf outside, the desk behind it, side walls in laminate and a steel plinth.
- Screen above the counter with a gap for the document.
- Lit sign over the booth.
- Officer's side: two screens, keyboard, passport reader, stamp and pad, fingerprint reader and camera for the traveller.
- **eGate** One lane of automatic passport gates, walked through towards -z; its reader stands on the right-hand cabinet. Lane centre at x = 0.
- Two pairs of glass leaves: the first lets a traveller in, the second lets them out once checked.
- Camera column with a mirror screen, past the first doors.
- **customsBench** Customs officer's search bench: steel top with raised edge, drawers, gloves, swab kit and a lamp.
- **customsChannel** Overhead gantry marking a customs channel: green for nothing to declare, red for goods to declare.
- The international signs: a red square and a green octagon.
- **passport** Passport open at the photo page (or shut with `closed`), invented country.
- Lying open flat, the spine along x: photo page nearest the reader.
- **boardingPass** Boarding pass, 203 x 82 mm card with its stub.
- **seed** Square code, drawn as noise so that it reads as nothing.

## `things/building.ts`

- **linearLamp** Linear lamp in an aluminium channel, hung at its underside y, running along x or z.
- **panelLamp** Recessed square panel lamp in a metal-tile ceiling; its face is at y.
- Flush with the ring's lip: any higher and the ceiling panel itself would cover the lamp.
- **serviceDoor** Door leaf set in a steel frame, facing +z, hung on its left.
- **skirting** Skirting along a wall line, on the side the line's left hand points to.
- **glassScreen** Glass partition in slim posts along x, `panes` wide.
- **binStation** Three-stream litter station, front to +z.

## `things/cabin.ts`

- **CABIN** Cabin of a 737-800 in aircraft coordinates with the floor at y = 0: nose towards -z, starboard +x, walls 3.54 apart.
- **WALL** Half width of the lining from floor to ceiling.
- **loft** Pushes a cross-section line [half width, height] along the cabin; going up the wall and over the ceiling faces the room.
- **oval** Window outline as a superellipse of half width a and half height b.
- **onSide** Turns a flat drawing (x right, y up, front +z) to lie on the side wall at height y, facing the room.
- **windowBay** One bay of side wall, 0.508 long, with a window hole and its deep reveal. `shade` is how far the blind is down, 0 to 1.
- **rings** Rings from the pane outwards: [size of the oval, metres behind the wall].
- **rowSheet** All row numbers of one side on one sheet, so that 54 plates share two textures.
- **bins** Closed bin fronts of the curved kind, their latches, the rail with lamps and air outlets below, the ceiling cove above.
- **loft** Dark hollow behind the gaps between bins; the rail from the wall to the bin.
- Light down the side wall from behind the rail, light over the ceiling from behind the bins.
- Latch: an oval cup with a paddle.
- **arch** Ceiling between the coves, with its centre channel.
- **serviceUnit** Reading lamps, air outlets, call buttons and belt sign over one triple, seen from below.
- **READERS** Row and seat of the reading lamps that burn. Each is a live light, so there are few.
- **mainCabin** The long room without its seats: walls, windows, bins, ceiling, floor. It ends where the rear galley begins.
- **shortCabin** The first `rows` of the cabin behind the entry, for places that only look into it: the jet bridge door and the lavatory.
- Shadow gap at every second window.
- **mid** Return-air grille along the floor.
- Carpet in a lighter blue-grey so the aisle reads at night, glow strips along the aisle, covers over the seat tracks.
- **partition** Partition across part of the cabin, cut to the curve of the wall.
- **flightDeckFrame** Frame of the flight-deck door with its keypad, seen from the cabin (+z).
- **flightDeckLeaf** The reinforced leaf, 45 mm thick with bolts on the flight-deck side (-z); its hinge line is x = +w/2.
- Bolts and lock case towards the flight deck.
- **cabinDoor** Passenger or service door in the side wall, closed and armed; `z` is its centre.
- Slide pack at the foot, red girt bar, window, lever, assist handles.
- **vestibule** Vestibule walls, ceiling and hard floor between two stations, with a door each side at every centre in `doors`.
- **loft** The skin outside, which shuts out the sky wherever two panels only touch.
- **curtain** Curtain gathered to one side of an opening.
- **z** Where the backrests of the row are hinged.
- **side** Front and back lie 6 mm apart along the cloth, not along z: a shift along z closes up on the steep sides of the folds and the baked light leaks through there.

## `things/cargo-office.ts`

- **OFFICE** Pick-up office in a corner of the cargo shed, x from 0: customers stand at z > counter, the clerk behind it.
- **cargoOffice** Glazed office up to the shed's landside wall at z = depth.
- **wallTo** Outer walls: solid to 1, glass to 2.2, solid above; a door to the shed in the long one.
- **cw** Counter with a glass screen and a pass-through.
- Public side: sign, notices, bench.
- **clerkSide** Desk, chair, screen, waybill printer and files behind the counter.

## `things/carts.ts`

- **wheel** A road wheel standing on the ground, its axle along x.
- **baggageCart** Baggage cart, 2.9 x 1.45 m deck, towed towards +x; covered carts have a roof and curtains tied up.
- **LD3** LD3 / AKE container, IATA outline: base 1.562 x 1.534, full width 2.007, height 1.626. The slanted wing is on +x.
- Patches riveted over old forklift holes, and the scrapes round them.
- Fabric door rolled up under the top edge, with its straps.
- **uldDolly** Low roller dolly for one container, towed towards +z. The container's underside sits at y = 0.49.

## `things/aerial.ts`

A real coast: St. Petersburg, Florida, from US government data in the public domain (NAIP aerial photographs, 3DEP laser heights, Census roads). In the films it is Kestrel Bay; nothing in the picture names it. Made by `tools/aerial/`, in this order: `fetch.py` for each ring, `grid.py` for the rings with laser points, `build.py`, `mesh.mjs`, `streets.py`.

- **TURN** The photograph was taken with the sun in the south-south-east (azimuth 155, measured from the shadows of tall buildings). The ground is turned until those shadows fall where the area's day sun throws its own. So north on the map is not -z here: map (east x, south z) lands at (x cos + z sin, z cos - x sin) of TURN.
- **RINGS** Three squares round one centre: `inner` 4.8 km with 1 m heights and 0.6 m photograph, `outer` 24 km with 10 m heights, `far` 100 km, flat. Each ring has a hole where the next one lies and hangs a little lower, so the seam never flickers.
- **ground** `<ring>.ground`: JSON header, then tiles packed with meshoptimizer: x and z in cells, height in centimetres, and 1 where the laser saw a building.
- **markFacades** The laser survey marks roofs, not walls, and misses tall towers. Every steep face that drops from a marked roof, or more than 17 m, which no tree here does, counts as a wall.
- **landAndWater** Alpha of the photograph is 255 on land and 128 on water. Steep faces of buildings get plaster or glass with rows of windows, since a photograph from above has no walls. Land bends its normals only a little, because its shading is already in the photograph. Water keeps the photograph's colour (sandbanks, sea grass) under moving waves.
- **glows** Street and car lights: never smaller than a pixel and a half at 1080, dimmer with distance. `aAhead` makes a car's lights show to one side only.
- **traffic** Cars drive on the right of real roads. Position follows from t alone.

## `things/clutter.ts`

- **FLAT** What people leave about where they work. Every thing stands on y = 0 at the origin, its front to +z.
- **NOTICES** A4 notices printed in the office and taped up, a corner lifting.
- **stepStool** Moulded stool people sit on to take their shoes off.
- **standMat** Black ribbed mat for people who stand all day.
- **paperCup** Paper cup with a lid; `spent` lies on its side.
- **radio** Hand-held radio lying on its back.
- **laptop** Closed laptop.
- **shoes** A pair of shoes, toes to +z.
- **rolledBelt** Leather belt rolled up with its buckle outside.
- **liquidsBag** Clear zip bag of small bottles and tubes.
- **heapedCoat** A coat or jacket dropped in a heap.
- **wasteBin** Waste bin with its bag folded over the rim.
- **signPost** Post with a round base holding a small sign, as "Please wait here".
- **gelStand** Hand gel dispenser on its stand.
- **trayLoad** What one passenger puts into one tray; `kind` picks the owner. Origin on the tray's floor, tray along z.
- **wornFloor** Rubber wheel marks, scuffs and tracked-in dirt over an area of hard floor.

## `things/conveyor.ts`

- **along** Turns a drawing made along +x (length, y up) onto the line from a to b.
- **guard** Side guards in metres above the belt, 0 for none.
- **belt** A belt conveyor whose carrying surface runs from a to b.
- **support** A braced pair of legs with foot plates; `y` is where the conveyor frame sits.
- **beltCurve** A powered bend: centre (cx, cz), middle radius r, from angle a0 to a1 (radians, x towards z).
- **Loop** A closed track of two straights along x joined by half circles, measured by distance s from the start of the front straight.
- **at** Position and heading; the front straight (larger z) runs towards +x.
- **shape** Outline at a distance `out` from the track's middle, as a shape in x and -z.
- **loopRing** A ring-shaped slab following a loop, between two offsets, from y0 to y1.
- **copies** Copies of one kit drawing that can be moved every frame at the cost of one draw per material.
- **plates** Overlapping rubber plates running round a loop at `speed` metres per second. `tilt` leans them towards the outside.
- **spread** Wider on the outside so that the plates still cover the bends.
- **ridingBags** Bags riding a path; `where` gives their place for a distance travelled. The same t always gives the same picture.
- **polyline** Distance along straight pieces, for ridingBags.
- **chute** A steel slide from the sorter down to a make-up place, falling along +z. `lip` is the height of its end stop, `open` leaves the end stop out.
- **holdScanner** Hold-baggage scanner: a long ring-shaped machine on the belt line, running along x, belt height y.

## `things/dish.ts`

- **DISH** Ground-station antenna: reflector 9 m across on a pedestal. `mount` is the height of its tilting axis.
- **reflector** Reflector with its back frame and feed, looking along +y from its own vertex; tilt it with a matrix. A lathe profile runs upwards on the outside of a thing: the other way round, its faces look inwards.
- Panel joints: rings and spokes standing a hair proud of the face.
- **steel** Back frame: radial trusses tied by two hoops into a hub drum.
- Feed: horn from the middle, small mirror held by four struts.
- **groundStation** Concrete pad, turning pedestal, yoke, drives, ladder, platform and cabinet. `aim` is [turn, height above the horizon] in radians.
- **lean** Jack screw behind, motor boxes, cable loops.
- Ladder and ring platform.
- **siteTrailer** Site office on two axles: ribbed cream walls, windows with a light on, air conditioner, steps, drawbar. Door side to +z.

## `things/displays.ts`

- **FlightState** What the flight-deck displays show at one moment. Angles in degrees, right wing down and nose up positive.
- **speed** Knots, feet, feet per minute.
- **n1** Engine speed N1 in percent and exhaust temperature in Celsius, left and right.
- **fuel** Fuel in tonnes: left, centre, right.
- **clock** Seconds since midnight.
- **selected** Selected values on the glareshield panel.
- **alerts** Lines of amber and red alerts on the engine display.
- **next** Miles to the next point and its name.
- **cruise** Steady cruise with the small motions an autopilot leaves.
- **primary** Attitude, speed, height and heading. All sizes are for a 512 square.
- **line** Flight director.
- Speed bug and maximum-speed band.
- Vertical speed.
- Mode line.
- **within** Heading arc.
- **map** Moving map: track up, 160 miles ahead.
- Weather well to the left of the track.
- **engines** Engine gauges, fuel and alerts.
- **secondary** Lower centre screen: second engine page.
- **computer** Page of the flight computer beside the throttles.
- **COUNTERS** Glareshield counters: [x, width in digits, value].
- **displays** Every live face of the flight deck. `state` may be swapped by a film for its own flight.

## `things/dog.ts`

- Walk of a 62 cm shepherd: ground covered by one full stride, share of it each paw is down, order of the paws.
- **ring** The harness ring the leash clips to.
- **pose** `walked`: metres covered, so that paws stay planted while the object moves along its +z; null stands still. `sniff` 0 to 1 lowers the nose.
- **BAND** Where the harness goes round the chest, metres ahead of the middle.
- **workingDog** Working dog in a harness, standing on y = 0, nose to +z.
- Harness: a band round the chest behind the elbows, measured on the body, and a small saddle with the leash ring.
- **pitch** Turns a bone about the dog's own left-right axis.

## `things/emergency.ts`

- **flightRecorder** Solid-state flight recorder after the AlliedSignal unit: tray 495 mm long, electronics box, crash-proof drum, underwater beacon at the front (+z).
- **words** Words round the drum, read from either side.
- **label** Built round +x, its lines along the drum: u runs along z, v up the curve.
- **handcuffs** Chain handcuffs lying shut, 23 cm end to end.
- **evidenceBag** Sealed evidence bag lying flat, 23 x 31 cm, something small inside.
- **mask** A mask's cup, bag and tube; y 0 is the panel it hangs from.
- The clear bag hangs beside the cup from the end of the tube.
- **oxygenMasks** Drop-down oxygen masks hanging from their open flap; y 0 is the underside of the panel above the seats.
- **lifeVest** Life vest in its sealed pouch as it lies under a seat, 20 x 28 cm.
- **lifeVestInflated** The same vest out of its pouch and inflated, lying on its back, neck to -z.
- **escapeSlide** Single-lane escape slide down from a door `sill` metres up; the door is at the origin's height line, the slide runs to +z.
- Hand rails along the top third.
- The girt that holds it to the door sill.

## `things/entry.ts`

- **entrySeen** The aircraft's entry with its galley side, seen through the open front door; in aircraft metres. `rows` adds that many rows of the cabin behind it.

## `things/feeds.ts`

- **Feed** Security camera pictures: stills of this world's own areas, kept in cctv/<name>.jpg at 16:9.
- **clock** Clock on every screen at film time t, starting at `start` seconds after midnight.
- **feedPicture** One camera picture with its caption and running time.
- **feedGrid** A grid of camera pictures, for a guard's monitor.
- **airMap** Air picture: coast, ranges, routes and flights that move with t; the first flight is the one under watch.
- **watchList** Watch list with one line picked out.
- **figures** Bar and line figures, seen from behind an operator.
- **document** A written report page on screen.

## `things/flightdeck.ts`

- **DECK** Flight deck in the frame of the cabin: floor at y = 0, nose at z = 0, captain on the port side (-x).
- **panel** Where the glass meets the instrument panel, and the wall with the door.
- **inset** Depth of the lining behind the skin.
- **hip** Middle of a pilot's hips and eyes when the seat is run forward.
- **yoke** Middle of the captain's control wheel, half its width to a horn, and the thrust lever knobs (height, z), measured on the model.
- **fromSkin** Lifts what is drawn in aircraft heights so that the cabin floor is y = 0.
- **deckWidth** Half width of the lining at a height above the floor.
- **shell** Lining, window frames and glass.
- **rim** Deep reveal from the lining out to the glass, then a dark frame standing on the lining.
- **post** Post between the two front panes, thick enough to be structure.
- Lip along the wall at window height.
- **nose** Coaming between the glareshield and the windscreen, and plates from the main panel out to the walls.
- Rudder pedals' foot well and heel rest.
- **consoles** Ledge beside each seat with the pilot's small things on it.
- Mask stowage: twin doors and red grips.
- Cup holder with a paper cup, ash tray turned pen tray, chart clip.
- Hand microphone on its clip with the curly lead, and a map light on a stalk.
- Steering tiller, port side only.
- **pilotSeat** Pilot's seat with its fleece, on rails; x = 0 its middle, z = 0 the hips, facing -z.
- Rails, pedestal, pan.
- Armrest, dropped at the inner side when somebody climbs in.
- Cut-out for the control column.
- Harness: shoulder straps down the fleece to a round buckle.
- **breakers** Rows of push-in circuit breakers with their labels: the walls behind both seats. Facing +z, foot at y = 0.
- **rear** Back wall seen from the seats: door opening, breaker panels, coat hook, extinguisher, folded jump seat.
- Fire extinguisher and smoke hood on the starboard cabinet's side.
- **checklist** Checklist card in the holder of a yoke.
- **clutter** Folded paper, headsets and bags that make it a place of work.
- Flight bag on the floor behind the captain.
- **headset** An aviation headset lying on its side cups.
- **flightDeck** Everything of the flight deck that is not an instrument.
- **instruments** Panels, knobs, yokes, throttles: `lamps` lights the lettering from behind, 0 by day.

## `things/galley.ts`

- **latch** Red quarter-turn latch hanging from (x, y); `turn` in radians.
- **atlasBox** Dented aluminium stowage box front, 0.27 square.
- **trolleyFront** Half-size trolley, 0.30 x 1.02, front facing +z at z.
- **bottle** Plastic drink bottle, part full.
- **brewer** Water boiler with its tap over a coffee brewer with its jug, in the last bay of a wall of three bays or more; on Boeing 737 galleys they stand at the side of the ovens (`cabin/uia-b737-galley-1`).
- **galleyWall** A galley wall facing +z: boxes on top, ovens, worktop, trolleys below. `bays` of 0.32 m, centred on x = 0, front at z = 0; `gap` is a bay whose trolley is out.
- **bottle** What stands on the worktop in service.
- **crewStation** Two folding crew seats with harness on a wall, interphone and panel above, facing +z.

## `things/goods.ts`

- **pallet** EUR pallet, 1.2 along x, 0.8 along z, 0.144 high.
- **SHIPPERS** Shippers' own printing on one long side; all invented.
- **carton** One taped carton standing on y = 0; `label` puts the air-cargo label on the +z face.
- **cartonStack** Cartons stacked on the 1.2 x 0.8 of a pallet up to about `height`, starting at y = 0. Returns the height reached.
- **outer** Labels to the outside on both long faces.
- **filmWrap** Stretch film round a load of the given height standing at y = 0.
- **loadedPallet** A loaded pallet as it comes off a truck.
- **woodCrate** Nailed pine case with corner battens and steel bands.
- **valuablesCrate** Small heavy case for bullion with rope handles, banding, seal and stencil: 0.42 x 0.2 x 0.26.
- **goldBar** Cast kilogram bar, 117 x 51 x 9 mm.
- **racking** Pallet racking along x: `bays` of 2.7 m, load beams at the given heights. Facing both ways, 1.05 deep, foot at y = 0.
- Open back channel with its rows of slots.

## `things/hold.ts`

- **HOLD** Forward hold of a 737: about 7 m long and 1.02 m high, so a handler works on his knees. Aircraft coordinates; section from Boeing D6-58325-7, sheet 2-30.
- **WALL** Half of the lined cross-section, floor to ceiling: [half width, height].
- **onWall** A frame on the lining: x along the hold, y up the wall, z into the room.
- **sheet** Glass-fibre lining between two stations, a little wavy like the real sheets.
- **heights** Rows meet the corners of WALL, so that tape and stencils laid on it are never buried.
- **tape** Tape over a joint, running up the wall at station s.
- **cargoNet** Cargo net from wall to wall: webbing with hooks at ceiling and floor. `lean` pushes it along the hold where bags press on it.
- **forwardHold** The lined hold itself, with its door folded up under the ceiling.
- **width** Floor: worn metal sheets with screw heads and tie-down pans.
- Ceiling panels, taped, with caged lamps and a smoke detector.
- **shape** Bulkheads with decompression panels.
- Stencils and scuffs.
- **dirt** A stain that follows the bend of the lining. A flat patch would lie behind the hollow wall everywhere but at its middle.
- **doorway** Cut edge of the door opening from lining to skin, sill with rollers, and the door swung up inside. The door net hangs folded along the wall beside it, held by a red strap.
- **mid** The leaf, hinged at the top and folded in under the ceiling.
- Door net, unhooked and tied back at the forward jamb.
- **stowedBags** Bags stacked on their backs behind the net, three high.

## `things/house.ts`

- **HOUSE** Two-storey timber house. Its front faces -z at z = 0, the garage wing stands forward on the -x side, the porch on the +x side.
- **lit** Which of the windows have a light on behind them, by index: 0-1 over the garage, 2-3 upstairs, 4-5 downstairs.
- **boards** Overlapping boards on a wall `length` long that stands on z = 0 and faces +z; `gable` is the rise above `h` at its middle.
- **slope** A sloping slab through four corners given anticlockwise seen from above; its underside is `thick` lower.
- **sash** Sash window in its trim on a wall facing +z, foot at the origin's height.
- Drapes either side of a room that is lit or dark.
- **frontDoor** Panelled front door with a lit fanlight, its bell and handle, facing +z.
- Foundation in brick, a step proud of the boards.
- **upper** Walls run with their outside on the left, so each one's own +z looks out.
- Corner boards and a band between the storeys.
- **over** Main roof with its ridge along x, then the wing's with the ridge along z running into it.
- **l** Barge boards along the gable.
- Gutter and its pipes.
- Chimney, vents.
- Porch: deck, steps, posts, rail, its own low roof, a lantern by the door.
- The plinth stops at the garage, whose door meets a concrete threshold.

## `things/luggage.ts`

- **size** Width, height, depth standing up, wheels included.
- **handle** Trolley handle pulled out, in metres.
- **BAGS** A believable mix for belts, carts and queues: mostly dark cases, some colour.
- **shellGeometry** A closed rounded box as a fine grid, so ribs and dents are real relief. `push` moves a surface point outwards in metres.
- **flat** Puts more of the grid on the rounded edge.
- **bagTag** Paper routing tag looped through a handle, hanging down the front.
- **padlock** The red combination padlock of the story, hanging from (0, 0, 0), about 5 cm tall.
- **lyingBag** A bag lying on its back with its wheels towards +x, the way bags ride belts. Its underside is at y = 0.
- **openCase** A hard case lying open on its back, packed, the hinge along its -z side. Its lid is the group "Case lid" inside it: rotation.x 0 is shut, -1.9 leans back open, -Math.PI lies flat beside it.
- **cover** Zipped divider over the lid's own packing, a little slack.
- **pack** What a traveller packs: folded shirts, trousers, shoes, a wash bag, a book, straps over the lot.
- **withoutFace** Drops the flat back (z = 0) of a half shell so the case is hollow.

## `things/mirror.ts`

- **mirror** A real mirror: it draws the room a second time from the other side of the glass, people included. Centred, facing +z. Put a `chrome` box of the same size 2 mm behind it: the light bake sees that one. No `clipBias`: it lets that box into the reflection when the camera is more than about 6 m away, as a black field.

## `things/office.ts`

- **MONITOR** Size of a desk monitor's picture and the place of its centre: height above the desk, distance in front of the stand.
- **monitor** Desk monitor facing +z; `picture` is a lit print key, left out when a live screen goes there.
- **keyboard** Keyboard with real keys, and a mouse to its right, facing a user at +z.
- **papers** Loose sheets of printed paper, a little out of line.
- **deskPhone** Desk phone with its handset and curled cord.
- **workDesk** Straight work desk, `w` wide along x, user at +z: laminate top, steel legs, modesty panel, cable tray.
- **filingCabinet** Steel filing cabinet, front to +z.
- **binders** A row of lever-arch files standing on y = 0, spines to +z, `n` long to the right.
- **tileCeiling** Ceiling of 600 mm mineral tiles in a white grid, seen from below at height y.
- **blind** Venetian blind facing +z, hung from y = 0 down to -h; `open` is the slat angle, 0 shut flat to 1 level.
- **deskLamp** Angle-poise lamp; the shade's mouth is at (0.32, 0.4) from the foot, glowing down.

## `things/overhead.ts`

- **hangingSign** A sign on rods from the ceiling. Each face names its own way: an arrow copied to the back would send people the wrong way.
- **exitSign** The green running-man sign, hung or on a wall.

## `things/passage.ts`

- **passage** What lies behind an opening between two areas: a short corridor that bends away, with a lit wall of matt glass at the bend. The opening is at z = 0 and looks to -z; `wings` is how far the corridor goes left and right. A film that follows one person cuts here.

## `things/landside.ts`

- **landside** The town side of the airport for views from the air and the tower: approach road, car parks, hotel, warehouses, motorway, houses, fields. Meant for 60 m and more; the kerb area is the close view.
- **terminalBuilding** The depth of the terminal behind the two fronts that face the apron.
- **farCar**, **farHouse**, **block**, **shed** Simple shapes, repeated.
- **landsideLamps** Street and car park lamps, lit at sunset and night.
- **PLOTS** Farmland beyond the fence, cut into plots of uneven size; the ground and the trees are both read from this list.
- **step** A hedge along two sides of every plot: broken, with now and then a grown tree.

## `things/props.ts`

- **key** A key lying flat, bow at the origin, blade along +x: the cut edge is made up and opens nothing.
- **keyRing** Ring of keys with a plastic tag, fanned out on a table.
- **tracker** Coin-sized location tracker, 32 mm across.
- **trackerMap** The map a tracker shows on a phone: streets, the airport, and a dot that travels with t.
- **phone** Phone lying on its back (screen up, top edge to -z) or, given `rx`, tilted; its picture runs with t.
- **cashBundle** Bundle of invented banknotes in a paper band; `ink` marks it as traced money with a splash of dye.
- **newspaper** Broadsheet newspaper folded in half, 380 x 285 mm, front page up, its masthead towards -z.
- **Holder** Whose staff pass it is: `face` is a role of the cast.
- **badge** Staff pass in a holder with a clip; print side up, or worn when stood upright.
- **agentBadge** Open leather wallet standing on its lower edge: a gold shield with an invented seal in the upper half, the agent's card below.
- **lanyard** Lanyard ribbon for a badge lying on a desk, in a loose loop.
- **pilotHat** Captain's peaked cap on a table, peak to +z.
- **lift** The front stands up over the badge, the back sags, the cloth pulls between.
- **screwdriver** Screwdriver along +x lying on its side, tip at +x.
- **gyroscope** Desk gyroscope: the wheel is its own piece so it can spin and lean.
- **body** Side view and plan of a small propeller aircraft, drawn as a museum print.
- **blueprint** Drawing sheet, flat with one curling end held by its own roll.
- **sealedCard** Sealed code card in its red-edged plastic sleeve.
- **foilLid** Foil pressed over a dish: ridges that wander, sharper towards the crimped edge. Its rim lies at y = 0.
- **mealTray** Economy tray as it is handed over, 33 x 23 cm: hot dish under foil, ring cake, croissant, sealed water, wrapped cutlery, cup.
- **tub** Hot dish: a pressed foil tub under its crimped lid, with the kitchen's sticker.
- **dish** Square dish for the cake, napkin under the croissant.
- Sealed water with a peel tab.
- Cutlery and napkin rolled in a paper sleeve, butter, creamer.
- **earDefenders** Ear defenders standing on a table on their cups; the band is an arch over a head 0.155 wide. Origin between the cups.
- **printer3d** Desk 3D printer, 0.44 wide, front to +z; it lays down a small toy boat, head and bed moving with t.
- Control knob and screen, spool of filament on the top bar.
- **hull** Outline of the toy boat at height f (0 to 1).
- **headset** The headset of pilots and tower controllers, worn. The one in flightdeck.ts lies on a shelf.

## `things/ramp.ts`

- **axle** Tyre and hub on both sides of an axle at height r.
- **side** Side outline (z forward to the right, y up) given depth across x.
- **driverSeat** Driver's place: seat, wheel and dash; the driver looks to +z.
- **LOADER** Belt loader after the TUG 660 data sheet: 7.6 m long, belt 0.61 wide running 0.23-0.46 m/s, boom rising towards +z. `top` is the belt height at the aircraft end. The cab stands on the left (-x); the driver looks to +z.
- Cab with roof on four posts.
- **rise** Boom.
- Lift rams under the boom.
- **pushbackTug** Heavy pushback tug, 5.2 m, low cab, front towards +z.
- Cab: glazed on all sides.
- **towbar** Tow bar lying from the tug hook at z = 0 to the nose gear at +z.
- **groundPower** Ground power unit on a trailer, with its cable coiled on the side.
- **containerLoader** Container loader for wide-bodies: front lift with cab, main platform on scissors, rollers. Loads towards +z.
- **lightMast** Floodlight mast. Lamps shine down and towards `ry`.
- **tunnel** Fluted steel skin of a jet bridge tunnel along +z from the origin; the floor is at y = 0.
- **HOOD** How far the folding hood reaches past the cab onto the fuselage.
- **jetBridge** `number` is the gate on its sign; `out` is the compass turn of the wall it leaves from. Passenger boarding bridge from the terminal wall through a rotunda to the aircraft door. `wall`, `rotunda` and `door` are floor points; the cab turns to face -x (the port side of a nose-in aircraft).
- Rotunda on its column.
- **t** Drive column: two legs, crossbeam, wheel bogie.
- Cab and its bellows against the fuselage.
- Folded canopy: ribs of black fabric, each a little smaller.
- Service stairs down from the cab.
- **controlTower** Control tower, 38 m: tapering shaft, flared cab with outward leaning glass.
- **barrier** Water-filled red and white barrier, 1.5 m.
- **marshallingWands** Two lit orange wands as the marshaller holds them, side by side, 45 cm long, tips to -z.
- **lift** Bridge scissor: the arms open with the height, always from the chassis top to the bridge's underside.

## `things/seat.ts`

- **SEAT_ROW** Economy triple in metres: 0.43 between arms, 0.79 pitch, facing -z. z = 0 is where cushion and back meet, x = 0 the middle seat.
- **cushion** An upholstered block: rounded box whose points `shape` may push about; UVs in metres.
- **ease** Cells crowd towards the rounded edge.
- Faces of the box share no vertices; weld by position for smooth normals across them.
- **creases** Creases that sitting leaves in leather: a few shallow, wandering folds.
- **weave** Jacquard of the seat inserts: staggered bars in two blues with a thread of gold, drawn on the 0.29 x 0.47 it covers.
- **insert** A cushion block covered with the woven cloth on its front (z < 0) or, with `up`, on its top.
- **SeatState** What sets one seat apart from the next.
- **lean** Extra lean of the back in radians.
- **raise** Headrest pulled up by this much, its side wings folded in, 0 to 1.
- **askew** Turn and slip of the headrest cloth.
- **TIDY** A tidy seat, the state of the one a film works on.
- **triple** Three seats as passengers left them, different for every `seed`; `bare` is the one kept tidy and without its screen.
- Headrest with folding wings, on two bars when pulled up.
- **cloth** The airline's gold cloth over the headrest: it hangs a little crooked and curls at its foot.
- **back** Everything the passenger behind looks at: shell, table, screen, pocket and what is in it.
- Latch of the table in its cup, coat hook.
- **full** Pocket, pulled open by what is in it.
- **belt** Lap belt as passengers leave it: crossed on the cushion, hanging over the edge, or fastened.
- **hinge** Folded up it stands beside the back, turned about its hinge.
- **s** Outer shroud from the arm's root down round the cushion.
- Baggage bar, power box, life vests under the cushions.
- **screenPose** Where the screen of a seat sits, in the triple's frame: position of its face and lean about x.
- **screenBay** What the screen hides: a tray in the shell with its loom, in the frame of `screenPose`.
- **screenBezel** The screen of one seat as its own thing, face to +z, with the four screws of its bezel out when `open`.
- **bench** A row of `n` economy seats joined on one frame; the seat `bare` has no screen of its own, for a loose one.

## `things/security.ts`

- **LANE_TOP** Belt or roller surface height of the whole lane, from the makers' data sheets for cabin-bag lanes.
- **rollerBed** A gravity roller table running along z from z0 to z1 (z0 > z1), centred on x = 0.
- **steelTable** A folded stainless table between two parts of a lane or for searching bags.
- **leadCurtain** Rows of overlapping lead-rubber strips closing a tunnel; `sway` parts them where a bag is passing.
- **xray** The cabin-bag X-ray: bags enter at +z and leave at -z. The operator sits on the +x side.
- **side** Main cabinet: an upright rounded box with the tunnel left open.
- Door seams, recessed handles, hinges and vents on the long sides.
- Stainless hoods at both ends, with louvres and the hanging curtain, as on the Vienna and Düsseldorf photographs.
- Beam lamp on top: amber on a short stalk.
- **operatorDesk** The operator's console: angled steel desk with a keypad and two monitors, facing -x towards the machine.
- **DESK_SCREENS** Where the two monitor pictures of `operatorDesk` go: centre and turn, in the desk's frame.
- **taskChair** Office chair on five castors; the sitter faces +z.
- **metalDetector** Walk-through metal detector. People pass along z; measured passage 0.76 x 2.05 m.
- Column of zone lights on the exit side.
- **bodyScanner** Millimetre-wave body scanner: a round glazed booth, open along z, with two masts that swing round inside the glass.
- Curved glazing on both sides, 100 degrees each, with an aluminium frame.
- The scanning masts, parked.
- Yellow foot marks.
- **bottleBin** The clear bin for bottles, with its lid cut open; bottles inside are added as loose things.
- **stanchion** Belt post: base, post, cassette. Belts are drawn between two of them by `beltBetween`.
- **beltLine** Posts along a path, 2 m apart at most, joined by belts.
- **xrayPicture** What the operator sees: a bag in the usual two-energy colours (organic orange, mixed green, metal blue).
- **box** Shoes, a charger, keys and a laptop.
- **laneScreen** Glass and steel barrier between two points of the checkpoint, so that nobody walks round a lane; `gate` puts a staff gate in it.

## `things/simulator.ts`

- **SIM** Full-flight simulator: the cab's floor when level, and where the six legs meet floor and frame.
- **LEGS** Leg i runs from FEET[i] on the floor to HEADS[i] under the frame: feet stand in three pairs, heads meet in the pairs between them.
- **dome** Rounded visual dome in front of the cab: a squashed ball, open to the cab at the back.
- **seam** Joints between the shell's moulded panels.
- **simulatorCab** The cab: frame and skirt, visual dome, equipment room with door, louvres, rails and ladder. Origin on the cab's floor, nose to -z.
- **outline** Frame under the floor with a faceted skirt.
- Equipment room behind the dome.
- Inside, seen through the open door: dark room, instructor's screens, the backs of the pilots' seats.
- Landing round the back with rails, ladder to the roof, rail on the roof.
- **flexHose** Ribbed flexible hose through points.
- **motionBase** Foot blocks and cabling of one motion base, fixed to the hall's floor.
- **sleeve** One leg along +y from the origin, `length` long when level: sleeve with motor below, rod above.
- **simulator** A simulator at (x, 0, z) whose cab moves on its legs; `pose` gives [roll, pitch, yaw] in radians and [x, y, z] in metres.

## `things/soft.ts`

- **softGoods** Pillows, blankets and hi-vis vests that fell into shape in Blender's cloth simulation. `lay(k, name, cloth)` puts one at the kit's present place in the cloth's colour. Made by `tools/soft-goods.py`.

## `things/terminal.ts`

- **curtainWall** Glass wall along x, from its centre, inside to +z: mullions every `module`, transoms at the given heights.
- **slidingDoors** Glazed sliding doors in a portal, leaves half open by `gap`.
- **DESK** One check-in place, passenger side to +z, 2.4 m wide: counter to the right (+x), scale belt to the left. The counter front is at z = 0, its top at 1 m (`top`), so that seated staff and a standing traveller see each other; the belt hands the bag back to a collector at z = -2.9.
- Counter: steel plinth, laminate front with a steel edge, raised transaction shelf, low worktop for the agent.
- Screen, keyboard, bag-tag and pass printers, passport reader, phone, papers.
- Weight display that both sides can read.
- Scale belt, then a second belt up to the collector.
- **kiosk** Self-service kiosk, 1.55 m, facing +z.
- **trolley** Baggage trolley pushed towards +z, handle at the back.
- **SEAT** A row of joined seats on a beam, sitters facing +z. `ends` puts a table at the right end.
- **cushion** Seat pan and back as one bent, padded shell with seams.
- **line** Side profile (z forward, y up) from the front edge under the knees to the top of the back.
- The front of the seat must face up.
- **lightBox** Back-lit advertising column or wall box, both faces lit; the picture is drawn, no real brand.
- **AGENT_SCREEN** What the desk computers show.
- Seat map of a narrow-body, three either side of the aisle.
- **planter** Low planter with a soil bed; plants are added as models.
- **bagSizer** Steel frame that shows the largest cabin bag, 56 x 45 x 25 cm, open at the top.

## `things/truck.ts`

- **truckBody** Van body for models.ts `truckChassis`, rear doors folded back: 2.42 wide outside, bed 1.16 above the road, rear end at z = -3.88.
- Rear doors laid back along the sides.

## `things/vehicles.ts`

- **build** A model and kit pieces moving as one, front to +z.
- **cateringTruck** High-lift catering truck: 2.42 m wide box raised so that its floor meets a door sill `sill` metres up; the cab end faces the aircraft.
- **rise** Scissor arms between chassis and box.
- Front of the box: roller door half up, trolleys behind it, and the bridge plate over the cab with its rails.
- Stabilisers down.
- **passengerStairs** Passenger stairs on a small truck, top step at `sill`; the aircraft end is +z and the climb starts at the back.
- The side beam stops short of the ground.
- **side** Side panels with a steel handrail; clear sheets at the platform.
- **bow** How far a bowed bus front has curved back at x metres from its middle.
- **bowed** A wall between two heights following that curve, its outer face at z in the middle; without `thick` a slab reaching back 0.6 m.
- **apronBus** Low-floor apron bus after the Cobus 3000: 13.8 x 3 x 2.98 m, three double doors a side, front to +z.
- Mirror pod hanging from its arm, and the wiper lying across the glass.
- Boxes over the wheels, which stand inside the low floor.
- Standing room: posts, straps and a few seats at the back.
- **followMe** Yellow follow-me pickup with its lit board.
- **taxi** Yellow cab with a lit roof sign and a door number.
- **deicer** De-icing truck: tank body, boom raised with a closed operator's cabin and a spray nozzle.
- Two-part boom on a turret.
- **serviceTruck** Lavatory service (`waste`) or drinking-water truck on a pickup: tank, hose reel and a railed step at the back.
- **onBody** A print laid onto the bodywork of a car as made by `car`, wherever its panels bend; `size` is width, height and how deep it reaches in.
- **policeCar** Black and white patrol car with a blue and red light bar and an invented force's star.
- Light bar on its feet.
- **crashTender** Airport fire engine, 6x6, after the Rosenbauer Panther's size: 11.7 x 3 x 3.6 m, front to +z. Body lines are plain panels over the wheels, a one-piece windscreen, roof and bumper water cannons.
- **PANE** The cab is solid, so its windows are dark mirrors, not glass.
- **cab** Cab: raked screen, doors with big windows.
- Lockers with roller shutters between lime panels.
- Water cannons on the roof and the bumper.
- **cityBus** City bus stop pole and shelter glass are in the kerb area; this is the coach that waits there.
- **fuelTruck** Tank truck: the model with JET A-1, NO SMOKING and UN 1863 plates, checkers, beacon, hose reel and a rear platform (`apron/aircraft-refueling-truck-01`).
- **hazard** Diamond for a flammable liquid, class 3.

## `things/woods.ts`

- **Spot** Where one tree stands and how tall it is, in metres.
- **treeLine** Trees along x in groves of about 14, each with its own height and depth, with gaps between, some trees alone and one in five a shrub; up to `deep` metres behind z.
- **kinds** Oak, ash and aspen from ez-tree, grown once a page.
- **lawn** Blades of grass that move. Kept out of the light bake: the shader puts the blades in place, the bake would see them all at the origin. `blend` thins it out towards its edge and shades each blade almost like the ground under it, so that a patch of real blades does not stand out from the painted field.
- **plant** Trees as cards that always show the right side of a real one: for woods 40 m away and farther. Spots are in the area's own metres.
- **treeLine** Groves overlap into a belt, nearly half of it shrubs, every foot a little below the ground: from far off a real wood shows no trunks.
- **plant** Trees turn paler and bluer with distance. `y` of a spot is the foot of the trunk.

## `things/workshop.ts`

- **platform** Rolling work platform along x, deck `w` x `d` at height `y`, a ladder at its left end; the long side at `gap` (+1 is +z) has no rail.
- **toolChest** Tool chest on wheels, front to +z; drawer number `open` (0 the lowest) is pulled out, -1 for none.
- Spanners laid out by size in foam.

## `world.ts`

- **ON_GPU** How many areas stay on the graphics card: cutting between them is instant, going back to an older one takes a moment.
- **areas** The areas this film uses. Each takes loading time and memory of its own, so name only those a shot shows.
- **daylight** Time of day for all of them, or area by area.
- **people** The staff and passengers who belong in each area; true for all, or the areas that get them.
- **words** Other words on signs, screens and labels, by the exact line drawn now: `{ "Coral Heath": "Boston" }`.
- **place** Puts a person or prop into an area. Do this before `ready`, which gives it the area's light.
- **ready** Lights every area. `hide` stays out of reflections and probes: people, and anything that moves.
- **show** The one area on screen from now on.
- **light** Exposure and sky of the area on screen, on top of the film's light timeline.
- **buildAirport** The airport as a set of rooms standing at the same origin, one visible at a time.
- One after another: loading them together would hold every unpacked picture in memory at once.
- **weather** What falls outside; without an hour of its own the area is then under an overcast sky.

## `starters/airport/src/world.ts`

- **SHOTS** Each shot in src/timeline/shots.json names the area it plays in; only the areas named there are loaded.

## `tools/bake-airport.mjs`

- Bakes the light of airport areas (Blender Cycles on the GPU). Run inside a film that has the airport pack installed: bun ../../packages/film-worlds/tools/bake-airport.mjs security baggage [--size 4096] [--samples 256] [--times day,sunset,night]
- **times** One run can bake one time of day, so that long work can be cut into short pieces. When a fixed thing has changed, all older maps of the area go and daylight has to come first: it holds the layout the others share.
- Blender gets half the processor threads, to leave the machine usable.
- An area is packed again only when a source or asset is newer than its pack in renders/. The Blender part keeps its samples in renders/bake/ after every piece of 256, so an interrupted bake goes on from there.
- **run** Limits are generous: on a shared machine a job may be paused for a while.
- The page only measures geometry, so it runs without the graphics card and its queue.

## `tools/bake-airport.py`

- **turn** three.js is y up, Blender z up: (x, y, z) -> (x, -z, y)
- Sun and spots are drawn live by three.js: the map takes everything else ("still"), plus what they bounce ("bounce").
- **charts** Guides for the denoiser: without them it smears light from one chart into its neighbours in the map.
- **SMALL** The denoiser still fades charts a few texels across (labels, tapes) into what surrounds them. Those take the raw bake, averaged within the chart.
- **seams** Edges where a smooth surface goes from one chart to the next (both ends share place and normal). The light on both sides is brought to its mean, otherwise a curved window frame shows a step at every chart.

## `tools/cruise-sky.py`

- zenith, horizon, sunward glow, cloud lit, cloud shade, ground through gaps
- **u** Same picture layout as three.js: u = atan2(z, x) / 2pi + 0.5, top row looks up.
- Soften the last degree where the deck meets the sky.

## `tools/prepare-airport-models.mjs`

- Turns the downloaded sets into the single models the airport loads: one file per bag and per car, standing on y = 0 at their middle along z (cars that then face -z are turned in models.ts), brand marks painted out and car paint made white so a colour can be multiplied on. bun prepare-airport-models.mjs <shelf folder with <sketchfab id>.glb> <models folder>
- **write** A copy of `source` holding only the mesh nodes `keep` accepts, turned by `yaw` and stood at the origin.
- **EMBLEMS** Makers' emblems in the set: rectangles of the 1024 pixel picture and the colour that covers them.
- Along the car: from a wheel to the second farthest of the other three (the farthest is the diagonal).
- **whitePaint** Pixels of the car's one strong hue become white times their brightness; trim, grilles and lamps stay.
- Vehicles used whole: painted shadows and brand badges go, fronts turn to +z.
- The set also holds a covered cart, a cone and a chock; the airport draws its own.

## `tools/soft-goods.py`

- Lets the soft things of the world fall into shape and writes them into one GLB, with pictures to judge them by: `blender -b --python-exit-code 1 --python packages/film-worlds/tools/soft-goods.py -- <world>/models/soft-goods.glb <picture folder>`. It uses the cloth tools of `scripts/real-cast/tailor.py`.

## `tools/trim-flightdeck.mjs`

- Cuts the instruments out of the downloaded flight deck and writes them as three merged meshes in aircraft metres. bun trim-flightdeck.mjs <cockpit.glb> <flightdeck.glb> The shell, seats, door and closets of the download are dropped: airport/things/flightdeck.ts builds those.
- **SCALE** the six display glasses come out 0.17 m square, as the real ones
- **DOOR_Z** the download's door wall, z = 0.3; leaves the main panel at z = 1.95, inside the nose
- **checklist** Closets behind the seats and the side consoles are ours; the pedestal and the overhead panel stay. The checklists on the yokes are misspelt; the area prints its own.
- Lettering is extruded; only its front can be seen.

## `tools/unwrap-airport.mjs`

- **PAD** Gives every triangle of a packed area its own place in one light map. Charts grow from the largest faces and are packed on shelves.
- **PAD** Texels kept free round a chart, for bilinear reading over its edge.
- **THIN** A chart thinner than one texel gets this many: it is stretched over them for the bake and read back along their middle.
- **lay** Projects a chart along its seed's normal and turns it to its smallest upright box.
- **shareOf** Places outside the room are seen from afar: their share of the map falls with distance. Bent charts (window reveals, columns) get up to twice the texels per metre, because light changes fast across them.
- **pack** Shelves of falling height; short charts are stacked in columns within a shelf.
- **place** Where a point of a chart lies along one side of its cells, in texels: [for the bake, for reading]. Chart edges fall between texels, so that no sample is taken in the very corner where two surfaces touch.
- **strip** A pleat of cloth is a long strip a few texels wide: at the common density its light comes out as specks.

## `areas/concourse.ts` and `things/walkways.ts`

- **PIER** The pier runs along z, walkers go to the gates at -z; its glass faces -x and the stands. The lower floor under the escalators is apron level, y 0 in site metres, -5.4 for cameras and people.
- **track** Path of the steps by distance travelled: level landing, 1.5 m bend, 30 degrees, bend, landing. People standing on an escalator follow the same path in `extras.ts` (`carried`), started so that they stand on the middle of a step.
- **movingSteps** The steps pass under the comb plates at both ends, so the loop is never seen to jump.
- The glass round the escalator well carries a steel handrail; without it the well read as an open drop.

## `film-stage/src/shadows.ts`

- **searchScale** Radius of the blocker search as a share of the light's size: small for a sun, whose shadows never need a wide search.

## `aboard.ts`

- **Backrest** The backrest somebody leans on: its hinge on the floor plan, how far it is tilted, and how far its front stands out.
- **window** Which way the nearest window is, in the sitter's own left (1) or right (-1).
- **feet** Feet on a raised leg rest instead of the floor: ankles this far ahead of the hinge and this high.
- **blanket** Covered with the airline's blanket from the lap down.
- **sleeps** Asleep on their back in a bed under a quilt. `at` is the hinge the bed was unfolded from, `yaw` the way the seat faces.
- **seat** Seat height of the sitter.

## `areas/briefing.ts`

- **BRIEFING** Crew briefing room, first floor: one long table, the route screen on the −x wall, windows over the apron at −z, a glass front to the corridor at +z.
- **BRIEFING_SEATS** Chairs round the table: [x, z, yaw of the sitter]. The captain has the first one, nearest the screen.
- **route** The flight on the wall: route, weather and the numbers the captain reads out.

## `areas/business.ts`

- **wideLight** Lamps by the hour in a wide cabin: `mood` over the windows, `wash` along the ceiling.

## `areas/domestic.ts`

- **domestic** The front of a 737 as flown at home: four rows of first class two and two, a divider with a curtain, then economy.

## `areas/firestation.ts`

- **FIRE** Airport fire station: three open bays facing −z onto the airfield, kit wall at the back, watch room at +x.
- **pegX** Pegs of the kit wall; the firefighter who fits coat n stands at [pegX(n), 0, D − 0.9].
- **grounds** Verges, kerbs and the crews' own cars round the building; the forecourt itself carries the marks of the engines.
- **x** Exhaust pipe on a rail over each bay, with its yellow hose down to the tail pipe.
- **gridMap** Crash map of the airfield: the grid the crews are sent by.
- A branch line left out to dry after the morning drill.

## `areas/radar.ts`

- **RADAR** Approach radar room: five consoles along the back wall, the supervisor on a step behind them, lamps kept low.
- **z** Lamps throw their light up on the baffles and down on the step only.

## `areas/vip.ts`

- **VIP** Business and first lounge, on the same upper floor and behind the same glass as the gate lounge; z 0 of the apron is the terminal's back, the aircraft stands at -z.
- **LOOP_CHAIRS** Armchairs in facing pairs along the glass.
- **for** Oak rafts hang under the bar, the buffet and the first class corner, lit along their edges.

## `casting.ts`

- **onLevel** The same person on a floor `y` above (or below) the area's own.
- **texts** Standing, reading a phone held in front of the chest.
- **beside** A bag set down at somebody's side; `side` -1 is their right hand.
- **gathers** People who know each other, in a loose ring facing its middle: one talks, the others listen, wait or read their phones.

## `shine.ts`

- **SHINE** Off while light probes are taken: a reflection is right for one camera only.
- **polish** Floors that lie at height `y` mirror what stands on them, blurred by their own roughness.

## `things/bedding.ts`

- **underneath** Height of somebody lying on their back under the quilt, `z` metres below the top of the head.
- **from** From and to, metres below the top of the sleeper's head.
- **sheet** Folds of the turned-down top edge, in this cloth.
- **quilt** A quilt on a bed whose top is y 0; the sleeper's head is at z 0 and the feet towards -z.

## `things/breakroom.ts`

- **sofa** A sofa (or, with one seat, an armchair) facing +z. `worn` 0..1 sinks the seats.
- **vendingMachine** A lit snack or drinks machine, 0.92 m wide, front at +z, back at z 0.
- **pinBoard** Cork board thick with paper, centre at the origin of the wall plane.
- **waterCooler** Bottled water cooler, back at z 0.

## `things/buffet.ts`

- **chafingDish** Steel chafing dish with its lid rolled back or shut.
- **juiceJar** Glass drinks dispenser with a tap.
- **coffeeMachine** Bean-to-cup coffee machine, back at z 0.
- **spirits** A row of spirits, `n` bottles about 85 mm apart.

## `things/firegear.ts`

- **turnoutCoat** Fire coat on a peg: origin at the peg, on a wall facing +z.
- **readyBoots** Boots standing ready with the trousers rolled down over them, toes to +z.
- **breathingSet** Breathing set hung on its bracket, wall facing +z, origin at the bracket.

## `things/guests.ts`

- **Guest** What somebody in a front cabin is doing; the seat, its table and its bedding follow from it.
- **name** Seat number as printed on it.
- **hinge** Hinge of the backrest and the way the seat faces.
- **readingSpots** Reading lamps over whoever eats or reads in a dimmed cabin.

## `things/lounge-seats.ts`

- **diamonds** Quilts the faces of a cushion in diamonds of about `size` metres.
- **loopChair** Lounge armchair with a quilted seat between two oak loops, facing +z, seat at 0.43 m.
- **tubChair** Tub chair on a swivel plate, facing +z, seat at 0.43 m.
- **barStool** Counter stool, seat at `h`, facing +z.
- **diningChair** Upholstered dining chair, facing +z, seat at 0.46 m.
- **shadeLamp** Lamp with a cloth shade; `h` 0.42 stands on a table, 1.5 on the floor.
- **drapes** Full-height curtain hanging in folds between two x, facing z.

## `things/oversize.ts`

- **stroller** Folding pushchair facing +z, origin on the floor under its seat; with `baby` one sleeps in it under a blanket.
- **hood** Canopy: three folds pulled over the head end.
- **infant** A baby asleep on its back, wrapped to the chin; `at` puts its shoulders at the origin, feet along +z, face to +y.
- **bassinet** The cot airlines hook on the wall ahead of a front row; the wall is at z 0, the cot hangs towards +z.
- **oversizeCounter** Counter for skis, prams and bicycles: a wide roller table through a shutter in the wall behind, front to +z, 4 m wide.

## `things/radar.ts`

- **at** Centre of the picture and miles across, in nautical miles from the airport.
- **radarPicture** An approach controller's radar picture, renewed every four seconds as the antenna turns.
- **stripBay** Flight strips in their plastic holders, drawn as one bay.
- **voicePanel** Touch panel of the radio and telephone system.

## `things/recliner.ts`

- **seat** Seat width between the consoles, and width of a console.
- **channel** Thread that quilts the cushions into channels this far apart.
- **back** Leg rest and foot bar up, back further down.
- **ready** Pillow and folded blanket on the seat.
- **armTable** The table out of the armrest, in front of a sitter whose backrest is hinged at z 0.
- **trayMeal** Tray meal of the back cabins: hot dish in foil, salad, roll, cake, water, cutlery roll. 0.34 x 0.23 m.
- **trayTable** The folding table of an economy seat let down in front of the sitter behind it; the seat ahead is hinged at z 0.

## `things/screens.ts`

- **FILMS** Stills on the seat screens: scenes of this world, so nobody else's film is shown.
- **map** Moving map: relief of two coasts with an ocean between them, the route and the aircraft on it.
- **screenKey** Picture of a seat screen, 16 to 9.

## `things/suites.ts`

- **fence** A wall standing on its plan line; `bend` points are smoothed into a curve.
- **printed** Prints stay readable inside a mirrored seat.
- **bed** Metres from the top of the sleeper's head to the end of the bed.
- **chair** The seat itself, facing -z, its hinge line at z 0 and the cushion top at 0.46.
- **gifts** What the airline leaves on a turned-down seat before departure.
- **laidTable** Table laid for the main course as served in the front cabins; y 0 is the table top, 0.5 x 0.36 m.
- **mirrored** Drawn as a mirror image, so that prints must be turned back.
- **gifts** Bedding and wash bag waiting on the seat.
- **podSeat** Where the seat's hinge line stands and how it is turned in a pod `w` wide.
- **pod** Business suite, reverse herringbone: the aisle is along x 0, the seat looks away from it, x runs to the cabin wall or the middle line. The feet go under the console of the suite ahead, so rows stand `POD.pitch` apart.
- **podFront** Closes the footwells of the first row: what the suite ahead does for every other row, with a ledge on top.
- **suite** First-class suite with a sliding door, the aisle along x 0 and its front wall at z 0; the seat looks along -z at a 32-inch screen.

## `things/widebody.ts`

- **WIDE** The cabin of a Boeing 777-300ER: 5.84 m wide inside, floor at y 0, nose to -z.
- **middle** Closed bins over the middle seats, as in economy; without them the ceiling runs up to a high vault.
- **shut** Share of window blinds pulled down.
- **binRun** `line` runs with the closed face on its left: up for the wall bins, down for the middle ones.
- **serviceStrip** Reading lamps, air, call button and belt sign over `seats` seats, looking down from y; x is their middle.
- **crossWall** A cross wall over the full cabin with an opening for each aisle at ±aisle, `gap` wide, curtains tied back or drawn in it.
- **cabinEnd** The end of a cabin whose neighbour is not built: curtains drawn over both aisles, dark behind them.
- **wideRowPlates** Row number and letters on the lower edge of the bins, readable from the aisle.
- **SERVICE** The service zone at a pair of doors: hard floor, both doors, a galley or bar in the middle, lavatories, crew seats. Its length is 2.9 m.

## `weather.ts`

- **roofMap** Heights of whatever is highest at every point round the area, seen from above: below it no rain falls.
- Indoors the haze outside must not hang between the camera and the far wall.
- **groundOf** Height at which most of the paving lies.
- **letItWeather** Lets it rain, snow or be foggy outside an area. Call it right after the area is built, before its sky is loaded and its light set up.
