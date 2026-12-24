export function decodeRgb(b64: string, w = 320) {
  const px = Buffer.from(b64, "base64");
  const at = (x: number, y: number) => [...px.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    const out: number[][] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(at(x, y));
    return out;
  };
  const meanRgb = (x0: number, y0: number, x1: number, y1: number) => {
    const cells = box(x0, y0, x1, y1);
    const mean = (i: number) => cells.reduce((sum, c) => sum + c[i]!, 0) / cells.length;
    return [mean(0), mean(1), mean(2)] as const;
  };
  const meanLuma = (x0: number, y0: number, x1: number, y1: number) => {
    const [r, g, b] = meanRgb(x0, y0, x1, y1);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return { px, at, box, meanRgb, meanLuma };
}
