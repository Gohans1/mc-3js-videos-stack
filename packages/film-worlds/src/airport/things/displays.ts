import * as THREE from "three";

import { type Draw, screen, text } from "../signs";

/** What the flight-deck displays show at one moment. Angles in degrees, right wing down and nose up positive. */
export interface FlightState {
  pitch: number;
  roll: number;
  heading: number;
  /** Knots, feet, feet per minute. */
  speed: number;
  altitude: number;
  climb: number;
  /** Engine speed N1 in percent and exhaust temperature in Celsius, left and right. */
  n1: [number, number];
  egt: [number, number];
  /** Fuel in tonnes: left, centre, right. */
  fuel: [number, number, number];
  /** Seconds since midnight. */
  clock: number;
  /** Selected values on the glareshield panel. */
  selected: { speed: number; heading: number; altitude: number; climb: number };
  /** Lines of amber and red alerts on the engine display. */
  alerts: { words: string; level: "caution" | "warning" }[];
  /** Miles to the next point and its name. */
  next: { name: string; miles: number };
}

/** Steady cruise with the small motions an autopilot leaves. */
export const cruise = (t: number): FlightState => ({
  pitch: 2.4 + 0.12 * Math.sin(t * 0.7) + 0.05 * Math.sin(t * 1.9),
  roll: 0.4 * Math.sin(t * 0.31) + 0.15 * Math.sin(t * 1.1),
  heading: 94 + 0.3 * Math.sin(t * 0.12),
  speed: 278 + 0.8 * Math.sin(t * 0.4),
  altitude: 37000 + 9 * Math.sin(t * 0.23),
  climb: 40 * Math.sin(t * 0.23 + 1.2),
  n1: [88.4 + 0.12 * Math.sin(t * 0.5), 88.6 + 0.12 * Math.sin(t * 0.43 + 1)],
  egt: [612 + Math.sin(t * 0.3), 607 + Math.sin(t * 0.27)],
  fuel: [3.64, 0, 3.61],
  clock: 15 * 3600 + 42 * 60 + 10 + t,
  selected: { speed: 0.78, heading: 94, altitude: 37000, climb: 0 },
  alerts: [],
  next: { name: "KELSO", miles: 46.2 - t * 0.125 },
});

type Pen = Parameters<Draw>[0];
const [WHITE, GREEN, MAGENTA, CYAN, AMBER, RED] = ["#f2f3ee", "#3ff06a", "#f06af0", "#58dcff", "#ffb02a", "#ff4030"];
const D = Math.PI / 180;

function line(c: Pen, points: readonly (readonly [number, number])[], colour = WHITE, width = 3) {
  c.strokeStyle = colour;
  c.lineWidth = width;
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.stroke();
}
const box = (c: Pen, x: number, y: number, w: number, h: number, stroke = WHITE, fill = "#000000", width = 3) => {
  c.fillStyle = fill;
  c.fillRect(x, y, w, h);
  c.strokeStyle = stroke;
  c.lineWidth = width;
  c.strokeRect(x, y, w, h);
};
const within = (c: Pen, x: number, y: number, w: number, h: number, draw: () => void) => {
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  draw();
  c.restore();
};

