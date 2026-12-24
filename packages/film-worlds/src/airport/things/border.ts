import * as THREE from "three";

import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { pictogram, text } from "../signs";
import { steelTable, taskChair } from "./security";

const NAVY = "laminate#22344a";
const PALE = "laminate#dfddd5";

export const BOOTH = { w: 1.7, d: 2.1, pitch: 2.75, step: 0.15 } as const;

/**
 * Passport officer's booth, centred on x, the traveller's counter facing +z. The officer sits on a raised floor
 * so that seated eyes are level with standing ones; travellers pass on the +x side.
 */
export function passportBooth(k: Kit, number: number, open = true) {
  const { w, d, step } = BOOTH;
  k.box("mat", w, step, d, 0, 0, -d / 2, { bevel: 0.006 });
  // Counter: a low writing shelf outside, the desk behind it, side walls in laminate and a steel plinth.
  k.box("steel", w + 0.02, 0.1, 0.05, 0, 0, 0, { bevel: 0.004 });
  k.box(NAVY, w, 0.98, 0.05, 0, 0.1, 0, { bevel: 0.006 });
  k.box("laminate#c8b08a", w + 0.04, 0.04, 0.34, 0, 1.08, 0.08, { bevel: 0.008 });
  k.box(PALE, w - 0.08, 0.035, 0.72, 0, step + 0.74, -0.42, { bevel: 0.006 });
  for (const s of [-1, 1]) {
    const back = s > 0 ? d - 0.75 : d;
    k.box(NAVY, 0.05, 1.08, back, s * (w / 2 - 0.025), 0, -back / 2, { bevel: 0.006 });
    k.box("alu", 0.03, 0.03, back, s * (w / 2 - 0.025), 1.08, -back / 2, { bevel: 0.004 });
    k.box("glass#d6e8e4", 0.012, 0.86, back - 0.06, s * (w / 2 - 0.025), 1.11, -back / 2, { bevel: 0.001 });
    k.cyl("steel", 0.02, 1.95, s * (w / 2 - 0.025), 0.1, -0.02, { sides: 16 });
  }
  // Screen above the counter with a gap for the document.
  k.box("glass#d6e8e4", w - 0.08, 0.68, 0.012, 0, 1.3, -0.02, { bevel: 0.001 });
  k.box("alu", w, 0.05, 0.05, 0, 1.98, -0.02, { bevel: 0.006 });
  // Lit sign over the booth.
  k.box("paint#15293d", w, 0.46, 0.16, 0, 2.05, -0.02, { bevel: 0.01 });
  k.print(plateKey(String(number).padStart(2, "0"), 0.42, 0.38, "#e8a81c", "#15202b"), 0.42, 0.38, -w / 2 + 0.26, 2.28, 0.0605);
  k.print(drawnKey(`booth_${open ? "open" : "closed"}`, { w: 1.08, h: 0.38, lit: 1.1, pxPerM: 420, draw: (c, pw, ph) => {
    c.fillStyle = open ? "#12402a" : "#3a1414";
    c.fillRect(0, 0, pw, ph);
    text(c, open ? "All passports" : "Closed", pw * 0.08, ph * 0.52, ph * 0.4, { weight: 600, colour: open ? "#c9f7d8" : "#ffc9c2" });
    if (open) pictogram.arrow!(c, pw * 0.89, ph * 0.5, ph * 0.56, "#c9f7d8");
    else pictogram.no!(c, pw * 0.88, ph * 0.5, ph * 0.6, "");
  } }), 1.08, 0.38, 0.26, 2.28, 0.0605);
  // Officer's side: two screens, keyboard, passport reader, stamp and pad, fingerprint reader and camera for the traveller.
  for (const x of [-0.32, 0.26]) {
    k.box("plastic#17191b", 0.5, 0.31, 0.03, x, step + 0.92, -0.34, { rx: -0.1, bevel: 0.006 });
    k.box("plastic#17191b", 0.05, 0.16, 0.04, x, step + 0.78, -0.33);
    k.cyl("plastic#17191b", 0.1, 0.012, x, step + 0.776, -0.35, { sides: 28 });
    k.print("print_drawn_agent_screen", 0.47, 0.28, x, step + 1.077, -0.358, { ry: Math.PI, rx: 0.1 });
  }
  k.box("plastic#202225", 0.44, 0.018, 0.15, -0.04, step + 0.776, -0.62, { bevel: 0.004 });
  k.box("plastic#2a2d30", 0.2, 0.09, 0.17, 0.58, step + 0.776, -0.5, { bevel: 0.012 });
  k.box("glow1.2#7fd0ff", 0.13, 0.002, 0.09, 0.58, step + 0.867, -0.5, { bevel: 0 });
  k.box("paint#8d1f1c", 0.09, 0.02, 0.06, 0.36, step + 0.776, -0.66, { bevel: 0.004 });
  k.cyl("wood#5c3c22", 0.014, 0.07, 0.24, step + 0.79, -0.7, { sides: 14 });
  k.cyl("plastic#1b1d1f", 0.02, 0.022, 0.24, step + 0.776, -0.7, { sides: 18 });
  k.box("plastic#17191b", 0.12, 0.07, 0.14, 0.42, 1.12, 0.1, { rx: 0.3, bevel: 0.012 });
  k.box("glow0.8#63ff9a", 0.07, 0.002, 0.08, 0.42, 1.18, 0.112, { rx: 0.3, bevel: 0 });
  k.cyl("plastic#17191b", 0.008, 0.42, 0.68, 1.12, 0, { sides: 10 });
  k.cyl("plastic#17191b", 0.028, 0.05, 0.68, 1.56, 0.01, { axis: "z", sides: 20 });
  k.at(-0.02, step, -1.25, Math.PI, () => taskChair(k, "#23364d"));
}

