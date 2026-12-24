import type { Draw } from "../signs";
import { text } from "../signs";
import { worldUrl } from "../url";

type Pen = CanvasRenderingContext2D;

/** Security camera pictures: stills of this world's own areas, kept in cctv/<name>.jpg at 16:9. */
export type Feed = { name: string; label: string; image: HTMLImageElement };

export async function loadFeeds(list: readonly (readonly [name: string, label: string])[]): Promise<Feed[]> {
  return Promise.all(
    list.map(async ([name, label]) => {
      const image = new Image();
      image.src = worldUrl(`cctv/${name}.jpg`);
      await image.decode();
      return { name, label, image };
    }),
  );
}

const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
/** Clock on every screen at film time t, starting at `start` seconds after midnight. */
export const clock = (t: number, start = 14 * 3600 + 12 * 60) => {
  const s = Math.floor(start + t);
  return `${two((s / 3600) % 24)}:${two((s / 60) % 60)}:${two(s % 60)}`;
};

/** One camera picture with its caption and running time. */
export function feedPicture(c: Pen, feed: Feed, x: number, y: number, w: number, h: number, t: number) {
  c.drawImage(feed.image, x, y, w, h);
  c.fillStyle = "rgba(0,0,0,0.5)";
  c.fillRect(x, y, w, h * 0.085);
  text(c, feed.label, x + w * 0.02, y + h * 0.045, h * 0.055, { weight: 500, font: "Consolas, monospace" });
  text(c, `24-05 ${clock(t)}`, x + w * 0.98, y + h * 0.045, h * 0.055, { weight: 500, align: "right", font: "Consolas, monospace" });
}

/** A grid of camera pictures, for a guard's monitor. */
export function feedGrid(c: Pen, w: number, h: number, feeds: readonly Feed[], columns: number, t: number) {
  c.fillStyle = "#07090b";
  c.fillRect(0, 0, w, h);
  const rows = Math.ceil(feeds.length / columns);
  const [cw, ch] = [w / columns, h / rows];
  for (const [i, f] of feeds.entries()) feedPicture(c, f, (i % columns) * cw + 2, Math.floor(i / columns) * ch + 2, cw - 4, ch - 4, t);
}

const COAST = [[0, 0.62], [0.08, 0.6], [0.14, 0.66], [0.21, 0.63], [0.27, 0.54], [0.33, 0.56], [0.38, 0.48], [0.44, 0.45], [0.47, 0.36], [0.54, 0.33], [0.58, 0.38], [0.66, 0.31], [0.72, 0.22], [0.79, 0.24], [0.86, 0.15], [0.93, 0.17], [1, 0.08]] as const;
const TRACKS = [
  { id: "NW 0412", from: [0.1, 0.9], to: [0.93, 0.32], at: 0.3, alt: "FL350" },
  { id: "HV 118", from: [0.05, 0.35], to: [0.8, 0.95], at: 0.55, alt: "FL280" },
  { id: "KS 2207", from: [0.95, 0.75], to: [0.2, 0.2], at: 0.42, alt: "FL390" },
  { id: "NW 0933", from: [0.52, 0.02], to: [0.46, 0.98], at: 0.7, alt: "FL210" },
  { id: "CG 55", from: [0.02, 0.72], to: [0.66, 0.05], at: 0.25, alt: "FL120" },
  { id: "HV 640", from: [0.88, 0.96], to: [0.35, 0.1], at: 0.8, alt: "FL340" },
] as const;

/** Air picture: coast, ranges, routes and flights that move with t; the first flight is the one under watch. */
export function airMap(c: Pen, w: number, h: number, t: number, watch = true) {
  c.fillStyle = "#04121d";
  c.fillRect(0, 0, w, h);
  c.beginPath();
  c.moveTo(0, 0);
  for (const [x, y] of COAST) c.lineTo(x * w, y * h);
  c.lineTo(w, 0);
  c.fillStyle = "#0d2a2e";
  c.fill();
  c.strokeStyle = "#2f7f86";
  c.lineWidth = h * 0.0035;
  c.stroke();
  c.lineWidth = h * 0.0015;
  c.strokeStyle = "rgba(80,150,170,0.28)";
  for (let i = 1; i < 12; i++) {
    c.strokeRect((i * w) / 12, -2, 0.1, h + 4);
    if (i < 8) c.strokeRect(-2, (i * h) / 8, w + 4, 0.1);
  }
  for (const r of [0.18, 0.36, 0.54]) {
    c.beginPath();
    c.arc(w * 0.47, h * 0.37, r * h, 0, 7);
    c.stroke();
  }
  for (const [x, y, name] of [[0.47, 0.37, "HVN"], [0.79, 0.25, "KSV"], [0.21, 0.6, "CLD"], [0.64, 0.12, "ORM"]] as const) {
    c.strokeStyle = "#7fc4cc";
    c.lineWidth = h * 0.003;
    c.strokeRect(x * w - h * 0.008, y * h - h * 0.008, h * 0.016, h * 0.016);
    text(c, name, x * w + h * 0.016, y * h, h * 0.022, { colour: "#7fc4cc", weight: 500 });
  }
  for (const [i, f] of TRACKS.entries()) {
    const at = Math.min(1, f.at + t * 0.0012);
    const [dx, dy] = [(f.to[0] - f.from[0]) * w, (f.to[1] - f.from[1]) * h];
    const [x, y] = [f.from[0] * w + dx * at, f.from[1] * h + dy * at];
    const hot = watch && i === 0;
    const colour = hot ? "#ff5a3c" : "#e9e3a0";
    c.strokeStyle = hot ? "rgba(255,90,60,0.7)" : "rgba(233,227,160,0.3)";
    c.lineWidth = h * (hot ? 0.004 : 0.002);
    c.setLineDash([h * 0.012, h * 0.01]);
    c.beginPath();
    c.moveTo(f.from[0] * w, f.from[1] * h);
    c.lineTo(x, y);
    c.stroke();
    c.setLineDash([]);
    if (hot) {
      c.beginPath();
      c.arc(x, y, h * (0.03 + 0.012 * ((t * 0.8) % 1)), 0, 7);
      c.stroke();
    }
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(dy, dx) + Math.PI / 2);
    c.fillStyle = colour;
    const s = h * 0.017;
    c.beginPath();
    for (const [px, py] of [[0, -1], [0.16, -0.5], [1, 0.25], [1, 0.42], [0.16, 0.2], [0.12, 0.7], [0.4, 0.95], [-0.4, 0.95], [-0.12, 0.7], [-0.16, 0.2], [-1, 0.42], [-1, 0.25], [-0.16, -0.5]] as const) c.lineTo(px * s, py * s);
    c.fill();
    c.restore();
    text(c, f.id, x + h * 0.028, y - h * 0.016, h * 0.022, { colour });
    text(c, `${f.alt}  ${430 + i * 9}`, x + h * 0.028, y + h * 0.01, h * 0.018, { colour, weight: 400 });
  }
  text(c, "AIR PICTURE   Halven sector", w * 0.012, h * 0.03, h * 0.026, { colour: "#a9d6dc", weight: 500 });
  text(c, clock(t), w * 0.988, h * 0.03, h * 0.026, { colour: "#a9d6dc", weight: 500, align: "right", font: "Consolas, monospace" });
}

