import * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { plateKey } from "../prints";
import { type Draw, screen, text } from "../signs";
import { CABIN, curtain, DECK_DOOR, flightDeckFrame, flightDeckLeaf, mainCabin, partition, vestibule } from "../things/cabin";
import { crewStation, galleyWall } from "../things/galley";
import { SCREEN, screenBay, screenBezel, screenPose, SEAT_ROW, triple } from "../things/seat";

/** Sky at cruise height, drawn by tools/cruise-sky.py; the sun directions are the ones used there. */
export const CRUISE: Record<Daylight, SkyLight> = {
  day: { sky: { file: "sky/cruise-day.hdr", strength: 1 }, sun: { irradiance: 5, colour: [1, 0.97, 0.93], to: [-0.62, 0.56, 0.55] } },
  sunset: { sky: { file: "sky/cruise-sunset.hdr", strength: 1 }, sun: { irradiance: 3.4, colour: [1, 0.52, 0.22], to: [-0.93, 0.07, -0.36] }, mood: [0.32, 0.25, 0.2] },
  night: { sky: { file: "sky/cruise-night.hdr", strength: 1 }, mood: [0.022, 0.031, 0.062] },
};

export const CABIN_SPEC: AreaSpec = {
  name: "cabin",
  room: { min: [-1.8, 0, CABIN.front], max: [1.8, 2.24, CABIN.back] },
  eye: [0, 1.6, 12],
  spacing: 0.9,
  exposure: { day: 1.9, sunset: 2, night: 7 },
  outside: CRUISE,
};

/** The seat whose screen can be taken off: row 10, aisle seat on the port side, seen from row 11. */
export const HERO_SEAT = { row: 10, seat: 2 as 0 | 1 | 2, x: -1.015 } as const;
export const rowZ = (row: number) => CABIN.row1 + (row - 1) * CABIN.pitch;

export async function cabin(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  mainCabin(k);
  front(k);
  back(k);
  seats(stage);
  heroScreen(stage);
  stage.piece("Flight deck door", (p) => p.at(-DECK_DOOR.w / 2, 0, 0, 0, () => flightDeckLeaf(p)), [DECK_DOOR.w / 2, 0, CABIN.front - 0.02]);
  return stage.finish(renderer, CABIN_SPEC, opts);
}

/** Rows left in this many different states; neighbours never share one. */
const STATES = 7;

function seats(stage: Stage) {
  const places = Array.from({ length: STATES }, (): [number, number, number, number][] => []);
  for (let r = 1; r <= CABIN.rows; r++)
    for (const s of [-1, 1]) if (r !== HERO_SEAT.row || s > 0) places[(r * 3 + (s > 0 ? 2 : 0)) % STATES]!.push([s * 1.015, 0, rowZ(r), 0]);
  for (const [i, at] of places.entries()) stage.repeat("Seats", (k) => triple(k, i + 3), at);
  stage.repeat("Seats of row 10", (k) => triple(k, 20, HERO_SEAT.seat), [[-1.015, 0, rowZ(HERO_SEAT.row), 0]]);
}

/** The one live screen: a flight map whose aircraft creeps along its track. */
function heroScreen(stage: Stage) {
  const pose = screenPose(HERO_SEAT.seat);
  const at: [number, number, number] = [HERO_SEAT.x + pose.x, pose.y, rowZ(HERO_SEAT.row) + pose.z];
  const inPlace = new THREE.Matrix4().makeRotationX(pose.rx).setPosition(...at);
  stage.kit.with(inPlace, () => screenBay(stage.kit));
  const unit = stage.piece("Seatback screen 10C", (p) => screenBezel(p), at);
  unit.rotation.x = pose.rx;
  const picture = screen(SCREEN.w - 0.004, SCREEN.h - 0.004, (c, w, h, t) => flightMap(t)(c, w, h), { x: 0, y: 0, z: 0.003 }, { lit: 0.75, pxPerM: 3600, key: (t) => Math.floor(t * 4) });
  unit.add(picture.mesh);
  stage.tick(picture.update);
}