export const EGATE = { pitch: 0.95, length: 2.6, height: 1.05 } as const;

/** One lane of automatic passport gates, walked through towards -z; its reader stands on the right-hand cabinet. Lane centre at x = 0. */
export function eGate(k: Kit, number: number, ready = true) {
  const { pitch, length: L, height: H } = EGATE;
  eGateCabinet(k, pitch / 2);
  const light = ready ? "#4dff8e" : "#ff4a3a";
  // Two pairs of glass leaves: the first lets a traveller in, the second lets them out once checked.
  for (const z of [-0.35, -L + 0.4]) for (const s of [-1, 1])
    k.box("glass#d6e8e4", (pitch - 0.24) / 2 - 0.02, 1.35, 0.012, s * ((pitch - 0.24) / 4), 0.25, z, { ry: s * 0.03, bevel: 0.001 });
  const x = pitch / 2;
  k.with(new THREE.Matrix4().makeRotationX(0.42).setPosition(x, H + 0.03, 0.02), () => {
    k.box("plastic#15171a", 0.2, 0.05, 0.3, 0, 0, 0, { bevel: 0.012 });
    k.box("glow1#8fd4ff", 0.13, 0.002, 0.17, 0, 0.05, 0.02, { bevel: 0 });
  });
  k.box(`glow1.6${light}`, 0.16, 0.012, 0.004, x, H - 0.1, 0.124, { bevel: 0 });
  // Camera column with a mirror screen, past the first doors.
  k.box("plastic#15171a", 0.2, 0.86, 0.07, x, H, -L + 0.75, { bevel: 0.02 });
  k.print(drawnKey("egate_face", { w: 0.16, h: 0.42, lit: 0.9, pxPerM: 1600, draw: (c, w, h) => {
    c.fillStyle = "#0d1a26";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#6fd6ff";
    c.lineWidth = w * 0.03;
    c.beginPath();
    c.ellipse(w / 2, h * 0.42, w * 0.26, h * 0.15, 0, 0, 7);
    c.stroke();
    text(c, "Look here", w / 2, h * 0.72, w * 0.13, { align: "center" });
  } }), 0.16, 0.42, x, H + 0.52, -L + 0.787);
  k.box("paint#15293d", pitch - 0.02, 0.32, 0.12, 0, 2.2, -0.3, { bevel: 0.008 });
  k.print(plateKey(String(number), 0.26, 0.26, "#e8a81c", "#15202b"), 0.26, 0.26, -0.24, 2.36, -0.2395);
  k.print(drawnKey(`egate_${ready ? "go" : "stop"}`, { w: 0.26, h: 0.26, lit: 1.6, draw: (c, w, h) => {
    c.fillStyle = "#0b0d0f";
    c.fillRect(0, 0, w, h);
    c.save();
    if (ready) {
      pictogram.arrow!(c, w / 2, h / 2, w * 0.7, "#4dff8e");
    } else pictogram.no!(c, w / 2, h / 2, w * 0.7, "");
    c.restore();
  } }), 0.26, 0.26, 0.22, 2.36, -0.2395);
}

export function eGateCabinet(k: Kit, x: number) {
  const { length: L, height: H } = EGATE;
  k.box("steel", 0.22, H - 0.06, L, x, 0.02, -L / 2 + 0.12, { bevel: 0.03 });
  k.box("gloss#17191c", 0.2, 0.05, L - 0.04, x, H - 0.05, -L / 2 + 0.12, { bevel: 0.02 });
  for (const s of [-1, 1]) for (let z = -0.6; z > -L + 0.5; z -= 0.3) k.cyl("rubber#0e0f10", 0.012, 0.004, x + s * 0.111, 0.6, z, { axis: "x", sides: 12 });
  k.box("glass#d6e8e4", 0.012, 0.5, L - 0.5, x, H, -L / 2 + 0.05, { bevel: 0.001 });
}