/** Attitude, speed, height and heading. All sizes are for a 512 square. */
function primary(c: Pen, s: FlightState) {
  const [cx, cy] = [222, 232];
  const px = 6.4;
  c.save();
  c.beginPath();
  c.roundRect(96, 92, 252, 280, 26);
  c.clip();
  c.translate(cx, cy);
  c.rotate(-s.roll * D);
  c.translate(0, s.pitch * px);
  c.fillStyle = "#1b6fd0";
  c.fillRect(-400, -700, 800, 700);
  c.fillStyle = "#7a4a1c";
  c.fillRect(-400, 0, 800, 700);
  line(c, [[-400, 0], [400, 0]], WHITE, 3);
  for (let p = -20; p <= 20; p += 2.5) {
    if (!p) continue;
    const half = p % 10 === 0 ? 46 : p % 5 === 0 ? 24 : 12;
    line(c, [[-half, -p * px], [half, -p * px]], WHITE, 2.2);
    if (p % 10 === 0) for (const e of [-1, 1]) text(c, String(Math.abs(p)), e * 62, -p * px, 17, { align: "center", weight: 500 });
  }
  c.restore();
  c.save();
  c.translate(cx, cy);
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
    const r = Math.abs(a) % 30 === 0 ? 136 : 128;
    line(c, [[Math.sin(a * D) * 120, -Math.cos(a * D) * 120], [Math.sin(a * D) * r, -Math.cos(a * D) * r]], WHITE, 2.4);
  }
  c.fillStyle = WHITE;
  c.beginPath();
  c.moveTo(0, -120);
  c.lineTo(-8, -134);
  c.lineTo(8, -134);
  c.fill();
  c.rotate(-s.roll * D);
  line(c, [[0, -118], [-9, -102], [9, -102], [0, -118]], WHITE, 2.4);
  c.restore();
  for (const e of [-1, 1]) {
    c.fillStyle = "#050505";
    c.strokeStyle = WHITE;
    c.lineWidth = 2;
    c.beginPath();
    for (const [x, y] of [[40, -4], [96, -4], [96, 4], [48, 4], [48, 20], [40, 20]] as const) c.lineTo(cx + e * x, cy + y);
    c.closePath();
    c.fill();
    c.stroke();
  }
  box(c, cx - 5, cy - 5, 10, 10, WHITE, "#050505", 2);
  // Flight director.
  line(c, [[cx - 62, cy - 2], [cx + 62, cy - 2]], MAGENTA, 3.4);
  line(c, [[cx + 3, cy - 62], [cx + 3, cy + 62]], MAGENTA, 3.4);

  tape(c, 14, 74, s.speed, 20, 1, 2.6, "right", 3);
  tape(c, 372, 82, s.altitude, 200, 1, 0.24, "left", 5);
  // Speed bug and maximum-speed band.
  c.fillStyle = "#c22a1c";
  for (let y = 60; y < cy - (320 - s.speed) * 2.6; y += 14) c.fillRect(82, y, 7, 8);
  line(c, [[88, cy], [80, cy - 7], [92, cy - 7], [92, cy + 7], [80, cy + 7], [88, cy]], MAGENTA, 2.4);
  text(c, `.${Math.round(s.selected.speed * 100)}`, 46, 34, 27, { colour: MAGENTA, align: "center" });
  text(c, String(s.selected.altitude), 414, 34, 27, { colour: MAGENTA, align: "center" });
  text(c, "STD", 414, 432, 25, { colour: GREEN, align: "center" });
  text(c, `.${(0.78 + (s.speed - 278) * 0.002).toFixed(3).slice(2)}`, 46, 432, 25, { align: "center" });
  // Vertical speed.
  c.fillStyle = "#3b3f44";
  c.beginPath();
  for (const [x, y] of [[464, 122], [484, 122], [500, 176], [500, 288], [484, 342], [464, 342]] as const) c.lineTo(x, y);
  c.fill();
  for (const [v, l] of [[6, 0], [2, 1], [1, 2]] as const) for (const e of [-1, 1]) text(c, String(v), 474, cy - e * (92 - l * 27), 16, { align: "center", weight: 500 });
  line(c, [[504, cy], [470, cy - Math.sign(s.climb) * Math.min(92, Math.sqrt(Math.abs(s.climb) / 6000) * 92)]], WHITE, 3.4);
  // Mode line.
  for (const [i, w] of ["FMC SPD", "LNAV", "VNAV PTH"].entries()) text(c, w, 140 + i * 84, 66, 18, { colour: GREEN, align: "center" });
  text(c, "CMD", cx, 105, 21, { colour: GREEN, align: "center" });
  // Heading arc.
  within(c, 86, 398, 272, 110, () => {
    c.save();
    c.translate(cx, 596);
    c.fillStyle = "#3b3f44";
    c.beginPath();
    c.arc(0, 0, 176, 0, 7);
    c.fill();
    for (let a = -45; a <= 45; a += 5) {
      const h = Math.round(s.heading / 5) * 5 + a;
      const r = (h - s.heading) * D;
      const major = ((h % 10) + 10) % 10 === 0;
      line(c, [[Math.sin(r) * 176, -Math.cos(r) * 176], [Math.sin(r) * (major ? 160 : 167), -Math.cos(r) * (major ? 160 : 167)]], WHITE, 2.4);
      if (h % 30 === 0) {
        c.save();
        c.rotate(r);
        text(c, String((((h + 360) % 360) / 10) | 0), 0, -144, 21, { align: "center" });
        c.restore();
      }
    }
    c.restore();
    line(c, [[cx, 419], [cx - 8, 404], [cx + 8, 404], [cx, 419]], WHITE, 2.4);
  });
  text(c, `${Math.round(s.selected.heading)}H`, 118, 494, 21, { colour: MAGENTA });
  text(c, "MAG", 300, 494, 19, { colour: GREEN });
}

