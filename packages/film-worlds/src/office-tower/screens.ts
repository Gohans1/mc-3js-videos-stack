import { drawStamp } from "film-stage/canvas";

import { asWritten, ramp, type Say } from "./kit";
import { COPY, MAIL_BEATS, PLUG } from "./story-plan";
import { worldUrl } from "./url";

type Ctx = CanvasRenderingContext2D;
export type Avatars = Record<string, CanvasImageSource>;
export const PEOPLE = ["OWEN HARTLEY", "CLARA VOSS", "DEREK HALE", "YUNA PARK", "LEO BRANDT"];
export const SCREEN = { w: 1600, h: 1040 };
const SANS = "Arial, Helvetica, sans-serif";

const text = (c: Ctx, s: string, x: number, y: number, size: number, color = "#202124", weight = "400", align: CanvasTextAlign = "left") => {
  c.font = `${weight} ${size}px ${SANS}`;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  c.fillText(s, x, y);
};

const round = (c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, line = 2) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = line;
    c.stroke();
  }
};

export function mailMark(c: Ctx, x: number, y: number, w: number) {
  const h = w * 0.75;
  round(c, x, y - h * 0.08, w, h * 1.16, w * 0.22, "#127a76");
  c.strokeStyle = "#ffffff";
  c.lineWidth = w * 0.09;
  c.lineJoin = "round";
  c.strokeRect(x + w * 0.2, y + h * 0.22, w * 0.6, h * 0.56);
  c.beginPath();
  c.moveTo(x + w * 0.2, y + h * 0.24);
  c.lineTo(x + w * 0.5, y + h * 0.54);
  c.lineTo(x + w * 0.8, y + h * 0.24);
  c.stroke();
}

export function avatar(c: Ctx, face: CanvasImageSource | undefined, cx: number, cy: number, r: number) {
  c.save();
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fillStyle = "#aebfd0";
  c.fill();
  c.clip();
  if (face) c.drawImage(face, cx - r, cy - r, r * 2, r * 2);
  c.restore();
}

function cursor(c: Ctx, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.scale(2.1, 2.1);
  c.beginPath();
  for (const [px, py] of [[0, 0], [0, 17], [4, 13.4], [6.6, 19.4], [9.4, 18.2], [6.8, 12.4], [12, 12]]) c.lineTo(px!, py!);
  c.closePath();
  c.fillStyle = "#17181a";
  c.strokeStyle = "#f4f4f4";
  c.lineWidth = 1.3;
  c.fill();
  c.stroke();
  c.restore();
}

const LETTER = { from: "People Team", subject: "Job Cuts List", to: "to Managers only", list: "Last day is Monday for:", sent: "6:07 PM" };

const INBOX: [string, string, string][] = [
  ["Help Desk", "Printer on floor 3 is fixed", "8:41 AM"],
  ["Nina Alvarez", "Coffee after the stand-up?", "10:26 AM"],
  ["Calendar", "Quarterly review: Thursday 10:00", "12:15 PM"],
  ["Benefits", "Open enrollment ends Friday", "2:08 PM"],
  ["Building", "Parking garage closed this weekend", "3:33 PM"],
  ["Ravi Shah", "Re: login bug fix", "4:51 PM"],
];

export const MAIL = { card: 1.1, click: 2.05, open: 2.15, names: [2.95, 3.2, 3.45, 3.65, 3.9], pick: [MAIL_BEATS.pick - 0.1, MAIL_BEATS.pick + 0.25] as const };

const CURSOR: [number, number, number][] = [
  [0, 640, 330],
  [1.15, 820, 560],
  [1.95, 1140, 840],
  [2.5, 1180, 820],
  [3.7, 1180, 800],
  [4.3, 190, 528],
  [4.75, 470, 540],
  [60, 470, 540],
];

