import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { drawnKey, idPhoto } from "../prints";
import { text } from "../signs";

const photo = (file: string, wide = false) =>
  drawnKey(`photo_${file.replace(/\W/g, "-")}`, {
    w: wide ? 0.15 : 0.1,
    h: wide ? 0.1 : 0.13,
    pxPerM: 3200,
    roughness: 0.25,
    pictures: [file],
    draw(c, w, h, [picture]) {
      idPhoto(c, picture!, 0, 0, w, h);
      c.strokeStyle = "#f2f0ea";
      c.lineWidth = w * 0.07;
      c.strokeRect(0, 0, w, h);
    },
  });

const PEOPLE = ["handler", "loader", "sorter", "driver", "clerk"].map((role) => photo(`faces/${role}.jpg`));
const PLACES = ["baggage", "hold", "cargo", "apron"].map((name) => photo(`cctv/${name}.jpg`, true));

const MAP = drawnKey("case_map", {
  w: 0.62,
  h: 0.46,
  pxPerM: 1800,
  roughness: 0.8,
  draw(c, w, h) {
    const path = (points: readonly (readonly [number, number])[], inland = false) => {
      c.beginPath();
      for (const [i, [x, y]] of points.entries()) {
        const [px, py] = points[Math.max(0, i - 1)]!;
        if (i === 0) c.moveTo(x * w, y * h);
        else c.quadraticCurveTo(px * w, py * h, ((px + x) / 2) * w, ((py + y) / 2) * h);
      }
      const [x, y] = points.at(-1)!;
      c.lineTo(x * w, y * h);
      if (!inland) return;
      c.lineTo(w, 0);
      c.lineTo(0, 0);
      c.closePath();
    };
    const road = (points: readonly (readonly [number, number])[], width: number, colour: string, casing: string) => {
      for (const [style, extra] of [[casing, 0.003], [colour, 0]] as const) {
        c.strokeStyle = style;
        c.lineWidth = h * (width + extra);
        path(points);
        c.stroke();
      }
    };
    const shore = [[0, 0.74], [0.08, 0.73], [0.15, 0.68], [0.24, 0.7], [0.31, 0.77], [0.4, 0.79], [0.47, 0.74], [0.55, 0.75], [0.63, 0.82], [0.74, 0.8], [0.83, 0.85], [0.92, 0.84], [1, 0.88]] as const;
    c.fillStyle = "#a9cbd6";
    c.fillRect(0, 0, w, h);
    c.save();
    path(shore, true);
    c.fillStyle = "#efeadd";
    c.fill();
    c.clip();
    const random = mulberry32(8);
    c.lineCap = "round";
    for (const [cx, cy, turn, cols, rows] of [[0.22, 0.42, 0.12, 15, 13], [0.46, 0.62, -0.18, 10, 7], [0.3, 0.12, 0.02, 17, 8], [0.88, 0.62, 0.3, 9, 9], [0.9, 0.12, -0.08, 9, 8]] as const) {
      c.save();
      c.translate(cx * w, cy * h);
      c.rotate(turn);
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        if (random() < 0.1) continue;
        const [bw, bh] = [w * 0.0205, h * 0.034];
        c.fillStyle = random() < 0.07 ? "#c6d7a8" : ["#ddd6c4", "#d8d0bd", "#e2dccb"][Math.floor(random() * 3)]!;
        c.fillRect((i - cols / 2) * bw * 1.18, (j - rows / 2) * bh * 1.16, bw * (random() < 0.12 ? 2.1 : 1), bh);
      }
      c.restore();
    }
    c.fillStyle = "#c3d6a3";
    for (const [x, y, rx, ry] of [[0.13, 0.27, 0.05, 0.045], [0.4, 0.43, 0.035, 0.05], [0.75, 0.68, 0.06, 0.04], [0.52, 0.06, 0.06, 0.05]] as const) {
      c.beginPath();
      c.ellipse(x * w, y * h, rx * w, ry * h, 0.3, 0, 7);
      c.fill();
    }
    c.fillStyle = "#d5d2cc";
    c.fillRect(w * 0.55, h * 0.24, w * 0.25, h * 0.2);
    c.fillStyle = "#a7a6a4";
    c.fillRect(w * 0.565, h * 0.275, w * 0.22, h * 0.013);
    c.fillRect(w * 0.6, h * 0.325, w * 0.13, h * 0.007);
    for (const x of [0.6, 0.66, 0.72]) c.fillRect(w * x, h * 0.28, w * 0.004, h * 0.05);
    c.fillStyle = "#7d8791";
    c.fillRect(w * 0.63, h * 0.345, w * 0.07, h * 0.018);
    for (const y of [0.2, 0.55]) road([[0, y + 0.03], [0.25, y], [0.45, y + 0.02], [0.7, y - 0.03], [1, y + 0.02]], 0.007, "#ffffff", "#c9c1ac");
    for (const x of [0.17, 0.36, 0.87]) road([[x, 0], [x + 0.02, 0.3], [x - 0.02, 0.55], [x + 0.03, 0.9]], 0.007, "#ffffff", "#c9c1ac");
    road([[0, 0.6], [0.2, 0.55], [0.38, 0.56], [0.5, 0.48], [0.66, 0.47], [0.82, 0.5], [1, 0.42]], 0.012, "#eeb44f", "#b98527");
    road([[0.5, 0], [0.49, 0.2], [0.5, 0.48], [0.44, 0.62], [0.46, 0.8]], 0.012, "#eeb44f", "#b98527");
    road([[0.5, 0.36], [0.58, 0.38], [0.665, 0.37]], 0.008, "#f7dd9c", "#b98527");
    c.setLineDash([h * 0.012, h * 0.008]);
    road([[0, 0.36], [0.16, 0.4], [0.33, 0.37], [0.48, 0.41], [0.64, 0.41], [0.8, 0.6], [1, 0.7]], 0.004, "#5c5f63", "#5c5f63");
    c.setLineDash([]);
    c.restore();
    c.strokeStyle = "#7fa9b8";
    c.lineWidth = h * 0.003;
    path(shore);
    c.stroke();
    for (const [label, x, y, size, colour] of [["HALVEN INTL AIRPORT", 0.675, 0.262, 0.017, "#3f4a58"], ["HARBOUR ROW", 0.25, 0.64, 0.017, "#5b574c"], ["OLD MARKET", 0.24, 0.33, 0.017, "#5b574c"], ["NORTH FIELD", 0.3, 0.08, 0.017, "#5b574c"], ["EASTGATE", 0.89, 0.57, 0.017, "#5b574c"], ["Ferry pier", 0.43, 0.83, 0.014, "#5f8794"]] as const) text(c, label, w * x, h * y, h * size, { align: "center", colour, weight: 600 });
    text(c, "KESTREL BAY", w * 0.24, h * 0.89, h * 0.04, { align: "center", colour: "#5f8794", font: "Georgia, serif", weight: 400 });
    c.strokeStyle = "#b3221c";
    c.lineWidth = h * 0.009;
    for (const [x, y, r] of [[0.66, 0.35, 0.09], [0.24, 0.42, 0.05]] as const) {
      c.beginPath();
      c.arc(x * w, y * h, r * h, 0.2, 6.6);
      c.stroke();
    }
    c.strokeStyle = "rgba(90,80,60,0.25)";
    c.lineWidth = 2;
    for (const f of [0.25, 0.5, 0.75]) c.strokeRect(f * w, -4, 0.1, h + 8);
    c.strokeRect(-4, h * 0.5, w + 8, 0.1);
  },
});

