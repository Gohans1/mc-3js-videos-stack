import { extractAudioCues, formatCueSummary, toAudioJsonSfx } from "film-physics/audio";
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

const cues = extractAudioCues(track, [
  {
    name: "latch-snap",
    kind: "break",
    tag: "latch",
    minGap: 0.05,
    minGain: -4,
    maxGain: 0,
  },
  {
    name: "door-wall-slam",
    kind: "stop",
    tag: "wall_stop",
    minGap: 0.05,
    minSpeed: 1,
    maxSpeed: 12,
    minGain: -10,
    maxGain: -1,
  },
  {
    name: "wood-splinters",
    kind: "contact",
    group: "splinters",
    minSpeed: 0.6,
    maxSpeed: 8,
    minGap: 0.06,
    maxCount: 4,
    minGain: -22,
    maxGain: -8,
    rateJitter: 0.12,
  },
  {
    name: "box-impact",
    kind: "contact",
    group: "clutter",
    minSpeed: 0.4,
    maxSpeed: 6,
    minGap: 0.08,
    maxCount: 4,
    minGain: -18,
    maxGain: -4,
    rateJitter: 0.08,
  },
]);

const sfxRows = toAudioJsonSfx(cues);
track.meta = {
  ...track.meta,
  sfxRows,
};

const outFile = new URL("./physics-track.json", import.meta.url);
await writeTrack(outFile, track);

console.log(
  `Baked ${Object.keys(track.bodies).length} bodies, ${track.frames} frames @ ${track.hz} Hz, ${track.events.length} events`,
);
console.log(formatCueSummary(cues));
console.log("audio.json sfx rows:", JSON.stringify(sfxRows));