function tape(c: Pen, x: number, w: number, value: number, step: number, minor: number, px: number, ticks: "left" | "right", digits: number) {
  const cy = 232;
  c.fillStyle = "#3b3f44";
  c.fillRect(x, 58, w, 348);
  within(c, x, 58, w, 348, () => {
    const from = Math.floor((value - 180 / px) / step) * step;
    for (let v = from; v < value + 180 / px; v += step / 2) {
      const y = cy + (value - v) * px;
      const e = ticks === "right" ? x + w : x;
      const s = ticks === "right" ? -1 : 1;
      line(c, [[e, y], [e + s * 10, y]], WHITE, 2.4);
      if (v % step === 0) text(c, String(v), ticks === "right" ? x + w - 16 : x + w - 6, y, digits > 3 ? 19 : 23, { align: "right", weight: 500 });
    }
  });
  c.fillStyle = "#000000";
  c.strokeStyle = WHITE;
  c.lineWidth = 2.6;
  const [a, b, tip] = ticks === "right" ? [x - 4, x + w - 14, x + w - 3] : [x + 14, x + w + 6, x + 3];
  c.beginPath();
  if (ticks === "right") for (const [px2, py] of [[a, cy - 24], [b, cy - 24], [b, cy - 8], [tip, cy], [b, cy + 8], [b, cy + 24], [a, cy + 24]] as const) c.lineTo(px2, py);
  else for (const [px2, py] of [[b, cy - 24], [a, cy - 24], [a, cy - 8], [tip, cy], [a, cy + 8], [a, cy + 24], [b, cy + 24]] as const) c.lineTo(px2, py);
  c.closePath();
  c.fill();
  c.stroke();
  const shown = digits > 3 ? String(Math.round(value / 20) * 20) : String(Math.round(value));
  text(c, shown, b - 6, cy + 1, digits > 3 ? 25 : 32, { align: "right" });
}

const FIXES: readonly (readonly [string, number, number])[] = [["KELSO", 0.02, 46], ["MARDI", -0.05, 97], ["HARBO", 0.12, 160], ["TENBY", -0.32, 78], ["OSKAR", 0.38, 64], ["LUNNE", 0.3, 128]];