const clipping = drawnKey("case_clipping", {
  w: 0.14,
  h: 0.2,
  pxPerM: 2400,
  roughness: 0.92,
  draw(c, w, h) {
    c.fillStyle = "#d9d3c0";
    c.fillRect(0, 0, w, h);
    text(c, "Bags vanish between", w * 0.06, h * 0.07, h * 0.055, { colour: "#1c1a17", font: "Georgia, serif", weight: 700, max: w * 0.88 });
    text(c, "gate and carousel", w * 0.06, h * 0.13, h * 0.055, { colour: "#1c1a17", font: "Georgia, serif", weight: 700, max: w * 0.88 });
    c.fillStyle = "#7d786c";
    c.fillRect(w * 0.06, h * 0.19, w * 0.88, h * 0.3);
    c.fillStyle = "#4c4942";
    for (let i = 0; i < 26; i++) for (const x of [0.06, 0.52]) c.fillRect(w * x, h * (0.53 + i * 0.0175), w * (i % 8 === 7 ? 0.2 : 0.42), h * 0.006);
  },
});

const note = (name: string, colour: string, lines: readonly string[]) =>
  drawnKey(`note_${name}`, {
    w: 0.076,
    h: 0.076,
    pxPerM: 3000,
    roughness: 0.9,
    draw(c, w, h) {
      c.fillStyle = colour;
      c.fillRect(0, 0, w, h);
      for (const [i, l] of lines.entries()) text(c, l, w * 0.08, h * (0.2 + i * 0.2), h * 0.15, { colour: "#22315e", weight: 500, font: "'Segoe Print', 'Comic Sans MS', cursive", max: w * 0.86 });
    },
  });