/** Customs officer's search bench: steel top with raised edge, drawers, gloves, swab kit and a lamp. */
export function customsBench(k: Kit) {
  steelTable(k, 2.2, 0.85, 0.86);
  k.box("steel", 2.2, 0.06, 0.02, 0, 0.86, -0.42, { bevel: 0.004 });
  k.box("paint#5c6468", 0.5, 0.62, 0.62, 0.72, 0.12, 0, { bevel: 0.008 });
  for (let i = 0; i < 3; i++) k.box("steel", 0.2, 0.02, 0.03, 0.72, 0.28 + i * 0.19, 0.325, { bevel: 0.004 });
}

/** Overhead gantry marking a customs channel: green for nothing to declare, red for goods to declare. */
export function customsChannel(k: Kit, red: boolean, w = 3.4) {
  const colour = red ? "#b3241c" : "#1f7a45";
  k.box(`paint${colour}`, w, 0.62, 0.16, 0, 2.3, 0, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box(`paint${colour}`, 0.16, 2.92, 0.16, s * (w / 2 + 0.08), 0, 0, { bevel: 0.012 });
  k.print(drawnKey(red ? "customs_red" : "customs_green", { w: w - 0.1, h: 0.54, lit: 1.1, pxPerM: 300, draw: (c, pw, ph) => {
    c.fillStyle = colour;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = "#ffffff";
    // The international signs: a red square and a green octagon.
    c.beginPath();
    const [x, y, r] = [ph * 0.62, ph / 2, ph * 0.36];
    if (red) c.rect(x - r, y - r, r * 2, r * 2);
    else for (let i = 0; i < 8; i++) c.lineTo(x + Math.cos((i + 0.5) * (Math.PI / 4)) * r * 1.06, y + Math.sin((i + 0.5) * (Math.PI / 4)) * r * 1.06);
    c.fill();
    text(c, red ? "Goods to declare" : "Nothing to declare", ph * 1.2, ph * 0.36, ph * 0.34, { weight: 700, max: pw - ph * 1.3 });
    text(c, "Customs", ph * 1.2, ph * 0.72, ph * 0.2, { weight: 500 });
  } }), w - 0.1, 0.54, 0, 2.61, 0.0815);
  k.box(`gloss${colour}`, w, 0.002, 5, 0, 0.0005, -2.5, { bevel: 0 });
}

/** Passport open at the photo page (or shut with `closed`), invented country. */
export function passport(k: Kit, closed = false) {
  const [w, h] = [0.088, 0.125];
  if (closed) {
    k.box("leather#5a1a22", w, 0.005, h, 0, 0, 0, { bevel: 0.002 });
    k.print(drawnKey("passport_cover", { w, h, pxPerM: 6000, roughness: 0.55, draw: (c, pw, ph) => {
      c.fillStyle = "#5a1a22";
      c.fillRect(0, 0, pw, ph);
      text(c, "REPUBLIC OF AVERLY", pw / 2, ph * 0.16, ph * 0.045, { align: "center", colour: "#d8b45a", max: pw * 0.86 });
      text(c, "PASSPORT", pw / 2, ph * 0.86, ph * 0.075, { align: "center", colour: "#d8b45a", weight: 700 });
      c.strokeStyle = "#d8b45a";
      c.lineWidth = pw * 0.012;
      for (const r of [0.2, 0.15]) {
        c.beginPath();
        c.arc(pw / 2, ph * 0.47, pw * r, 0, 7);
        c.stroke();
      }
      for (let i = 0; i < 12; i++) {
        c.beginPath();
        c.moveTo(pw / 2 + Math.cos(i * 0.524) * pw * 0.05, ph * 0.47 + Math.sin(i * 0.524) * pw * 0.05);
        c.lineTo(pw / 2 + Math.cos(i * 0.524) * pw * 0.14, ph * 0.47 + Math.sin(i * 0.524) * pw * 0.14);
        c.stroke();
      }
    } }), w - 0.002, h - 0.002, 0, 0.0054, 0, { rx: -Math.PI / 2 });
    return;
  }
  // Lying open flat, the spine along x: photo page nearest the reader.
  k.box("leather#5a1a22", h, 0.0015, w * 2, 0, 0, 0, { bevel: 0.0006 });
  for (const s of [-1, 1]) k.box("paint#e9e6da", h - 0.004, 0.0025, w - 0.004, 0, 0.0015, (s * w) / 2, { bevel: 0.001, rx: s * 0.02 });
  k.print(drawnKey("passport_page", { w: h, h: w, pxPerM: 6000, roughness: 0.35, draw: (c, pw, ph) => {
    c.fillStyle = "#e6e2ee";
    c.fillRect(0, 0, pw, ph);
    c.strokeStyle = "#b9a9c9";
    c.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      c.beginPath();
      for (let x = 0; x <= pw; x += pw / 60) c.lineTo(x, ph * (i / 24) + Math.sin(x / pw * 9 + i * 0.4) * ph * 0.03);
      c.stroke();
    }
    c.fillStyle = "#c3ccd2";
    c.fillRect(pw * 0.05, ph * 0.16, pw * 0.27, ph * 0.5);
    c.fillStyle = "#6a5a4c";
    c.beginPath();
    c.arc(pw * 0.185, ph * 0.35, ph * 0.095, 0, 7);
    c.ellipse(pw * 0.185, ph * 0.66, pw * 0.1, ph * 0.16, 0, Math.PI, 0);
    c.fill();
    text(c, "PASSPORT", pw * 0.05, ph * 0.08, ph * 0.07, { colour: "#4a2230", weight: 700 });
    for (const [i, [a, b]] of ([["Surname", "HARLOW"], ["Given names", "ELLIS JAMES"], ["Nationality", "AVERLY"], ["Date of birth", "14 FEB 1987"], ["Date of expiry", "02 NOV 2031"]] as const).entries()) {
      text(c, a, pw * 0.37, ph * (0.14 + i * 0.115), ph * 0.03, { colour: "#5d5668", weight: 400 });
      text(c, b, pw * 0.37, ph * (0.185 + i * 0.115), ph * 0.052, { colour: "#17181a", weight: 600 });
    }
    c.fillStyle = "#f2f0f2";
    c.fillRect(0, ph * 0.76, pw, ph * 0.24);
    for (const [i, line] of ["P<AVYHARLOW<<ELLIS<JAMES<<<<<<<<<<<<<<<<<<<<", "7204418825AVY8702145M3111026<<<<<<<<<<<<<<04"].entries())
      text(c, line, pw * 0.03, ph * (0.83 + i * 0.09), ph * 0.055, { colour: "#17181a", font: "Courier New, monospace", weight: 700, max: pw * 0.94 });
  } }), h - 0.006, w - 0.006, 0, 0.0052, w / 2, { rx: -Math.PI / 2 + 0.02 });
}

