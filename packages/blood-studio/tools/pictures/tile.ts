import sharp from "sharp";

import { HEIGHT, type Item, WIDTH } from "./store";

const INKS: [RegExp, string][] = [
  [/^Sound/, "#7fd1c0"],
  [/^Motion|^People/, "#f0a45d"],
  [/^Look/, "#a9b8ff"],
  [/^Tools|^Scripts/, "#9fe08a"],
  [/^Minecraft/, "#8fc46a"],
];

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

function lines(text: string, width: number, most: number): string[] {
  const out: string[] = [""];
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    const line = out[out.length - 1]!;
    if (line && line.length + word.length + 1 > width) {
      if (out.length === most) {
        out[most - 1] = `${line.slice(0, width - 1)}…`;
        break;
      }
      out.push(word);
    } else out[out.length - 1] = line ? `${line} ${word}` : word;
  }
  return out.map((line) => (line.length > width ? `${line.slice(0, width - 1)}…` : line));
}

export async function tilePicture(item: Item): Promise<sharp.Sharp> {
  const ink = INKS.find(([where]) => where.test(item.path))?.[1] ?? "#c9ccd6";
  const title = lines(item.title, 20, 2);
  const about = lines(item.about || item.cli || item.path, 44, 3);
  const top = 96 - (title.length - 1) * 16;
  const text = [
    ...title.map((line, i) => `<text x="28" y="${top + i * 34}" font-size="28" font-weight="600" fill="#f2f3f7">${escape(line)}</text>`),
    ...about.map((line, i) => `<text x="28" y="${top + title.length * 34 + 2 + i * 20}" font-size="14" fill="#a6aab8">${escape(line)}</text>`),
  ];
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * 2}" height="${HEIGHT * 2}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="Segoe UI, sans-serif"><rect width="100%" height="100%" fill="#1d1e22"/><rect width="6" height="100%" fill="${ink}"/><text x="28" y="44" font-size="13" letter-spacing="1" fill="${ink}">${escape(item.kind.replaceAll("-", " ").toUpperCase())}</text>${text.join("")}</svg>`,
    ),
  );
}