const NOTES = [note("a", "#f3e27a", ["Who had", "the key", "on the 9th?"]), note("b", "#f0b7c4", ["Badge log", "02:14 !"]), note("c", "#b9dcae", ["Call port", "office"]), note("d", "#f3e27a", ["Same shift", "4 of 5"])];

export function caseBoard(k: Kit, page: string) {
  const [W, H] = [1.8, 1.2];
  k.box("wall#a87d52", W, H, 0.012, 0, -H / 2, 0.006, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("wood#8f6b45", W + 0.07, 0.035, 0.026, 0, (s * H) / 2 + (s > 0 ? 0 : -0.035), 0.013, { bevel: 0.004 });
    k.box("wood#8f6b45", 0.035, H, 0.026, s * (W / 2 + 0.0175), -H / 2, 0.013, { bevel: 0.004 });
  }
  const random = mulberry32(21);
  const pins: [number, number][] = [];
  let layer = 0;
  const pin = (key: string, w: number, h: number, x: number, y: number, colour = "#b3221c") => {
    const rz = (random() - 0.5) * 0.12;
    layer++;
    k.print(key, w, h, x, y, 0.0135 + layer * 0.0002, { rz, rx: h > 0.3 ? 0 : -0.012 });
    const p: [number, number] = [x + (random() - 0.5) * 0.02, y + h / 2 - 0.012];
    k.cyl(`plastic${colour}`, 0.0045, 0.011, p[0], p[1], 0.021, { axis: "z", sides: 12, bevel: 0.002 });
    k.geo(`plastic${colour}`, new THREE.SphereGeometry(0.0062, 12, 8), new THREE.Matrix4().setPosition(p[0], p[1], 0.029));
    pins.push(p);
    return p;
  };
  pin(MAP, 0.62, 0.46, -0.05, 0.02, "#2b5fa3");
  const suspects = ([[-0.72, 0.4], [-0.5, 0.43], [-0.72, 0.08], [-0.55, -0.2], [0.72, 0.38]] as const).map(([x, y], i) => pin(PEOPLE[i]!, 0.1, 0.13, x, y));
  const scenes = ([[0.4, 0.42], [0.62, 0.12], [0.44, -0.3], [-0.14, -0.42]] as const).map(([x, y], i) => pin(PLACES[i]!, 0.15, 0.1, x, y));
  pin(clipping, 0.14, 0.2, 0.14, 0.44, "#e0b010");
  pin(clipping, 0.12, 0.17, 0.75, -0.18, "#2f8f4a");
  pin(page, 0.15, 0.212, -0.36, -0.42, "#2b5fa3");
  pin(page, 0.15, 0.212, 0.24, -0.42, "#e0b010");
  for (const [i, [x, y]] of ([[-0.62, 0.24], [0.6, 0.27], [0.62, -0.46], [-0.74, -0.42]] as const).entries()) pin(NOTES[i]!, 0.076, 0.076, x, y, "#e8e6df");
  const thread = (kit: Kit, a: readonly [number, number], b: readonly [number, number]) => {
    const pts = Array.from({ length: 9 }, (_, i) => {
      const f = i / 8;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - 0.012 * Math.sin(f * Math.PI), 0.0265] as const;
    });
    kit.pipe("fabric#a3161a", pts, 0.0011, { sides: 5, bend: 0 });
  };
  const airport = [0.05, 0.13] as const;
  k.cyl("plastic#b3221c", 0.006, 0.016, airport[0], airport[1], 0.022, { axis: "z", sides: 12 });
  return (kit: Kit) => {
    for (const p of [suspects[0]!, suspects[1]!, suspects[3]!, scenes[0]!, scenes[1]!]) thread(kit, airport, p);
    thread(kit, suspects[0]!, suspects[2]!);
    thread(kit, suspects[4]!, scenes[1]!);
    for (const scene of scenes.slice(2)) thread(kit, scene, [-0.2, 0.06]);
  };
}
