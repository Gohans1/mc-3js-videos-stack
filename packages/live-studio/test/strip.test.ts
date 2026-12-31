import { expect, test } from "bun:test";

import { drawStrip } from "../render/strip.ts";

/** A pen for which every letter is 0.55 of its size wide, as in Consolas. */
const write = (width: number, height: number, lines: number, about: string) => {
  const texts: { text: string; from: number; to: number }[] = [];
  const pen = {
    font: "",
    measureText: (text: string) => ({ width: text.length * 0.55 * Number(/(\d+)px/.exec(pen.font)![1]) }),
    fillText: (text: string, x: number) => {
      texts.push({ text, from: x, to: x + pen.measureText(text).width });
    },
    ...Object.fromEntries(["save", "restore", "fillRect", "beginPath", "roundRect", "fill"].map((name) => [name, () => {}])),
  };
  drawStrip(pen as unknown as Parameters<typeof drawStrip>[0], { time: "00:27.200", about, lines }, { top: 0, width, height });
  return texts.toSorted((a, b) => a.from - b.from);
};

test.each([
  [720, 72, 720],
  [1280, 40, 720],
  [2160, 216, 2160],
  [200, 72, 720],
])("a strip %d wide shows the whole time and size, and nothing runs into anything", (width, height, lines) => {
  const texts = write(width, height, lines, "view far · shot 10 · wide · the bus turns into the prison yard and everybody falls over");
  expect(texts[0]!.text).toBe("00:27.200");
  expect(texts.at(-1)!.text).toBe(`${lines}p`);
  texts.reduce((a, b) => (expect(b.from).toBeGreaterThan(a.to), b));
  expect(texts.at(-1)!.to).toBeLessThan(width);
});

test("the number of the shot is there whole or not at all", () => {
  const about = "view far · shot 10 · the bus turns";
  expect(write(720, 72, 720, about)[1]!.text).toBe("view far · shot 10…");
  expect(write(1440, 144, 1440, about)[1]!.text).toBe("view far · shot 10…");
  expect(write(720, 72, 720, "view the-far-corner · shot 10")[1]!.text).toBe("view the-far-corner…");
  expect(write(1280, 40, 720, "shot 3")[1]!.text).toBe("shot 3");
});
