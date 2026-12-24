import * as THREE from "three";

import type { AreaSpec, Daylight } from "../area";
import { Stage } from "../area";
import type { Kit } from "../kit";
import { panel, pictogram, screen, text } from "../signs";
import { binStation, domeCamera, fireExtinguisher, linearLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import {
  beltLine,
  bodyScanner,
  bottleBin,
  DESK_SCREENS,
  LANE_TOP,
  metalDetector,
  operatorDesk,
  rollerBed,
  steelTable,
  taskChair,
  tray,
  trayStack,
  xray,
  XRAY,
  xrayPicture,
} from "../things/security";
import { clipboard, gelStand, gloveBox, heapedCoat, notice, paperCup, radio, signPost, sprayBottle, standMat, stepStool, trayLoad, wasteBin, wornFloor } from "../things/clutter";
import { BAGS, bag, lyingBag } from "../things/luggage";

/** Room 24 x 30 m, 5.2 m to the timber. People enter at z = 30 and leave to the gates at z = 0. */
export const SECURITY = { width: 24, depth: 30, ceiling: 5.2, lanes: [3.4, 9.1, 14.8, 20.5], xrayZ: 14.5 } as const;

export const SECURITY_SPEC: AreaSpec = {
  name: "security",
  room: { min: [0, 0, 0], max: [SECURITY.width, SECURITY.ceiling, SECURITY.depth] },
  eye: [11.8, 1.9, 17],
  spacing: 1.9,
  exposure: 1.55,
  outside: { day: { ambient: [0.05, 0.055, 0.06] } },
};

const { width: W, depth: D, ceiling: C } = SECURITY;

export async function security(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  for (const [i, x] of SECURITY.lanes.entries()) lane(stage, x, i);
  queue(stage);
  signs(stage);
  inUse(k);
  return stage.finish(renderer, SECURITY_SPEC, opts);
}

function shell(k: Kit) {
  // Large-format terrazzo tiles 1.2 x 0.6 m with real joints, on both levels of the doorways.
  k.floor("terrazzo", 0, -3, W, D + 4, 0);
  for (let z = -3; z <= D + 4; z += 1.2) k.box("rubber#77746d", W, 0.0012, 0.004, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 1.2) k.box("rubber#77746d", 0.004, 0.0012, D + 7, x, -0.0004, (D + 1) / 2, { bevel: 0 });

  // Side walls: painted board with a timber dado band and shadow joints.
  for (const s of [0, 1]) {
    const x = s ? W : 0;
    const inward = s ? -1 : 1;
    k.box("wall#d9d8d2", 0.2, C + 0.9, D + 7, x - inward * 0.1, 0, (D + 1) / 2, { bevel: 0 });
    for (let z = -2.4; z < D + 3; z += 2.4) {
      k.box("laminate#d3d1c9", 0.024, 2.62, 2.386, x + inward * 0.012, 0.14, z + 1.2, { bevel: 0.002 });
      if (s === 0) k.box("wood", 0.03, 0.9, 2.386, x + inward * 0.015, 2.78, z + 1.2, { bevel: 0.002 });
    }
    skirting(k, "steel", x + inward * 0.03, -3, x + inward * 0.03, D + 4, 0.13);
  }

  // End walls with a wide way in and out.
  for (const [z, holes] of [
    [D, [{ u0: 5.2, u1: 18.8, v0: 0, v1: 3 }]],
    [0, [{ u0: 1.2, u1: 22.8, v0: 0, v1: 3.1 }]],
  ] as const) {
    k.wall("wall#d9d8d2", 0, z, W, z, 0, C + 0.9, 0.3, holes);
    const h = holes[0]!;
    k.box("steel", h.u1 - h.u0, 0.012, 0.34, (h.u0 + h.u1) / 2, h.v1 - 0.012, z);
    for (const u of [h.u0, h.u1]) k.box("steel", 0.03, h.v1, 0.34, u, 0, z);
    k.box("alu", h.u1 - h.u0, 0.006, 0.2, (h.u0 + h.u1) / 2, 0, z, { bevel: 0.002 });
  }
  // What is seen beyond the two openings: a lobby wall and its light.
  for (const [z, face] of [
    [D + 4, -1],
    [-3, 1],
  ] as const) {
    k.box("wall#c9c7bf", W, 4, 0.2, W / 2, 0, z - face * 0.1, { bevel: 0 });
    for (let x = 1.2; x < W; x += 2.4) k.box("wood#8d7a62", 2.385, 2.9, 0.03, x, 0.12, z + face * 0.015, { bevel: 0.002 });
    k.floor("paint#e3e2dd", 0, Math.min(z, z + face * 4), W, Math.max(z, z + face * 4), 3.6, true);
    for (let x = 2; x < W; x += 4) linearLamp(k, 2.6, x, 3.56, z + face * 1.7, "x", 12);
  }

  // Ceiling: black void, services, timber baffles and lines of light between them.
  k.floor("paint#1b1c1d", -0.1, -0.1, W + 0.1, D + 0.1, C + 0.85, true);
  for (let x = 0.3; x < W; x += 0.3) if (Math.abs(((x + 0.15) % 3) - 1.5) > 0.2) k.box("wood", 0.045, 0.19, D - 0.4, x, C, D / 2, { bevel: 0.002 });
  for (let z = 1.5; z < D; z += 3) k.box("alu#8d9092", W, 0.04, 0.04, W / 2, C + 0.2, z);
  for (let x = 1.35; x < W; x += 3) for (let z = 2.2; z < D; z += 3.4) linearLamp(k, 3, x, C + 0.05, z, "z", 26, 0.11);
  for (const x of [4.4, 12.2, 19.4]) {
    k.pipe("alu#9a9da0", [[x, C + 0.6, 0.2], [x, C + 0.6, D - 0.2]], 0.16, { sides: 20 });
    k.pipe("paint#8c1c1c", [[x + 0.6, C + 0.5, 0.2], [x + 0.6, C + 0.5, D - 0.2]], 0.025);
  }
  for (let x = 2.85; x < W; x += 6) for (let z = 4; z < D; z += 6) {
    sprinkler(k, x, C + 0.06, z);
    if ((x + z) % 12 < 6) domeCamera(k, x + 0.9, C + 0.04, z + 1.5);
  }

  // Tree columns: a steel stem that opens into four arms under the timber.
  for (const [x, z] of [[6.25, 22.6], [17.65, 22.6], [6.25, 6.4], [17.65, 6.4]] as const) {
    k.lathe("paint#e4e4df", [[0.32, 0], [0.32, 0.03], [0.24, 0.05], [0.2, 0.09], [0.17, 2.6], [0.19, 3.1]], x, 0, z, { sides: 40 });
    k.lathe("steel", [[0.345, 0], [0.345, 0.12], [0.33, 0.13], [0.24, 0.13]], x, 0, z, { sides: 40 });
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      k.pipe("paint#e4e4df", [[x, 2.9, z], [x + c * 0.25, 3.5, z + s * 0.25], [x + c * 1.7, C + 0.25, z + s * 1.7]], 0.085, { bend: 0.5, sides: 18 });
      k.cyl("paint#c9c9c4", 0.14, 0.03, x + c * 1.66, C + 0.17, z + s * 1.66, { sides: 24 });
    }
  }
  serviceDoor(k, 0.06, 10.5, { ry: Math.PI / 2, colour: "#6f7d86" });
  serviceDoor(k, W - 0.06, 5.5, { ry: -Math.PI / 2, colour: "#6f7d86", double: true, vision: true });
  k.at(0.14, 0.12, 12, Math.PI / 2, () => fireExtinguisher(k));
  k.at(W - 0.3, 0, 3, -Math.PI / 2, () => binStation(k));
}

