import sharp from "sharp";

import { BACKGROUND, HEIGHT, type Item, WIDTH } from "./store";

/** Line drawings on a field of 24 by 24. */
const SYMBOLS = {
  person: "M12 4a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7M5 20c0-4 3-6 7-6s7 2 7 6",
  motion: "M14.5 3.5a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6M6 11l4-2.5 3.5 1.5-2 5 3 2.5V21M11 15l-2 3-4 .5M13.5 10.5l2 2.5h3",
  sound: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  camera: "M3.5 7.5h4l1.5-2h6l1.5 2h4v11h-17zM12 9.8a3.2 3.2 0 1 1 0 6.4a3.2 3.2 0 1 1 0-6.4",
  words: "M6 3.5h8.5L18.5 7.5v13h-12.5zM9 10.5h6.5M9 13.5h6.5M9 16.5h4",
  film: "M3.5 5h17v14h-17zM7.5 5v14M16.5 5v14M3.5 9.7h4M3.5 14.3h4M16.5 9.7h4M16.5 14.3h4",
  tool: "M3.5 5h17v14h-17zM7 9.5l3 2.5-3 2.5M12.5 15h4.5",
  setting: "M4 7.5h9M17 7.5h3M15 5.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4M4 16.5h3M11 16.5h9M9 14.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4",
  picture: "M3.5 5h17v14h-17zM8.5 8.3a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3M4 17.5l5-4.5 3 2.5 4-4 4.5 4.5",
};

export type Tile = { symbol: keyof typeof SYMBOLS; words: string };

const PLACES: [RegExp, Tile["symbol"]][] = [
  [/^Sound|\/Sounds/, "sound"],
  [/^People/, "person"],
  [/^Motion/, "motion"],
  [/^Camera/, "camera"],
  [/\/Scripts/, "words"],
  [/(^|\/)Films/, "film"],
];
const HEARD = ["sfx", "bgm", "mc", "kit", "voice", "take"];

/** What stands where nothing can be seen: a sign for the kind of thing, and why there is no picture. */
export function tileOf(item: Item): Tile {
  if (item.kind === "tool" || item.kind === "setting") return { symbol: item.kind, words: "" };
  const symbol = PLACES.find(([where]) => where.test(item.path))?.[1] ?? "picture";
  // A script is read, not looked at.
  if (item.kind === "script") return { symbol, words: "" };
  const away = HEARD.includes(item.kind) || item.kind === "avatar";
  return { symbol, words: away ? "Not on this computer" : "No picture yet" };
}

export async function tilePicture({ symbol, words }: Tile): Promise<sharp.Sharp> {
  const size = 84;
  const top = (HEIGHT - size) / 2 - (words ? 22 : 0);
  const line = words ? `<text x="${WIDTH / 2}" y="${top + size + 44}" text-anchor="middle" fill="#a8abb6">${words}</text>` : "";
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * 2}" height="${HEIGHT * 2}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="Segoe UI, sans-serif" font-size="25">` +
        `<rect width="100%" height="100%" fill="${BACKGROUND}"/>` +
        `<path transform="translate(${(WIDTH - size) / 2} ${top}) scale(${size / 24})" d="${SYMBOLS[symbol]}" fill="none" stroke="#7a7e8b" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>${line}</svg>`,
    ),
  );
}