function cursorAt(t: number): [number, number] {
  let i = 0;
  while (i + 2 < CURSOR.length && CURSOR[i + 1]![0] <= t) i++;
  const [ta, xa, ya] = CURSOR[i]!;
  const [tb, xb, yb] = CURSOR[i + 1]!;
  const u = ramp(t, ta, tb);
  return [xa + (xb - xa) * u, ya + (yb - ya) * u];
}

export function mailKey(t: number) {
  const [x, y] = cursorAt(t);
  const anim = Math.round(ramp(t, MAIL.card, MAIL.card + 0.22) * 30);
  const n = MAIL.names.map((at) => Math.round(ramp(t, at, at + 0.16) * 12)).join(".");
  return `mail ${x.toFixed(0)},${y.toFixed(0)} ${anim} ${t >= MAIL.open} ${n} ${Math.round(ramp(t, ...MAIL.pick) * 40)}`;
}

export function paintMail(c: Ctx, t: number, faces: Avatars, say: Say = asWritten) {
  const { w, h } = SCREEN;
  c.fillStyle = "#eef0f2";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#fbfbfb";
  c.fillRect(0, 118, w, h - 118);
  c.strokeStyle = "#3c4043";
  c.lineWidth = 5;
  for (const y of [48, 62, 76]) {
    c.beginPath();
    c.moveTo(38, y);
    c.lineTo(76, y);
    c.stroke();
  }
  mailMark(c, 104, 38, 62);
  text(c, "Mail", 180, 78, 46, "#4d5156");
  round(c, 400, 26, 900, 70, 35, "#e3e7ea");
  text(c, "Search mail", 470, 74, 36, "#5f6368");
  c.beginPath();
  c.arc(436, 58, 12, 0, 7);
  c.moveTo(445, 67);
  c.lineTo(454, 77);
  c.strokeStyle = "#5f6368";
  c.lineWidth = 4;
  c.stroke();
  c.beginPath();
  c.arc(1520, 60, 32, 0, 7);
  c.fillStyle = "#1a73e8";
  c.fill();
  text(c, "O", 1520, 74, 40, "#ffffff", "700", "center");

  if (t < MAIL.open) {
    text(c, "Inbox", 70, 196, 46, "#202124", "700");
    INBOX.forEach(([from, subject, when], i) => {
      const y = 290 + i * 118;
      c.strokeStyle = "#dfe1e4";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(40, y + 46);
      c.lineTo(w - 40, y + 46);
      c.stroke();
      c.strokeRect(52, y - 26, 26, 26);
      text(c, from, 120, y, 38, "#202124", "600");
      text(c, subject, 470, y, 38, "#3c4043");
      text(c, when, 1530, y, 32, "#6b7075", "400", "right");
    });
    const u = ramp(t, MAIL.card, MAIL.card + 0.22);
    if (u > 0) {
      const x = 780;
      const y = 776 + (1 - u) * 300;
      c.save();
      c.shadowColor = "rgba(0,0,0,0.3)";
      c.shadowBlur = 36;
      c.shadowOffsetY = 10;
      round(c, x, y, 760, 222, 22, "#ffffff");
      c.restore();
      mailMark(c, x + 34, y + 40, 66);
      text(c, LETTER.from, x + 128, y + 62, 36, "#202124", "700");
      text(c, "now", x + 720, y + 60, 28, "#6b7075", "400", "right");
      text(c, LETTER.subject, x + 128, y + 128, 56, "#17181a", "700");
      text(c, "Confidential: do not forward", x + 128, y + 182, 32, "#6b7075");
    }
  } else {
    text(c, LETTER.subject, 60, 238, 88, "#17181a", "700");
    round(c, 760, 178, 110, 48, 8, "#e4e6e8");
    text(c, "Inbox", 815, 213, 30, "#5f6368", "400", "center");
    c.beginPath();
    c.arc(100, 322, 38, 0, 7);
    c.fillStyle = "#d93025";
    c.fill();
    text(c, "PT", 100, 336, 36, "#fff", "700", "center");
    text(c, LETTER.from, 160, 318, 40, "#202124", "700");
    text(c, LETTER.to, 160, 356, 28, "#6b7075");
    text(c, LETTER.sent, 1530, 318, 34, "#6b7075", "400", "right");
    text(c, LETTER.list, 62, 430, 40, "#202124");
    PEOPLE.forEach((name, i) => {
      const at = MAIL.names[i]!;
      const u = ramp(t, at, at + 0.16);
      if (u <= 0) return;
      const y = 516 + i * 112;
      c.save();
      c.globalAlpha = u;
      c.translate((1 - u) * -30, 0);
      if (i === 0) {
        const pick = ramp(t, ...MAIL.pick);
        if (pick > 0) {
          c.fillStyle = "#a9cbfb";
          c.fillRect(176, y - 46, 500 * pick, 86);
        }
      }
      avatar(c, faces[name], 112, y - 4, 48);
      text(c, say(name), 186, y + 18, 66, "#17181a", "700");
      c.restore();
    });
  }
  cursor(c, ...cursorAt(t));
}

