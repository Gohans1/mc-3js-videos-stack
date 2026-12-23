import { createPaperStack } from "film-props/office";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

const W = 0.21;
const H = 0.297;
const INK = "#34383e";
const SHEET = "#d3d0c8";

const sheet = (name: string, paint: (c: CanvasRenderingContext2D, w: number, h: number) => void) =>
  new THREE.MeshStandardMaterial({
    name,
    roughness: 0.92,
    map: createCanvasTexture(W, H, (c, w, h) => {
      c.fillStyle = SHEET;
      c.fillRect(0, 0, w, h);
      paint(c, w, h);
    }, { pxPerM: 5000 }),
  });

function paragraph(c: CanvasRenderingContext2D, copy: string, w: number, y: number, size: number) {
  c.font = `400 ${size}px Georgia, serif`;
  let line = "";
  for (const word of copy.split(" ")) {
    if (line && c.measureText(`${line} ${word}`).width > w * 0.76) {
      c.fillText(line, w * 0.12, y);
      y += size * 1.45;
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  c.fillText(line, w * 0.12, y);
  return y + size * 2.3;
}

let memo: THREE.MeshStandardMaterial | undefined;
const memoPage = () =>
  (memo ??= sheet("Printed memo", (c, w, h) => {
    c.fillStyle = "#27425f";
    c.fillRect(w * 0.12, h * 0.065, w * 0.035, w * 0.035);
    c.font = `700 ${h * 0.022}px Arial`;
    c.fillText("Brindlecote Systems", w * 0.172, h * 0.084);
    c.fillStyle = "#7b8087";
    c.font = `400 ${h * 0.0105}px Arial`;
    c.fillText("400 Harbour Street, 18th floor", w * 0.62, h * 0.082);
    c.fillStyle = INK;
    c.font = `700 ${h * 0.026}px Georgia, serif`;
    c.fillText("Memorandum", w * 0.12, h * 0.152);
    const size = h * 0.0155;
    [["To", "All department heads"], ["From", "Office of the Director"], ["Date", "14 November"], ["Subject", "Budget review and year-end close"]].forEach(([k, v], i) => {
      const y = h * (0.187 + i * 0.021);
      c.font = `700 ${size}px Georgia, serif`;
      c.fillText(`${k}:`, w * 0.12, y);
      c.font = `400 ${size}px Georgia, serif`;
      c.fillText(v!, w * 0.24, y);
    });
    c.fillRect(w * 0.12, h * 0.268, w * 0.76, Math.max(1, h * 0.0009));
    let y = h * 0.303;
    for (const copy of [
      "Please send your final figures to the finance team by the end of next week. Every open purchase order should carry a project number and the name of the person who approved it.",
      "The review will look at travel, outside contractors and software licences first. Teams that finish under budget may carry a tenth of the remainder into the new year, as they did last year.",
      "Meeting rooms on the eighteenth floor are held for the review from Monday. Bring one printed copy of your summary; the detail can stay in the shared folder where everyone can check it.",
      "Questions about the schedule can go to the director's assistant at any time.",
    ])
      y = paragraph(c, copy, w, y, size);
    c.font = `italic 400 ${h * 0.026}px "Segoe Script", "Brush Script MT", cursive`;
    c.fillStyle = "#1d3c74";
    c.fillText("R. Whitlock", w * 0.12, y + h * 0.03);
    c.fillStyle = "#8a8e94";
    c.font = `400 ${h * 0.01}px Arial`;
    c.fillText("Page 1 of 2", w * 0.45, h * 0.955);
  }));

export function memoStack(opts: { height: number; layers: number; seed: number }) {
  const stack = createPaperStack(opts);
  (stack.children.at(-1) as THREE.Mesh).material = memoPage();
  return stack;
}

export function reportPage() {
  const page = new THREE.Mesh(
    new THREE.PlaneGeometry(W - 0.001, H - 0.001).rotateX(-Math.PI / 2).rotateY(Math.PI),
    sheet("Printed report", (c, w, h) => {
      c.fillStyle = "#1f3a5c";
      c.fillRect(w * 0.12, h * 0.07, w * 0.12, h * 0.008);
      c.font = `700 ${h * 0.034}px Arial`;
      c.fillText("Q4 Product Review", w * 0.12, h * 0.125);
      c.fillStyle = INK;
      const size = h * 0.0155;
      paragraph(c, "The release moved to January after the second round of tests. Support tickets fell by a fifth and renewals held steady across all three regions. Hiring stays paused until the budget is signed. The two largest accounts asked for a longer trial, which the sales team has agreed to in writing.", w, h * 0.17, size);
      [0.45, 0.62, 0.5, 0.74, 0.83, 0.95].forEach((v, i) => {
        c.fillStyle = i === 5 ? "#c2703a" : "#5b7fa8";
        c.fillRect(w * (0.16 + i * 0.12), h * (0.5 - 0.17 * v), w * 0.08, h * 0.17 * v);
        c.fillStyle = INK;
        c.font = `400 ${h * 0.011}px Arial`;
        c.fillText(`M${i + 1}`, w * (0.18 + i * 0.12), h * 0.52);
      });
      c.fillStyle = INK;
      const next = paragraph(c, "Month six came in ahead of plan for the first time this year. Most of the gain is from existing customers adding seats, so the team will keep its focus on onboarding and on answering requests within one working day.", w, h * 0.57, size);
      paragraph(c, "Three risks remain open: the supplier change in the second region, the age of the billing system, and the number of people on leave in December. Each has an owner and a date in the attached list.", w, next, size);
    }),
  );
  page.receiveShadow = true;
  return page;
}