/** Watch list with one line picked out. */
export const watchList: Draw = (c, w, h) => {
  c.fillStyle = "#0b141b";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#17324a";
  c.fillRect(0, 0, w, h * 0.11);
  text(c, "OPEN CASES", w * 0.03, h * 0.058, h * 0.055);
  text(c, "14 active", w * 0.97, h * 0.058, h * 0.042, { align: "right", weight: 400 });
  const rows = [["24/117", "Missing bags, hall 2", "HVN", "High"], ["24/112", "Cargo cage access", "HVN", "High"], ["24/109", "Badge used twice", "KSV", "Medium"], ["24/104", "Unattended case", "CLD", "Closed"], ["24/098", "Seal number mismatch", "HVN", "Medium"], ["24/091", "Lost radio", "ORM", "Low"], ["24/088", "Fence alarm, gate 4", "KSV", "Closed"], ["24/083", "Staff door left open", "HVN", "Low"], ["24/080", "Late load sheet", "CLD", "Closed"]];
  for (const [i, r] of rows.entries()) {
    const y = h * (0.13 + i * 0.095);
    c.fillStyle = i === 0 ? "#26445f" : i % 2 ? "#0f1b24" : "#0b141b";
    c.fillRect(0, y, w, h * 0.092);
    for (const [j, x] of [0.03, 0.17, 0.66, 0.8].entries()) text(c, r[j]!, w * x, y + h * 0.047, h * 0.042, { weight: j ? 400 : 600, colour: j === 3 ? { High: "#ff6a4a", Medium: "#f0bf4a", Low: "#86c08a", Closed: "#7f8a92" }[r[3]!]! : "#d5dde2" });
  }
};

/** Bar and line figures, seen from behind an operator. */
export const figures: Draw = (c, w, h) => {
  c.fillStyle = "#0c1218";
  c.fillRect(0, 0, w, h);
  text(c, "Bags handled per hour", w * 0.04, h * 0.07, h * 0.05, { weight: 500 });
  for (let i = 0; i < 24; i++) {
    const v = 0.28 + 0.4 * Math.exp(-(((i - 7) / 3) ** 2)) + 0.45 * Math.exp(-(((i - 17) / 3.5) ** 2));
    c.fillStyle = i === 14 ? "#ff8a4a" : "#3a86b8";
    c.fillRect(w * (0.06 + i * 0.037), h * (0.62 - v * 0.55), w * 0.026, h * v * 0.55);
  }
  c.strokeStyle = "#7fd0a8";
  c.lineWidth = h * 0.006;
  c.beginPath();
  for (let i = 0; i < 60; i++) c.lineTo(w * (0.06 + i * 0.015), h * (0.84 - 0.06 * Math.sin(i * 0.3) - 0.04 * Math.sin(i * 0.83)));
  c.stroke();
  for (let i = 0; i < 3; i++) text(c, ["Delayed 12", "Held 3", "Missing 7"][i]!, w * (0.06 + i * 0.32), h * 0.95, h * 0.042, { weight: 400, colour: "#b9c6ce" });
};

/** A written report page on screen. */
export const document: Draw = (c, w, h) => {
  c.fillStyle = "#3b4046";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#e9ecee";
  c.fillRect(0, 0, w, h * 0.09);
  c.fillStyle = "#fbfbf8";
  c.fillRect(w * 0.24, h * 0.13, w * 0.52, h * 0.87);
  text(c, "Report 24/117", w * 0.28, h * 0.2, h * 0.04, { colour: "#1b1e21" });
  c.fillStyle = "#6a6e72";
  for (let i = 0; i < 24; i++) if (i % 7 !== 6) c.fillRect(w * 0.28, h * (0.26 + i * 0.03), w * (i % 7 === 5 ? 0.24 : 0.43), h * 0.009);
};