const FILES: [number, string][] = [
  [COPY.code, "core_repo/"],
  [COPY.customers, "clients_2026.csv"],
];
const SMALL = [
  "plans_2027.pdf", "secrets.env", "vendor_deals.zip", "sync_engine.rs", "salaries.db", "accounts.sql",
  "deploy.sh", "brand_kit.fig", "resellers.csv", "routes.json", "patent_notes.docx", "price_sheet.xlsx",
  "pilot_users.csv", "servers.yaml", "investor_deck.pptx", "crash_logs.zip", "signing_key.pem", "video_codec.c",
];
const TOTAL = 37904;

function copied(t: number) {
  const keys: [number, number][] = [[PLUG.in + 0.2, 0], [COPY.code, 0.06], [COPY.customers, 0.2], [COPY.everything, 0.36], [COPY.done, 1]];
  for (let i = keys.length - 2; i >= 0; i--) {
    const [ta, a] = keys[i]!;
    const [tb, b] = keys[i + 1]!;
    if (t >= ta) return a + (b - a) * Math.min(1, (t - ta) / (tb - ta));
  }
  return 0;
}

export const copyKey = (t: number) => `copy ${Math.round(t * 30)}`;

export function paintCopy(c: Ctx, t: number) {
  const { w, h } = SCREEN;
  c.fillStyle = "#1d2942";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#2a3a5c";
  c.fillRect(0, 0, w, 104);
  text(c, "Files", 46, 70, 46, "#eaf0fa", "700");
  text(c, "Fri 6:12 PM", w - 46, 68, 38, "#c3cfe4", "400", "right");
  const p = copied(t);
  const done = t >= COPY.done;
  text(c, done ? "Saved to Drive E:" : "Saving to Drive E:", 62, 218, 86, "#f3f6fc", "700");
  round(c, 62, 262, w - 124, 96, 26, "#3a4e78");
  if (p > 0.01) round(c, 62, 262, (w - 124) * p, 96, 26, "#9be3a2");
  text(c, `${Math.floor(TOTAL * p).toLocaleString("en-US")} of ${TOTAL.toLocaleString("en-US")} files`, 66, 428, 48, "#dbe4f4");
  text(c, `${Math.round(p * 100)}%`, w - 66, 430, 60, "#9be3a2", "700", "right");
  const rows: [string, boolean, boolean][] = FILES.filter(([at]) => t >= at).map(([, f], i) => [f, true, t >= (FILES[i + 1]?.[0] ?? COPY.everything)]);
  const stream = Math.max(0, (Math.min(t, COPY.done) - COPY.everything) * 14);
  for (let i = 0; i < Math.floor(stream); i++) rows.push([SMALL[i % SMALL.length]!, false, true]);
  const big = rows.filter((r) => r[1]).length;
  const heights = rows.map((r) => (r[1] ? 140 : 70));
  const full = heights.reduce((a, b) => a + b, 0);
  let y = 474 - Math.max(0, full + (stream % 1) * 70 - 540);
  c.save();
  c.beginPath();
  c.rect(0, 462, w, h - 462);
  c.clip();
  rows.forEach(([name, hero, finished], i) => {
    const rh = heights[i]!;
    if (y + rh > 440 && y < h) {
      if (hero) {
        round(c, 62, y, w - 124, 122, 18, "#24365a", "#9be3a2", 5);
        round(c, 96, y + 32, 64, 56, 10, i === 0 ? "#f0c96e" : "#3fa565");
        text(c, name, 196, y + 84, 64, "#f3f6fc", "700");
        if (finished) tick(c, w - 170, y + 58, 1.5);
        else text(c, "…", w - 120, y + 80, 64, "#9be3a2", "700", "right");
      } else {
        round(c, 96, y + 14, 34, 42, 5, "#8ea6d0");
        text(c, name, 160, y + 50, 44, "#cfdaee");
        tick(c, w - 150, y + 34, 0.8);
      }
    }
    y += rh;
  });
  c.restore();
  if (big === 0) text(c, "Preparing files…", 66, 540, 46, "#93a6c8");
}