function lane(stage: Stage, x: number, i: number) {
  const k = stage.kit;
  const z = SECURITY.xrayZ;
  const entry = z + XRAY.length / 2 + 0.28;
  const leave = z - XRAY.length / 2 - 0.28;
  k.at(x, 0, 0, 0, () => {
    k.at(0, 0, z, 0, () => xray(k, i + 1));
    rollerBed(k, entry + 4.4, entry, { shelf: true });
    rollerBed(k, leave, leave - 4.2, { shelf: true });
    k.box("steel", 0.72, 0.1, 0.02, 0, LANE_TOP, leave - 4.2, { bevel: 0.004 });
    k.box("rubber", 0.6, 0.07, 0.02, 0, LANE_TOP + 0.01, leave - 4.185, { bevel: 0.006 });
    // Divest table with its fill-in on the passenger side.
    k.at(0, 0, entry + 5.2, 0, () => steelTable(k, 0.78, 1.55, 0.7));
    k.at(0, 0, leave - 5.2, 0, () => steelTable(k, 0.78, 1.7, 0.7));
    // Operator, on the staff side.
    k.at(1.02, 0, z - 0.1, 0, () => operatorDesk(k));
    k.at(1.72, 0, z - 0.05, 0.25, () => taskChair(k));
    // Glass between the lane and the walkway.
    k.at(-0.72, 0, z, Math.PI / 2, () => {
      k.box("glass#d6e8e4", 3.1, 1.75, 0.012, 0, 0.1, 0, { bevel: 0.001 });
      k.box("alu", 3.1, 0.06, 0.05, 0, 0.05, 0, { bevel: 0.004 });
      k.box("alu", 3.1, 0.03, 0.03, 0, 1.84, 0, { bevel: 0.004 });
      for (const e of [-1.55, 0, 1.55]) k.box("alu", 0.045, 1.87, 0.05, e, 0, 0, { bevel: 0.004 });
    });
    // The way through for people.
    if (i % 2 === 0) k.at(-1.62, 0, z + 0.2, 0, () => metalDetector(k));
    else k.at(-1.95, 0, z - 0.1, 0, () => bodyScanner(k));
    if (i % 2 === 0) k.at(-2.35, 0, z + 0.2, 0, () => {
      k.box("glass#d6e8e4", 0.5, 1.5, 0.012, 0, 0.1, 0, { bevel: 0.001 });
      for (const e of [-0.25, 0.25]) k.box("alu", 0.03, 1.62, 0.04, e, 0, 0, { bevel: 0.004 });
    });
    // Wrapped cable drop from the ceiling to the machine.
    k.pipe("rubber", [[0.36, 1.4, z - 0.4], [0.36, 2.2, z - 0.4], [0.42, 3.4, z - 0.44], [0.4, C + 0.3, z - 0.4]], 0.014, { bend: 0.4 });
    k.box("rubber#d6b21c", 0.06, 0.012, 1.2, 0.8, 0, z - 1.6, { bevel: 0.005 });
    // Yellow line to wait behind.
    k.box("paint#d9ae14", 1.1, 0.0016, 0.08, -1.62, 0, z + 1.9, { bevel: 0 });
    k.at(1.15, 0, leave - 2.6, 0, () => {
      steelTable(k, 0.75, 1.5, 0.86);
      for (const s of [-1, 1]) k.box("glass#d6e8e4", 0.008, 0.3, 1.5, s * 0.371, 0.86, 0, { bevel: 0.001 });
      k.box("glass#d6e8e4", 0.75, 0.3, 0.008, 0, 0.86, -0.746, { bevel: 0.001 });
    });
    if (i < 3) k.at(0.62, 0, entry + 5.7, 0, () => {
      k.box("steel", 0.5, 0.02, 0.7, 0, 0.14, 0, { bevel: 0.004 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("rubber", 0.04, 0.025, sx * 0.2, 0.05, sz * 0.28, { axis: "x", sides: 16 });
      k.pipe("steel", [[-0.23, 0.15, 0.36], [-0.23, 1, 0.36], [0.23, 1, 0.36], [0.23, 0.15, 0.36]], 0.014, { bend: 0.06 });
    });
  });
  stage.piece(`Trays lane ${i + 1}`, (t) => {
    if (i < 3) t.at(0.62, 0.16, entry + 5.68, 0, () => trayStack(t, 22 + i * 3, i));
    t.at(-0.02, 0.265, entry + 3.4, Math.PI / 2, () => trayStack(t, 9, i + 9));
    t.at(0.02, 0.265, entry + 1.6, Math.PI / 2, () => trayStack(t, 7, i + 4));
    t.at(0, LANE_TOP, entry + 5.3, Math.PI / 2, () => trayStack(t, 3 + i, i + 14));
    t.at(0.02, LANE_TOP + 0.002, leave - 3.7, 0.04, () => trayStack(t, 1, i + 20));
    t.at(-0.02, LANE_TOP + 0.002, leave - 2.9, -0.07, () => trayStack(t, 1, i + 22));
    t.at(0, LANE_TOP + 0.002, entry + 0.7, 0.03, () => trayStack(t, 1, i + 26));
  }, [x, 0, 0]);
  for (const [n, at] of DESK_SCREENS.entries()) {
    const p = panel(0.52, 0.31, xrayPicture(i * 7 + n + 1), { x: x + 1.02 + at.x, y: at.y, z: z - 0.1 + at.z, ry: at.ry }, { lit: 1.1, pxPerM: 1500 });
    stage.add(p, `X-ray screen ${i + 1}${n ? "b" : "a"}`);
  }
  // Lane number: a lit cube hung over the entry.
  k.box("paint#20262c", 0.62, 0.62, 0.16, x, 2.75, entry + 0.4, { bevel: 0.01 });
  for (const s of [-0.22, 0.22]) k.cyl("alu", 0.006, C - 3.3, x + s, 3.37, entry + 0.4, { sides: 8 });
  for (const s of [1, -1])
    stage.add(
      panel(0.58, 0.58, (c, w, h) => {
        c.fillStyle = "#f3f4f2";
        c.fillRect(0, 0, w, h);
        text(c, String(i + 2), w / 2, h * 0.54, h * 0.78, { align: "center", weight: 700, colour: "#14202b" });
      }, { x, y: 3.06, z: entry + 0.4 + s * 0.082, ry: s > 0 ? 0 : Math.PI }, { lit: 1.5 }),
      `Lane sign ${i + 2}`,
    );
  stage.add(panel(0.36, 0.08, (c, w, h) => {
    c.fillStyle = "#15181b";
    c.fillRect(0, 0, w, h);
    text(c, "ORRIN SCAN  C-60", w * 0.05, h * 0.55, h * 0.5, { colour: "#e8eaea" });
  }, { x: x - 0.25, y: XRAY.height - 0.1, z: z + 0.856 }, { pxPerM: 1200 }));
}

/** What a day of passengers and three shifts leave behind. */
function inUse(k: Kit) {
  const z = SECURITY.xrayZ;
  const entry = z + XRAY.length / 2 + 0.28;
  const leave = z - XRAY.length / 2 - 0.28;
  for (const [i, x] of SECURITY.lanes.entries()) {
    k.at(x, 0, 0, 0, () => {
      k.at(-1.25, 0, entry + 2.6, 0, () => standMat(k, 1, 3.4));
      k.at(-1.25, 0, leave - 2.4, 0, () => standMat(k, 1, 3.2));
      k.at(1.75, 0, leave - 2.6, 0, () => standMat(k, 0.8, 1.6));
      if (i !== 1) k.at(-1.45 + i * 0.05, 0.012, leave - 1.6 - i * 0.7, 0.4 + i, () => stepStool(k));
      k.at(-1.2 - i * 0.06, 0.012, leave - 3.3, -0.5 + i * 0.3, () => stepStool(k, i % 2 ? "#2553a4" : "#6a7075"));
      // Loaded trays on the way in and out, one bag on the bed.
      for (const [n, zed] of [entry + 1.45, entry + 2.2, entry + 2.95, leave - 0.55, leave - 1.35, leave - 2.1].entries()) {
        if ((n + i * 2) % 5 === 4) continue;
        k.at((n % 2) * 0.02 - 0.01, LANE_TOP + 0.002, zed, ((n * 7 + i * 3) % 5) * 0.02 - 0.04, () => {
          tray(k);
          k.at(0, 0.012, 0, (n + i) % 2 ? Math.PI : 0, () => trayLoad(k, (n * 3 + i) % 4));
        });
      }
      k.at(0, LANE_TOP + 0.004, entry + 3.75, 1.5 + i * 0.05, () => lyingBag(k, { ...BAGS[[8, 9, 10, 13][i]!]!, seed: 801 + i }));
      // Search table: gloves, spray, cloths, forms; an officer's bits by the screens.
      k.at(0.98, 0.865, leave - 2.1, 0.2, () => gloveBox(k, i % 2 ? "#2f6ea3" : "#7a4a86"));
      k.at(1.38, 0.865, leave - 2.05, 0.6, () => sprayBottle(k));
      k.at(1.15, 0.865, leave - 2.75, 0.15 + i * 0.2, () => clipboard(k, i + 3));
      k.at(1.42, 0.865, leave - 3.1, 0.9, () => radio(k));
      k.at(1.1, 0.785, z + 0.42, 0.2, () => paperCup(k));
      if (i % 2) k.at(1.02, 0.785, z - 0.62, 1.2, () => radio(k));
      notice(k, (["tray", "fault", "hands", "tray"] as const)[i]!, 0.18, 1.12, z + 0.857, { tilt: 0.03 - i * 0.02, scale: 0.8 });
      k.with(new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0.505, 0, z + 0.75), () => notice(k, "shift", 0, 1.05, 0, { tilt: -0.025 }));
      k.at(1.9, 0, entry + 0.8, 0, () => wasteBin(k));
      k.at(2.05, 0, leave - 1.2, 0, () => wasteBin(k, i % 2 === 0));
      k.at(-2.4, 0, z + 2.25, 0.15, () => signPost(k, ["Please", "wait here"]));
      // Hazard tape where the cable crosses, worn yellow edge of the staff side.
      for (let t = 0; t < 6; t++) k.box(t % 2 ? "paint#1b1c1e" : "paint#d2a915", 0.05, 0.0014, 0.2, 2.5, 0, z - 1.2 + t * 0.2, { bevel: 0 });
    });
  }
  k.at(5.1, 0, 21.6, 0.3, () => gelStand(k));
  k.at(18.8, 0, 21.6, -0.3, () => gelStand(k));
  k.at(12.6, 0, 2, 2.6, () => heapedCoat(k, "#2f3b46", 9));
  // Bags kept back for a search, and the lost property of the morning.
  for (const [n, [x, zed, ry]] of ([[0.55, 7.6, 1.2], [0.55, 8.35, 1.7], [0.6, 6.8, 1.5]] as const).entries()) k.at(x, 0, zed, ry, () => bag(k, { ...BAGS[[3, 5, 10][n]!]!, seed: 820 + n }));
  wornFloor(k, 2, 21.8, 22, 29.6, 5, 1.1);
  wornFloor(k, 0.6, 7, 23.4, 21.4, 6, 0.9);
  wornFloor(k, 1.4, 0.4, 22.6, 7, 7, 0.9);
}

function queue(stage: Stage) {
  const k = stage.kit;
  // Serpentine before the four lanes, entered on the left from the hall.
  for (const [n, z] of [23.2, 24.8, 26.4, 28].entries()) {
    const open = n % 2 === 0;
    beltLine(k, open ? [[3.6, z], [19, z]] : [[5.2, z], [20.6, z]]);
  }
  beltLine(k, [[3.6, 23.2], [3.6, 28]]);
  beltLine(k, [[20.6, 24.8], [20.6, 28]]);
  // Document check desks.
  for (const x of [7.6, 12, 16.4])
    k.at(x, 0, 28.9, 0, () => {
      k.box("wood", 0.9, 1.05, 0.55, 0, 0.06, 0, { bevel: 0.004 });
      k.box("laminate#2c3034", 1, 0.035, 0.68, 0, 1.11, 0, { bevel: 0.008 });
      k.box("steel", 0.86, 0.06, 0.5, 0, 0, 0);
      k.box("plastic#1b1c1e", 0.18, 0.09, 0.14, -0.25, 1.145, 0.1, { bevel: 0.01 });
      k.box("glow1.2#7fc7ff", 0.1, 0.002, 0.07, -0.25, 1.236, 0.1, { bevel: 0 });
    });
  // Bottle bins where the queue ends, with what people gave up.
  for (const [n, x] of [1.4, 12].entries()) {
    k.at(x, 0, 22.1, 0, () => bottleBin(k));
    stage.add(panel(0.5, 0.7, (c, w, h) => {
      c.fillStyle = "#f4f4f1";
      c.fillRect(0, 0, w, h);
      pictogram.bottle!(c, w / 2, h * 0.36, w * 0.62, "#1d2730");
      pictogram.no!(c, w / 2, h * 0.36, w * 0.74, "#c81e1e");
      text(c, "NO BOTTLES", w / 2, h * 0.76, h * 0.095, { align: "center", weight: 800, colour: "#1d2730" });
      text(c, "Liquids over 100 ml go here", w / 2, h * 0.87, h * 0.045, { align: "center", weight: 500, colour: "#1d2730" });
    }, { x, y: 1.55, z: 22.42 }), `No bottles sign ${n + 1}`);
    k.box("alu", 0.54, 0.74, 0.02, x, 1.18, 22.405, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("alu", 0.025, 0.2, 0.02, x + s * 0.2, 1.08, 22.4, { bevel: 0.002 });
  }
}

function signs(stage: Stage) {
  const k = stage.kit;
  // Hanging direction sign over the way in, seen from the queue.
  for (const [x, words, icon] of [[7, "All gates 1-24", "plane"], [17, "Have your boarding pass ready", "person"]] as const) {
    k.box("paint#15293d", 4.2, 0.62, 0.14, x, 3.45, 21.4, { bevel: 0.01 });
    for (const s of [-1.7, 1.7]) k.cyl("alu", 0.01, C - 4, x + s, 4.07, 21.4, { sides: 8 });
    for (const s of [1, -1])
      stage.add(panel(4.12, 0.56, (c, w, h) => {
        c.fillStyle = "#15293d";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#f0b91a";
        c.fillRect(0, 0, h, h);
        pictogram[icon]!(c, h / 2, h / 2, h * 0.7, "#15293d");
        text(c, words, h * 1.3, h * 0.53, h * 0.46, { max: w - h * 2.6 });
        pictogram.arrow!(c, w - h * 0.55, h / 2, h * 0.7, "#ffffff");
      }, { x, y: 3.76, z: 21.4 + s * 0.072, ry: s > 0 ? 0 : Math.PI }, { lit: 0.95, pxPerM: 260 }), `Sign: ${words}`);
  }
  // Wall screens with the tray advice, changing every six seconds.
  for (const z of [17.5, 20.5]) {
    const s = screen(1.42, 0.8, (c, w, h, t) => {
      const page = Math.floor(t / 6) % 3;
      c.fillStyle = "#0f2233";
      c.fillRect(0, 0, w, h);
      const [title, line, icon] = ([["Laptops and tablets out", "Place them flat in their own tray", "bag"], ["Liquids up to 100 ml", "One clear bag for each person", "bottle"], ["Coats, belts, phones", "Everything goes in the tray", "person"]] as const)[page]!;
      c.fillStyle = "#f0b91a";
      c.fillRect(w * 0.06, h * 0.16, h * 0.62, h * 0.62);
      pictogram[icon]!(c, w * 0.06 + h * 0.31, h * 0.47, h * 0.5, "#0f2233");
      text(c, title, w * 0.45, h * 0.38, h * 0.105, { max: w * 0.52 });
      text(c, line, w * 0.45, h * 0.54, h * 0.06, { weight: 400, colour: "#c9d6e2", max: w * 0.52 });
    }, { x: 0.075, y: 1.75, z, ry: Math.PI / 2 }, { pxPerM: 700, key: (t) => Math.floor(t / 6) % 3 });
    k.box("plastic#141517", 0.06, 0.86, 1.48, 0.04, 1.32, z, { bevel: 0.006 });
    stage.add(s.mesh, "Tray advice screen");
    stage.tick(s.update);
  }
}

