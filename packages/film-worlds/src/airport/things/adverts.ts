import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

const ADVERTS = {
  beach: ["Coral Heath", "Three flights a day"],
  "frozen-lake": ["Halden Ridge", "Snow until April"],
  meadow: ["Vantry Alps", "First snow, first flight"],
  harbour: ["Welcome to Halven", "The harbour is 20 minutes away"],
  rocks: ["Steady, whatever the tide", "Colbourne Savings"],
  sunrise: ["Tessin Coast", "Wake up by the sea"],
} as const;
export type Advert = keyof typeof ADVERTS;

export function advert(name: Advert, w = 1.2, h = 1.8) {
  const [top, low] = ADVERTS[name];
  return drawnKey(`advert_${name}_${w}_${h}`, {
    w,
    h,
    lit: 0.95,
    pxPerM: w > 2 ? 420 : 640,
    pictures: [`ads/${name}.jpg`],
    draw: (c, pw, ph, [photo]) => {
      const scale = Math.max(pw / photo!.width, ph / photo!.height);
      const [sw, sh] = [pw / scale, ph / scale];
      c.drawImage(photo!, (photo!.width - sw) / 2, (photo!.height - sh) / 2, sw, sh, 0, 0, pw, ph);
      const shade = c.createLinearGradient(0, 0, 0, ph * 0.34);
      shade.addColorStop(0, "rgba(8,20,34,0.55)");
      shade.addColorStop(1, "rgba(8,20,34,0)");
      c.fillStyle = shade;
      c.fillRect(0, 0, pw, ph * 0.34);
      const size = Math.min(ph * 0.075, pw * 0.11);
      const x = pw * 0.07;
      text(c, top, x, size * 1.7, size, { weight: 700, max: pw * 0.86 });
      text(c, low, x, size * 2.75, size * 0.46, { weight: 400, max: pw * 0.86 });
    },
  });
}

export function wallAdvert(k: Kit, name: Advert, w: number, h: number) {
  k.box("alu#3a3f44", w + 0.1, h + 0.1, 0.07, 0, 0, 0.035, { bevel: 0.006 });
  k.print(advert(name, w, h), w, h, 0, h / 2 + 0.05, 0.0715);
}
