import { writeTrack } from "film-physics/bake";
import { bakeDoorKick } from "film-physics/recipes";

const track = await bakeDoorKick({
  mode: "hinged",
  duration: 2.8,
  hz: 60,
  seed: 42,
  size: [0.9, 2.05, 0.05],
  mass: 22,
  hingeSide: "left",
  openDir: 1,
  kickAt: 0.25,
  kickImpulse: [0, 0, 92],
  wallStopAngle: Math.PI * 0.56,
  wallRestitution: 0.35,
  hingeDamping: 1.1,
  splinters: {
    count: 18,
    spread: 0.72,
    speed: 2.3,
    sizeRange: [0.035, 0.11],
  },
  clutter: [
    {
      name: "crate_box",
      size: [0.34, 0.34, 0.28],
      pos: [0.22, 0.17, 0.42],
      material: "hardwood",
      mass: 8.5,
    },
    {
      name: "parcel_box",
      size: [0.26, 0.24, 0.22],
      pos: [0.04, 0.12, 0.72],
      material: "wood",
      mass: 5.5,
    },
  ],
});

const outFile = new URL("./physics-track.json", import.meta.url);
await writeTrack(outFile, track);

console.log(
  `Baked ${Object.keys(track.bodies).length} bodies, ${track.frames} frames @ ${track.hz} Hz, ${track.events.length} events`,
);
console.log("Sounds: bun run physics:cues lab/physics-track.json --rules lab/physics-cues.json");
