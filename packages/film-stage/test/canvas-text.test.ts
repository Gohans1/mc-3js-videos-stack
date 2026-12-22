import assert from "node:assert/strict";
import { test } from "node:test";

import { drawFittedText } from "../src/canvas";

const write = (lines: Parameters<typeof drawFittedText>[5]) => {
  const drawn: { text: string; x: number; y: number; px: number; width: number }[] = [];
  const px = () => Number(/([\d.]+)px/.exec(ctx.font)![1]);
  const ctx = {
    font: "",
    fillStyle: "",
    textAlign: "",
    textBaseline: "",
    measureText: (text: string) => ({ width: text.length * px() * 0.6 }),
    fillText: (text: string, x: number, y: number) =>
      drawn.push({ text, x, y, px: px(), width: text.length * px() * 0.6 }),
  };
  drawFittedText(ctx as unknown as CanvasRenderingContext2D, 100, 50, 800, 200, lines);
  return drawn;
};

test("a line too long for the plate is shrunk until it fits, the lines below with it", () => {
  const [long, short] = write(["FAMILY AND FRIENDS ENTRANCE THIS WAY", "GATE 4"]);
  assert.ok(long!.width <= 800 + 1e-6 && long!.width > 790);
  assert.equal(short!.px, long!.px);
});

test("short lines are sized by the height and centred in their rows, a bigger line taking more of it", () => {
  const [head, sub] = write([{ text: "GATE", size: 3 }, "NORTH"]);
  assert.deepEqual([head!.x, sub!.x], [500, 500]);
  assert.deepEqual([head!.y, sub!.y], [50 + 75, 50 + 175]);
  assert.equal(head!.px, sub!.px * 3);
  assert.ok(head!.px <= 150 && head!.px > 100);
});