/** Boarding pass, 203 x 82 mm card with its stub. */
export function boardingPass(k: Kit, x = 0, y = 0, z = 0, ry = 0) {
  k.print(drawnKey("boarding_pass", { w: 0.203, h: 0.082, pxPerM: 5000, roughness: 0.7, draw: (c, w, h) => {
    c.fillStyle = "#f7f7f4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#16304f";
    c.fillRect(0, 0, w, h * 0.17);
    text(c, "NORTHWAY   Boarding pass", w * 0.02, h * 0.09, h * 0.1, { weight: 700 });
    text(c, "NW 0412", w * 0.76, h * 0.09, h * 0.1, { weight: 700 });
    const ink = "#15181b";
    const cell = (label: string, value: string, cx: number, cy: number, s = 0.12) => {
      text(c, label, w * cx, h * cy, h * 0.055, { colour: "#66717a", weight: 500 });
      text(c, value, w * cx, h * (cy + 0.11), h * s, { colour: ink, weight: 700 });
    };
    cell("Name", "HARLOW / ELLIS MR", 0.02, 0.25, 0.1);
    cell("From", "AVERLY INTL", 0.02, 0.48, 0.09);
    cell("To", "KESTREL BAY", 0.24, 0.48, 0.09);
    cell("Gate", "12", 0.46, 0.48, 0.17);
    cell("Boarding", "14:05", 0.55, 0.48, 0.13);
    cell("Seat", "14A", 0.02, 0.73, 0.17);
    cell("Group", "2", 0.14, 0.73, 0.17);
    cell("Date", "24 MAY", 0.24, 0.73, 0.12);
    cell("Seat", "14A", 0.76, 0.5, 0.17);
    cell("To", "KESTREL BAY", 0.76, 0.75, 0.09);
    c.setLineDash([4, 5]);
    c.strokeStyle = "#9aa3a9";
    c.beginPath();
    c.moveTo(w * 0.74, h * 0.17);
    c.lineTo(w * 0.74, h);
    c.stroke();
    c.setLineDash([]);
    // Square code, drawn as noise so that it reads as nothing.
    let seed = 7;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
      seed = (seed * 16807) % 2147483647;
      if (seed % 2) c.fillRect(w * 0.44 + i * h * 0.0095, h * 0.73 + j * h * 0.0095, h * 0.0095, h * 0.0095);
    }
  } }), 0.203, 0.082, x, y + 0.0006, z, { rx: -Math.PI / 2, ry });
}
