import sharp from "sharp";

import { BACKGROUND, HEIGHT, type Item, WIDTH } from "./store";

const INKS: [RegExp, string][] = [
  [/^Sound/, "#9ad8cb"],
  [/^Motion|^People|^Animals/, "#efb889"],
  [/^Camera|^Light|^Colour|^Materials|^Effects|^Shaders/, "#b9c4ff"],
  [/^Tools|^Scripts/, "#b5dfa6"],
  [/^Minecraft/, "#a9cf92"],
];
const SIZE = 19;
const LEADING = 29;
/** Letters of a fixed-width font of that size between the margins. */
const COLUMNS = 28;
const MOST = 5;

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

function lines(text: string): string[] {
  const out: string[] = [];
  let line = "";
  for (const piece of text.trim().match(/\s+|[^\s/_.:-]*[/_.:-]?/g) ?? []) {
    for (let at = 0; at < piece.length; at += COLUMNS) {
      const part = piece.slice(at, at + COLUMNS);
      if (line && line.length + part.trimEnd().length > COLUMNS) {
        out.push(line.trimEnd());
        line = part.trimStart();
      } else line += /^\s+$/.test(part) ? (line ? " " : "") : part;
    }
  }
  if (line.trim()) out.push(line.trimEnd());
  if (out.length > MOST) out.splice(MOST - 1, out.length, `${out[MOST - 1]!.slice(0, COLUMNS - 1)}…`);
  return out;
}

/** An item nothing can be seen of shows how it is used: its name stands under the picture already. */
export async function tilePicture(item: Item): Promise<sharp.Sharp> {
  const ink = INKS.find(([where]) => where.test(item.path))?.[1] ?? "#c9ccd6";
  const text = lines(item.cli || item.import_path || item.about || item.path);
  const top = (HEIGHT - text.length * LEADING) / 2 + 21;
  const drawn = text.map((line, i) => `<text x="28" y="${top + i * LEADING}" fill="${ink}">${escape(line)}</text>`).join("");
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * 2}" height="${HEIGHT * 2}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="Cascadia Mono, Consolas, monospace" font-size="${SIZE}"><rect width="100%" height="100%" fill="${BACKGROUND}"/>${drawn}</svg>`,
    ),
  );
}
