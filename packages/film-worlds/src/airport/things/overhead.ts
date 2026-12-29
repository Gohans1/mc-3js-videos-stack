import type { Stage } from "../area";
import { AIRLINE } from "../flights";
import type { Kit } from "../kit";
import { type Draw, panel, pictogram, text } from "../signs";

type Way = "ahead" | "left" | "right";

export interface SignFace {
  words: string;
  sub?: string;
  icon: string;
  way?: Way;
}

const TURN: Record<Way, number> = { ahead: 0, left: -Math.PI / 2, right: Math.PI / 2 };

const face = ({ words, sub, icon, way }: SignFace): Draw => (c, w, h) => {
  const left = way === "left" ? h : 0;
  c.fillStyle = "#15293d";
  c.fillRect(0, 0, w, h);
  c.fillStyle = AIRLINE.gold;
  c.fillRect(left, 0, h, h);
  pictogram[icon]!(c, left + h / 2, h / 2, h * 0.7, "#15293d");
  const room = { max: w - h * (way ? 2.4 : 1.4) };
  text(c, words, left + h * 1.25, h * (sub ? 0.36 : 0.53), h * (sub ? 0.4 : 0.44), { weight: sub ? 700 : 600, ...room });
  if (sub) text(c, sub, left + h * 1.25, h * 0.75, h * 0.22, { weight: 400, colour: "#c5d2de", ...room });
  if (!way) return;
  c.save();
  c.translate(way === "left" ? h / 2 : w - h * 0.55, h / 2);
  c.rotate(TURN[way]);
  pictogram.arrow!(c, 0, 0, h * 0.7, "#ffffff");
  c.restore();
};

export function hangingSign(stage: Stage, [x, y, z]: readonly [number, number, number], w: number, ceiling: number, faces: { front?: SignFace; back?: SignFace }) {
  const k = stage.kit;
  k.box("paint#15293d", w + 0.08, 0.62, 0.14, x, y, z, { bevel: 0.01 });
  for (const s of [-1, 1]) k.cyl("alu", 0.01, ceiling - y - 0.62, x + s * w * 0.4, y + 0.62, z, { sides: 8 });
  for (const [s, f] of [[1, faces.front], [-1, faces.back]] as const)
    if (f) stage.add(panel(w, 0.56, face(f), { x, y: y + 0.31, z: z + s * 0.072, ry: s > 0 ? 0 : Math.PI }, { lit: 0.95, pxPerM: 260 }), `Sign: ${f.words}`);
}

export function exitSign(k: Kit, x: number, y: number, z: number, opts: { ry?: number; ceiling?: number } = {}) {
  k.at(x, y, z, opts.ry ?? 0, () => {
    k.box("paint#e6e8e6", 0.64, 0.23, 0.05, 0, 0, 0, { bevel: 0.006 });
    k.print("print_exit", 0.6, 0.2, 0, 0.115, 0.0256);
    if (!opts.ceiling) return;
    k.print("print_exit", 0.6, 0.2, 0, 0.115, -0.0256, { ry: Math.PI });
    for (const s of [-0.22, 0.22]) k.cyl("alu", 0.006, opts.ceiling - y - 0.23, s, 0.23, 0, { sides: 8 });
  });
}
