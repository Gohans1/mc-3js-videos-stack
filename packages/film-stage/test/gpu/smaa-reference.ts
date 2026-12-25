import { SMAA_AREA, SMAA_SEARCH } from "../../src/smaa-tables.ts";

type Pair = [number, number];
type Read = (x: number, y: number, channel: number) => number;

async function tableOf(source: string): Promise<{ width: number; height: number; read: Read }> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const { width, height } = image;
  const context = new OffscreenCanvas(width, height).getContext("2d")!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  return { width, height, read: (x, y, channel) => data[(y * width + x) * 4 + channel]! };
}

const clamp = (value: number, most: number) => Math.min(Math.max(value, 0), most);

const between =
  (read: Read, width: number, height: number): Read =>
  (x, y, channel) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const at = (dx: number, dy: number) =>
      read(clamp(left + dx, width - 1), clamp(top + dy, height - 1), channel);
    const row = (dy: number) => at(0, dy) * (1 - x + left) + at(1, dy) * (x - left);
    return row(0) * (1 - y + top) + row(1) * (y - top);
  };

const reader =
  (values: Float32Array, width: number, height: number): Read =>
  (x, y, channel) =>
    values[(clamp(y, height - 1) * width + clamp(x, width - 1)) * 4 + channel]!;

export async function referenceSmaa(source: Float32Array, width: number, height: number) {
  const [search, area] = await Promise.all([tableOf(SMAA_SEARCH), tableOf(SMAA_AREA)]);
  const areaAt = between(area.read, area.width, area.height);
  const color = reader(source, width, height);
  const contrast = (x: number, y: number, dx: number, dy: number) =>
    Math.max(...[0, 1, 2].map((c) => Math.abs(color(x, y, c) - color(x + dx, y + dy, c))));

  const each = (paint: (x: number, y: number) => number[]) => {
    const out = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) out.set(paint(x, y), (y * width + x) * 4);
    return out;
  };

  const edges = each((x, y) => {
    const [left, top] = [contrast(x, y, -1, 0), contrast(x, y, 0, -1)];
    const most = Math.max(
      left,
      top,
      contrast(x, y, 1, 0),
      contrast(x, y, 0, 1),
      contrast(x, y, -2, 0),
      contrast(x, y, 0, -2),
    );
    const isEdge = (near: number) => Number(near >= Math.fround(0.1) && near >= most / 2);
    return [isEdge(left), isEdge(top), 0, 0];
  });
  const edge = between(reader(edges, width, height), width, height);

  const walk = (x: number, y: number, way: -1 | 1, vertical: boolean) => {
    let [along, across] = [1, 0];
    let steps = 0;
    while (steps < 8 && along > 0.8281 && across === 0) {
      const moved = way * 2 * steps++;
      const at: Pair = vertical ? [x, y + moved] : [x + moved, y];
      along = edge(...at, vertical ? 0 : 1);
      across = edge(...at, vertical ? 1 : 0);
    }
    const extra = search.read(32 * across + (way < 0 ? 0 : 33), 32 * along, 0);
    return (vertical ? y : x) + way * (2 * steps - 3.25 + extra);
  };
  const share = (away: Pair, crossing: Pair) => {
    const [x, y] = [0, 1].map((i) => 16 * Math.round(4 * crossing[i]!) + Math.sqrt(away[i]!));
    return [areaAt(x!, y!, 0) / 255, areaAt(x!, y!, 1) / 255];
  };
  const weights = each((x, y) => {
    const out = [0, 0, 0, 0];
    if (edge(x, y, 1) > 0) {
      const a = walk(x - 0.25, y - 0.125, -1, false);
      const b = walk(x + 1.25, y - 0.125, 1, false);
      const crossing: Pair = [edge(a, y - 0.25, 0), edge(b + 1, y - 0.25, 0)];
      out.splice(0, 2, ...share([Math.abs(a - x), Math.abs(b - x)], crossing));
    }
    if (edge(x, y, 0) > 0) {
      const a = walk(x - 0.125, y - 0.25, -1, true);
      const b = walk(x - 0.125, y + 1.25, 1, true);
      const crossing: Pair = [edge(x - 0.25, a, 1), edge(x - 0.25, b + 1, 1)];
      out.splice(2, 2, ...share([Math.abs(a - y), Math.abs(b - y)], crossing));
    }
    return out;
  });
  const weight = reader(weights, width, height);

  return each((x, y) => {
    const [top, left] = [weight(x, y, 0), weight(x, y, 2)];
    const right = x + 1 < width ? weight(x + 1, y, 3) : weight(x, y, 3);
    const bottom = y + 1 < height ? weight(x, y + 1, 1) : weight(x, y, 1);
    const own = [0, 1, 2, 3].map((c) => color(x, y, c));
    if (left + top + right + bottom < 1e-5) return own;
    const [sideways, upright] = [Math.max(left, right), Math.max(top, bottom)];
    const other: Pair =
      sideways > upright ? [x + (right > left ? 1 : -1), y] : [x, y + (bottom > top ? 1 : -1)];
    const part = Math.max(sideways, upright);
    return own.map((value, c) => value + (color(...other, c) - value) * part);
  });
}
