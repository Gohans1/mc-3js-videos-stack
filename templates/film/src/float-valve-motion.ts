const unit = (n: number) => Math.max(0, Math.min(1, n));

export function floatValveAt(t: number) {
  const elapsed = t < 3 ? 8 : Math.max(0, Math.min(8, t - 3));
  const taper = Math.max(0, elapsed - 5);
  const fill = (elapsed - (taper * taper) / 6) / 6.5;
  const level = 0.35 + 0.94 * fill;
  return {
    level,
    flow: unit(1 - taper / 3),
    lever: Math.asin((1.4 - level) / 1.15),
  };
}
