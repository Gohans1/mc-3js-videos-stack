import { hash } from "./hash";
export const TOUCH = {
  rate: 23,
  stress: 2.5,
  reach: 0.91,
  hold: 1.76,
  back: 0.98,
  gap: 6,
};
const AUTO = ["chin", "cheek", "nose", "mouth", "eye", "forehead", "temple", "hair"];

const minJerk = (u: number) => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * x * (10 + x * (-15 + 6 * x));
};

export type Touch = { t: number; spot: string; side: "L" | "R"; hold?: number };
export type Touching = { spot: string; side: "L" | "R"; w: number };
export function touches(
  end: number,
  {
    rate = (_t: number): number => TOUCH.rate,
    free = (_t: number, _s: "L" | "R"): boolean => true,
    keys = [] as Touch[],
    seed = 11,
    from = 0,
  } = {},
) {
  const len = (h = TOUCH.hold) => TOUCH.reach + h + TOUCH.back;
  const freeOver = (t: number, side: "L" | "R", l: number) => {
    for (let u = 0; u <= l; u += 0.1) if (!free(t + u, side)) return false;
    return true;
  };
  const list: (Touch & { end: number; auto: boolean })[] = keys.map((k) => ({
    ...k,
    end: k.t + len(k.hold),
    auto: false,
  }));
  let ph = 0,
    i = 0,
    need = -Math.log(1 - 0.999 * hash(0, seed));
  for (let t = from; t < end - len(); t += 0.1) {
    ph += (rate(t) / 3600) * 0.1;
    if (ph < need) continue;
    const side: "L" | "R" = hash(i, seed + 1) < 0.6 ? "R" : "L";
    const spot = AUTO[Math.floor(hash(i, seed + 2) * AUTO.length)];
    const clash = list.some((x) => t < x.end + TOUCH.gap && x.t < t + len() + TOUCH.gap);
    if (!clash && freeOver(t, side, len()))
      list.push({ t, spot, side, end: t + len(), auto: true });
    ph = 0;
    need = -Math.log(1 - 0.999 * hash(++i, seed));
  }
  list.sort((a, b) => a.t - b.t);
  const f = (t: number, out: Touching = { spot: "", side: "R", w: 0 }): Touching | null => {
    let i = 0;
    while (i < list.length && !(t >= list[i].t && t < list[i].end)) i++;
    if (i === list.length) return null;
    const x = list[i];
    const hold = x.end - x.t - TOUCH.reach - TOUCH.back,
      u = t - x.t;
    out.spot = x.spot;
    out.side = x.side;
    out.w =
      u < TOUCH.reach
        ? minJerk(u / TOUCH.reach)
        : u < TOUCH.reach + hold
          ? 1
          : 1 - minJerk((u - TOUCH.reach - hold) / TOUCH.back);
    return out;
  };
  return Object.assign(f, { list, spans: list.map((x) => [x.t, x.end] as [number, number]) });
}