/** Moving map: track up, 160 miles ahead. */
function map(c: Pen, s: FlightState, t: number) {
  const [cx, cy, r] = [256, 440, 344];
  const gone = t * 0.125;
  within(c, 0, 60, 512, 452, () => {
    for (const f of [0.25, 0.5, 0.75]) {
      c.strokeStyle = "#8d9398";
      c.lineWidth = 1.6;
      c.setLineDash([9, 12]);
      c.beginPath();
      c.arc(cx, cy, r * f, Math.PI * 1.08, Math.PI * 1.92);
      c.stroke();
    }
    c.setLineDash([]);
    // Weather well to the left of the track.
    for (const [x, y, k, colour] of [[-150, -190, 46, "#1f8f3a"], [-172, -214, 30, "#1f8f3a"], [-146, -200, 26, "#c9b21e"], [-150, -205, 11, "#c22a1c"], [-96, -262, 26, "#1f8f3a"]] as const)
      for (let i = 0; i < 34; i++) {
        const [a, q] = [i * 2.4, k * Math.sqrt(((i * 7.31) % 10) / 10)];
        c.fillStyle = colour;
        c.fillRect(cx + x + Math.cos(a) * q, cy + y + Math.sin(a) * q + gone * 2.1, 9, 4);
      }
    const at = (off: number, miles: number) => [cx + off * r, cy - ((miles - gone) / 160) * r] as const;
    line(c, [[cx, cy], at(0.02, 46), at(-0.05, 97), at(0.12, 160), at(0.2, 220)], MAGENTA, 3.4);
    for (const [i, [name, off, miles]] of FIXES.entries()) {
      const [x, y] = at(off, miles);
      const colour = i === 0 ? MAGENTA : i < 3 ? WHITE : CYAN;
      line(c, [[x, y - 9], [x + 3, y - 3], [x + 9, y], [x + 3, y + 3], [x, y + 9], [x - 3, y + 3], [x - 9, y], [x - 3, y - 3], [x, y - 9]], colour, 2.2);
      text(c, name, x + 14, y + 10, 18, { colour, weight: 500 });
    }
    const [ax, ay] = [cx + 118, cy - 190 + gone];
    line(c, [[ax, ay - 8], [ax + 8, ay], [ax, ay + 8], [ax - 8, ay], [ax, ay - 8]], WHITE, 2);
    text(c, "+12", ax, ay - 20, 16, { align: "center", weight: 500 });
  });
  c.strokeStyle = WHITE;
  c.lineWidth = 2.4;
  c.beginPath();
  c.arc(cx, cy, r, Math.PI * 1.17, Math.PI * 1.83);
  c.stroke();
  for (let a = -55; a <= 55; a += 5) {
    const h = Math.round(s.heading / 5) * 5 + a;
    const q = (h - s.heading) * D;
    const l = h % 10 === 0 ? 15 : 8;
    line(c, [[cx + Math.sin(q) * r, cy - Math.cos(q) * r], [cx + Math.sin(q) * (r + l), cy - Math.cos(q) * (r + l)]], WHITE, 2.4);
    if (h % 30 === 0) text(c, String((((h + 360) % 360) / 10) | 0), cx + Math.sin(q) * (r + 28), cy - Math.cos(q) * (r + 28), 20, { align: "center" });
  }
  line(c, [[cx, cy], [cx - 13, cy + 32], [cx + 13, cy + 32], [cx, cy]], WHITE, 3);
  box(c, cx - 36, 8, 72, 34);
  text(c, String(Math.round(s.heading)).padStart(3, "0"), cx, 26, 28, { align: "center" });
  text(c, "TRK", cx - 46, 26, 20, { colour: GREEN, align: "right" });
  text(c, "MAG", cx + 46, 26, 20, { colour: GREEN });
  text(c, "GS 459  TAS 452", 10, 24, 18, { weight: 500 });
  text(c, "281/38", 10, 48, 18, { weight: 500 });
  text(c, s.next.name, 502, 22, 21, { align: "right", colour: MAGENTA });
  text(c, clockText(s.clock + s.next.miles * 7.8).slice(0, 5) + "z", 502, 45, 18, { align: "right", weight: 500 });
  text(c, `${Math.max(0, s.next.miles).toFixed(1)} NM`, 502, 67, 18, { align: "right", weight: 500 });
  text(c, "VOR L", 10, 470, 17, { colour: GREEN, weight: 500 });
  text(c, "116.40", 10, 492, 17, { colour: GREEN, weight: 500 });
  text(c, "TFC", 502, 492, 19, { colour: CYAN, align: "right" });
}