const flightMap = (t: number): Draw => (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#123a5c");
  g.addColorStop(1, "#1c5a80");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  for (const [seed, x0, y0, r] of [[1, 0.1, 0.62, 0.34], [2, 0.86, 0.36, 0.32], [3, 0.5, 1.02, 0.22]] as const) {
    c.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const l = r * (1 + 0.22 * Math.sin(a * 3 + seed) + 0.1 * Math.sin(a * 7 + seed * 2) + 0.05 * Math.sin(a * 17 + seed));
      c.lineTo(w * (x0 + Math.cos(a) * l * 0.75), h * (y0 + Math.sin(a) * l));
    }
    c.fillStyle = "#6f8a55";
    c.fill();
    c.strokeStyle = "#d9d3a8";
    c.lineWidth = h * 0.004;
    c.stroke();
  }
  const point = (u: number) => [w * (0.16 + 0.68 * u), h * (0.6 - 0.24 * u - 0.24 * Math.sin(u * Math.PI))] as const;
  c.setLineDash([h * 0.02, h * 0.015]);
  c.strokeStyle = "#f4f1e4";
  c.lineWidth = h * 0.008;
  c.beginPath();
  for (let i = 0; i <= 40; i++) c.lineTo(...point(i / 40));
  c.stroke();
  c.setLineDash([]);
  const u = 0.42 + t * 0.0004;
  const [x, y] = point(u);
  const [nx, ny] = point(u + 0.02);
  c.save();
  c.translate(x, y);
  c.rotate(Math.atan2(ny - y, nx - x));
  c.fillStyle = "#ffffff";
  c.beginPath();
  for (const [px, py] of [[0.07, 0], [0.02, 0.011], [-0.01, 0.06], [-0.024, 0.06], [-0.012, 0.011], [-0.045, 0.009], [-0.06, 0.026], [-0.068, 0.026], [-0.06, 0]] as const) c.lineTo(px * h, py * h);
  for (const [px, py] of [[-0.068, -0.026], [-0.06, -0.026], [-0.045, -0.009], [-0.012, -0.011], [-0.024, -0.06], [-0.01, -0.06], [0.02, -0.011]] as const) c.lineTo(px * h, py * h);
  c.fill();
  c.restore();
  for (const [name, at] of [["Halven", 0], ["Kestrel Bay", 1]] as const) {
    const [px, py] = point(at);
    c.fillStyle = "#e8a81c";
    c.beginPath();
    c.arc(px, py, h * 0.014, 0, 7);
    c.fill();
    text(c, name, px, py + h * 0.05, h * 0.05, { align: "center" });
  }
  c.fillStyle = "rgba(9,20,32,0.86)";
  c.fillRect(0, h * 0.82, w, h * 0.18);
  for (const [i, [label, value]] of ([["Altitude", "11 280 m"], ["Speed", `${842 + (Math.floor(t / 2) % 3)} km/h`], ["Outside", "-54 C"], ["Arrives", "18:17"]] as const).entries()) {
    text(c, label, w * (0.03 + i * 0.25), h * 0.872, h * 0.042, { weight: 400, colour: "#b7c4cf" });
    text(c, value, w * (0.03 + i * 0.25), h * 0.945, h * 0.062);
  }
};