function tick(c: Ctx, x: number, y: number, s: number) {
  c.strokeStyle = "#9be3a2";
  c.lineWidth = 9 * s;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(x - 18 * s, y);
  c.lineTo(x - 4 * s, y + 16 * s);
  c.lineTo(x + 24 * s, y - 18 * s);
  c.stroke();
}

const title = (s: string) => s.toLowerCase().replace(/(^|\s)\w/g, (m) => m.toUpperCase());
const firstAndLast = (name: string) => {
  const [first = "", ...rest] = name.split(" ");
  return [first, rest.join(" ")] as const;
};

export const paintSheet = (hero: string, faces: Avatars, say: Say = asWritten) => (c: Ctx, w: number, h: number) => {
  const u = w / 210;
  c.fillStyle = "#f0efea";
  c.fillRect(0, 0, w, h);
  mailMark(c, 14 * u, 12 * u, 13 * u);
  text(c, "Mail", 31 * u, 21.5 * u, 11 * u, "#5f6368");
  text(c, "Job Cuts", 14 * u, 48 * u, 23 * u, "#17181a", "700");
  text(c, "List", 14 * u, 71 * u, 23 * u, "#17181a", "700");
  text(c, LETTER.from, 14 * u, 86 * u, 9.5 * u, "#202124", "700");
  text(c, LETTER.to, 14 * u, 96 * u, 8 * u, "#7b8086");
  text(c, LETTER.list, 14 * u, 112 * u, 10.5 * u, "#202124");
  avatar(c, faces[hero], 48 * u, 148 * u, 30 * u);
  const [first, last] = firstAndLast(say(hero));
  text(c, first, 14 * u, 203 * u, 25 * u, "#17181a", "700");
  text(c, last, 14 * u, 227 * u, 25 * u, "#17181a", "700");
  PEOPLE.filter((p) => p !== hero).forEach((p, i) => text(c, title(say(p)), 14 * u, (243 + i * 12.6) * u, 10.5 * u, "#54585d"));
};

const INK = "#0a0a0b";
export const PAPER_WHITE = 1.35;
export const BUBBLE_FONT = `"Lilita One", ${SANS}`;
export const loadBubbleFont = async () => {
  document.fonts.add(await new FontFace("Lilita One", `url(${worldUrl("fonts/LilitaOne-Regular.ttf")})`).load());
};