/** Engine gauges, fuel and alerts. */
function engines(c: Pen, s: FlightState) {
  text(c, "-54c", 34, 24, 19, { colour: WHITE, weight: 500 });
  text(c, "TAT -21c", 100, 24, 19, { colour: CYAN, weight: 500 });
  text(c, "CRZ", 256, 24, 21, { align: "center", colour: GREEN });
  for (const [row, label] of ["N1", "EGT"].entries())
    for (const e of [0, 1] as const) {
      const [x, y, r] = [88 + e * 172, 118 + row * 146, 58];
      const f = row === 0 ? s.n1[e] / 104 : s.egt[e] / 980;
      const [a0, sweep] = [0, 210 * D];
      c.fillStyle = "#3b3f44";
      c.beginPath();
      c.moveTo(x, y);
      c.arc(x, y, r, a0, a0 + sweep * f);
      c.fill();
      c.strokeStyle = WHITE;
      c.lineWidth = 3;
      c.beginPath();
      c.arc(x, y, r, a0, a0 + sweep);
      c.stroke();
      line(c, [[x, y], [x + Math.cos(a0 + sweep * f) * r, y + Math.sin(a0 + sweep * f) * r]], WHITE, 3.6);
      line(c, [[x + Math.cos(a0 + sweep) * (r - 6), y + Math.sin(a0 + sweep) * (r - 6)], [x + Math.cos(a0 + sweep) * (r + 10), y + Math.sin(a0 + sweep) * (r + 10)]], RED, 4);
      box(c, x - 6, y - 46, 78, 34);
      text(c, row === 0 ? s.n1[e].toFixed(1) : String(Math.round(s.egt[e])), x + 66, y - 28, 27, { align: "right" });
      if (e === 0) text(c, label, x + 86, y + 34, 20, { colour: CYAN, align: "center" });
    }
  for (const [i, f] of (["1", "CTR", "2"] as const).entries()) {
    const [x, y] = [[66, 256, 446][i]!, i === 1 ? 416 : 446];
    c.strokeStyle = WHITE;
    c.lineWidth = 3;
    c.beginPath();
    c.arc(x, y, 38, Math.PI * 0.8, Math.PI * 2.2);
    c.stroke();
    c.strokeStyle = GREEN;
    c.lineWidth = 7;
    c.beginPath();
    c.arc(x, y, 34, Math.PI * 0.8, Math.PI * (0.8 + 1.4 * Math.min(1, s.fuel[i]! / 3.9)) + 0.001);
    c.stroke();
    text(c, s.fuel[i]!.toFixed(2), x, y + 4, 21, { align: "center" });
    text(c, f, x, y - 18, 15, { align: "center", colour: CYAN });
  }
  text(c, "FUEL KG x1000", 256, 486, 17, { align: "center", colour: CYAN, weight: 500 });
  for (const [i, a] of s.alerts.slice(0, 8).entries()) text(c, a.words, 366, 70 + i * 28, 21, { colour: a.level === "warning" ? RED : AMBER, max: 140 });
  line(c, [[352, 44], [352, 356]], "#6d7377", 2);
}

/** Lower centre screen: second engine page. */
function secondary(c: Pen, s: FlightState) {
  for (const [row, [label, l, r]] of ([["N2", s.n1[0] + 5.1, s.n1[1] + 4.8], ["FF", 1.14, 1.13], ["OIL P", 46, 47], ["OIL T", 88, 86], ["OIL Q", 81, 83], ["VIB", 0.6, 0.4]] as const).entries()) {
    const y = 60 + row * 76;
    text(c, label, 256, y, 24, { align: "center", colour: CYAN });
    for (const [e, v] of [l, r].entries()) {
      const x = 110 + e * 292;
      box(c, x - 52, y - 22, 104, 44, "#8d9398");
      text(c, v < 3 ? v.toFixed(2) : v < 92 ? String(Math.round(v)) : v.toFixed(1), x + 42, y + 1, 30, { align: "right" });
    }
  }
}

const clockText = (s: number) => [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v) % 100).padStart(2, "0")).join(":");

/** Page of the flight computer beside the throttles. */
function computer(c: Pen, s: FlightState, w: number, h: number) {
  const mono = "Consolas, 'Courier New', monospace";
  const row = (i: number) => h * (0.08 + i * 0.072);
  text(c, "ACT RTE LEGS     1/3", w / 2, row(0), h * 0.08, { align: "center", font: mono });
  for (const [i, [name, hdg, dist, speed]] of ([["KELSO", 94, s.next.miles, ".780/FL370"], ["MARDI", 91, 51, ".780/FL370"], ["HARBO", 97, 63, ".780/FL370"], ["OSPREY", 102, 84, ".780/FL350"], ["KSV", 88, 41, "250/ 6000"]] as const).entries()) {
    text(c, `${String(hdg).padStart(3, "0")}°     ${dist.toFixed(dist < 50 ? 1 : 0)}NM`, w * 0.04, row(1.35 + i * 2), h * 0.058, { font: mono, weight: 400 });
    text(c, name, w * 0.04, row(2.3 + i * 2), h * 0.082, { font: mono, colour: i ? WHITE : MAGENTA });
    text(c, speed, w * 0.96, row(2.3 + i * 2), h * 0.075, { font: mono, align: "right" });
  }
  text(c, "<RTE DATA", w * 0.04, row(12.3), h * 0.075, { font: mono });
}