/** Entry with the flight-deck door, crew seats, wardrobe and the forward galley. */
function front(k: Kit) {
  const { front: z0, entry } = CABIN;
  vestibule(k, z0, entry, [4.72]);
  k.box("rubber#191a1c", 3.7, 2.4, 0.02, 0, -0.1, z0 - 0.4, { bevel: 0 });
  k.box("rubber#191a1c", 3.7, 0.02, 0.5, 0, 2.2, z0 - 0.2, { bevel: 0 });
  k.box("rubber#191a1c", 3.7, 0.02, 0.5, 0, -0.03, z0 - 0.2, { bevel: 0 });
  const gap = DECK_DOOR.w / 2 + 0.04;
  partition(k, -1.76, -gap, z0 - 0.02);
  partition(k, gap, 1.76, z0 - 0.02);
  k.box("laminate#cfcdc6", gap * 2, 0.2, 0.035, 0, 1.9, z0 - 0.02, { bevel: 0.003 });
  k.at(0, 0, z0 - 0.02, 0, () => flightDeckFrame(k));
  // Lavatory to port, wardrobe to starboard, both only as deep as the door allows.
  for (const s of [-1, 1]) {
    partition(k, s * 0.52, s * 1.76, z0 + 0.58);
    k.box("laminate#cfcdc6", 0.035, 2.1, 0.6, s * 0.52, 0, z0 + 0.29, { bevel: 0.003 });
    k.at(s * 0.5, 0, z0 + 0.3, (-s * Math.PI) / 2, () => {
      k.box("laminate#bfc1bf", 0.5, 1.86, 0.014, 0, 0.03, 0, { bevel: 0.004 });
      k.box("steel#9da1a3", 0.05, 0.12, 0.008, 0.18, 0.95, 0.009, { bevel: 0.003 });
      if (s < 0) {
        k.box("rubber#3a3d40", 0.004, 1.84, 0.004, 0, 0.04, 0.006, { bevel: 0 });
        k.print(plateKey("LAVATORY", 0.2, 0.035, "#bfc1bf", "#1c2226"), 0.2, 0.035, 0, 1.62, 0.0085);
        k.print(plateKey("VACANT", 0.045, 0.014, "#2f7a4f", "#ffffff"), 0.045, 0.014, 0.18, 1.1, 0.0085);
      } else k.print(plateKey("NO STOWAGE FOR TAKE-OFF OR LANDING", 0.24, 0.024, "#bfc1bf", "#8e1a1c"), 0.24, 0.024, 0, 1.62, 0.0085);
    });
  }
  k.at(-1.02, 0, z0 + 0.6, 0, () => crewStation(k));
  k.at(0.94, 0, 5.27, Math.PI, () => galleyWall(k, 3));
  partition(k, 0.44, 0.465, 5.6, { thick: 0.66 });
  partition(k, 0.42, 1.76, entry - 0.02);
  partition(k, -1.76, -0.46, entry - 0.02);
  k.box("alu#aeb2b4", 0.9, 0.03, 0.03, 0, 2.05, entry - 0.02, { bevel: 0.006 });
  curtain(k, -0.36, entry - 0.02, 0.26);
}

/** Lavatories, service doors and the rear galley. */
function back(k: Kit) {
  const { aft, back: z1 } = CABIN;
  vestibule(k, aft, z1, [30.3]);
  for (const s of [-1, 1]) {
    partition(k, s * 0.42, s * 1.76, aft + 0.02);
    partition(k, s * 0.42, s * 1.76, aft + 1.12);
    k.box("laminate#cfcdc6", 0.035, 2.1, 1.12, s * 0.43, 0, aft + 0.57, { bevel: 0.003 });
    k.at(s * 0.41, 0, aft + 0.6, (-s * Math.PI) / 2, () => {
      k.box("laminate#bfc1bf", 0.6, 1.86, 0.014, 0, 0.03, 0, { bevel: 0.004 });
      k.box("rubber#3a3d40", 0.004, 1.84, 0.004, 0, 0.04, 0.006, { bevel: 0 });
      k.box("steel#9da1a3", 0.05, 0.12, 0.008, 0.23, 0.95, 0.009, { bevel: 0.003 });
      k.print(plateKey("LAVATORY", 0.2, 0.035, "#bfc1bf", "#1c2226"), 0.2, 0.035, 0, 1.62, 0.0085);
      k.print(plateKey(s < 0 ? "VACANT" : "OCCUPIED", 0.05, 0.014, s < 0 ? "#2f7a4f" : "#b3221c", "#ffffff"), 0.05, 0.014, 0.23, 1.1, 0.0085);
    });
    k.at(s * 1.05, 0, aft + 1.14, 0, () => crewStation(k));
  }
  k.at(0, 0, z1 - 0.62, Math.PI, () => galleyWall(k, 9, 4));
}

/** A gauge for people in seats: hip point of a seated passenger, area coordinates. */
export const seatPoint = (row: number, letter: "A" | "B" | "C" | "D" | "E" | "F"): [number, number, number] => {
  const i = "ABCDEF".indexOf(letter);
  return [(i < 3 ? -1.015 : 1.015) + ((i % 3) - 1) * (SEAT_ROW.seat + SEAT_ROW.arm), 0.47, rowZ(row) - 0.14];
};