export const paintSpeech = (lines: string[], tailX: number, tailTipX: number) => (c: Ctx, w: number, h: number) => {
  c.clearRect(0, 0, w, h);
  const bh = h * 0.6;
  c.fillStyle = "#f2f2f0";
  c.beginPath();
  c.roundRect(4, 4, w - 8, bh, bh * 0.28);
  c.fill();
  c.beginPath();
  c.moveTo(w * (tailX - 0.06), bh - 4);
  c.lineTo(w * tailTipX, h - 4);
  c.lineTo(w * (tailX + 0.06), bh - 4);
  c.fill();
  const size = (bh / (lines.length + 0.7)) * 0.92;
  c.font = `400 ${size}px ${BUBBLE_FONT}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = INK;
  lines.forEach((line, i) => c.fillText(line, w / 2, bh / 2 + (i - (lines.length - 1) / 2) * size * 1.12 + 4, w * 0.88));
};

export const paintThought = (stamp: "REJECTED" | "HIRED", faces: Avatars, say: Say = asWritten) => (c: Ctx, w: number, h: number) => {
  c.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h * 0.42;
  const rx = w * 0.4;
  const ry = h * 0.32;
  const n = 11;
  const puffs = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + 0.2;
    return [cx + Math.cos(a) * rx * 0.84, cy + Math.sin(a) * ry * 0.82, w * 0.135] as const;
  });
  for (const [grow, fill] of [[w * 0.011, INK], [0, "#f4f4f1"]] as const) {
    c.fillStyle = fill;
    c.beginPath();
    c.ellipse(cx, cy, rx * 0.9 + grow, ry * 0.9 + grow, 0, 0, 7);
    c.fill();
    for (const [x, y, r] of puffs) {
      c.beginPath();
      c.arc(x, y, r + grow, 0, 7);
      c.fill();
    }
    for (const [x, y, r] of [[w * 0.5, h * 0.875, w * 0.042], [w * 0.48, h * 0.955, w * 0.026]]) {
      c.beginPath();
      c.arc(x!, y!, r! + grow, 0, 7);
      c.fill();
    }
  }
  const pw = w * 0.4;
  const ph = h * 0.52;
  const px = cx - pw / 2;
  const py = cy - ph / 2;
  c.save();
  c.shadowColor = "rgba(0,0,0,0.25)";
  c.shadowBlur = w * 0.02;
  round(c, px, py, pw, ph, 8, "#ffffff", "#c5ccd3", 3);
  c.restore();
  avatar(c, faces["OWEN HARTLEY"], px + pw * 0.24, py + ph * 0.2, pw * 0.17);
  const [first, last] = firstAndLast(title(say("OWEN HARTLEY")));
  text(c, first, px + pw * 0.47, py + ph * 0.18, pw * 0.15, INK, "700");
  text(c, last, px + pw * 0.47, py + ph * 0.31, pw * 0.15, INK, "700");
  c.fillStyle = "#d3d8dd";
  for (let i = 0; i < 7; i++) c.fillRect(px + pw * 0.1, py + ph * (0.46 + i * 0.072), pw * (i % 3 === 2 ? 0.5 : 0.8), ph * 0.025);
  drawStamp(c, stamp, cx, cy + ph * 0.06, {
    shape: "rect",
    color: stamp === "HIRED" ? "#1f9d4c" : "#d2231f",
    angleRad: 0.17,
    width: w * (stamp === "HIRED" ? 0.46 : 0.6),
    height: w * 0.135,
    font: `900 ${Math.round(w * 0.1)}px ${SANS}`,
  });
};

export const paintCard = (c: Ctx, w: number, h: number) => {
  c.clearRect(0, 0, w, h);
  round(c, 4, 4, w - 8, h - 8, h * 0.2, "#f3f4f4");
  mailMark(c, h * 0.22, h * 0.26, h * 0.46);
  text(c, LETTER.from, h * 0.84, h * 0.42, h * 0.18, "#3c4043");
  text(c, LETTER.subject, h * 0.84, h * 0.75, h * 0.265, INK, "700");
  c.beginPath();
  c.arc(w - h * 0.24, h * 0.26, h * 0.1, 0, 7);
  c.fillStyle = "#e5342b";
  c.fill();
};