const square = (draw: (c: Pen, s: FlightState, t: number) => void) => (c: Pen, w: number, h: number, s: FlightState, t: number) => {
  c.fillStyle = "#020303";
  c.fillRect(0, 0, w, h);
  c.save();
  c.scale(w / 512, h / 512);
  draw(c, s, t);
  c.restore();
};

type Place = readonly [x: number, y: number, z: number, w: number, h: number, rx?: number];
const PANEL_Z = 1.9535;
const FACES: Record<string, { places: readonly Place[]; draw: (c: Pen, w: number, h: number, s: FlightState, t: number) => void; rate: number; lit?: number; pxPerM?: number }> = {
  "Primary display": { places: [[-0.534, 0.644, PANEL_Z + 0.001, 0.173, 0.173], [0.49, 0.643, PANEL_Z, 0.173, 0.173]], draw: square(primary), rate: 15, pxPerM: 4400 },
  "Map display": { places: [[-0.324, 0.643, PANEL_Z, 0.171, 0.171], [0.277, 0.643, PANEL_Z, 0.173, 0.173]], draw: square(map), rate: 4, pxPerM: 4400 },
  "Engine display": { places: [[0.003, 0.643, PANEL_Z, 0.173, 0.173]], draw: square(engines), rate: 4, pxPerM: 4400 },
  "Standby horizon": { places: [[-0.162, 0.688, 1.957, 0.064, 0.065]], draw: square(primary), rate: 8, pxPerM: 5200 },
  "Lower display": { places: [[-0.002, 0.494, 2.0465, 0.176, 0.178, -1.12]], draw: square(secondary), rate: 2, pxPerM: 3600 },
  "Flight computer": { places: [[-0.184, 0.5165, 1.9995, 0.112, 0.084, -1.12], [0.179, 0.5165, 1.9995, 0.112, 0.084, -1.12]], draw: (c, w, h, s) => {
    c.fillStyle = "#04120f";
    c.fillRect(0, 0, w, h);
    computer(c, s, w, h);
  }, rate: 1, pxPerM: 5600 },
};

/** Glareshield counters: [x, width in digits, value]. */
const COUNTERS: readonly (readonly [number, (s: FlightState) => string])[] = [
  [-0.197, (s) => String(Math.round(s.selected.heading)).padStart(3, "0")],
  [-0.109, (s) => (s.selected.speed < 1 ? s.selected.speed.toFixed(2).slice(1) : String(Math.round(s.selected.speed)))],
  [-0.037, (s) => String(Math.round(s.selected.heading)).padStart(3, "0")],
  [0.029, (s) => String(s.selected.altitude)],
  [0.079, (s) => (s.selected.climb ? String(s.selected.climb) : "")],
  [0.193, (s) => String(Math.round(s.selected.heading)).padStart(3, "0")],
];

/** Every live face of the flight deck. `state` may be swapped by a film for its own flight. */
export function displays(state: (t: number) => FlightState = cruise, lit = 1) {
  const group = new THREE.Group();
  group.name = "Displays";
  const updates: ((t: number) => void)[] = [];
  for (const [name, f] of Object.entries(FACES))
    for (const [x, y, z, w, h, rx] of f.places) {
      const s = screen(w, h, (c, pw, ph, t) => f.draw(c, pw, ph, state(t), t), { x, y, z, rx }, { lit: 0.95 * lit, pxPerM: f.pxPerM, key: (t) => Math.floor(t * f.rate) });
      s.mesh.name = name;
      group.add(s.mesh);
      updates.push(s.update);
    }
  for (const [x, value] of COUNTERS) {
    const s = screen(0.039, 0.0125, (c, w, h, t) => {
      c.fillStyle = "#050403";
      c.fillRect(0, 0, w, h);
      text(c, value(state(t)), w * 0.94, h * 0.54, h * 0.94, { align: "right", colour: "#fff4e2", font: "Consolas, monospace" });
    }, { x, y: 0.957, z: 1.9985 }, { lit: 1.2 * lit, pxPerM: 6000, key: (t) => Math.floor(t * 2) });
    group.add(s.mesh);
    updates.push(s.update);
  }
  return { group, update: (t: number) => updates.forEach((u) => u(t)) };
}
