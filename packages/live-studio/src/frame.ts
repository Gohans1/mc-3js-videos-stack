export type Ratio = "16:9" | "9:16";
export type RenderRes = 1080 | 1440 | 2160;
export type RenderFps = 30 | 60;
export const RATIOS: readonly Ratio[] = ["16:9", "9:16"];
export const FINAL_LONG_SIDES: Record<RenderRes, number> = { 1080: 1920, 1440: 2560, 2160: 3840 };
export const FINAL_BITRATES: Record<RenderRes, Record<RenderFps, number>> = {
  1080: { 30: 16e6, 60: 24e6 },
  1440: { 30: 32e6, 60: 48e6 },
  2160: { 30: 60e6, 60: 90e6 },
};
export const DRAFT_BITRATES: Record<RenderFps, number> = { 30: 4e6, 60: 6e6 };
export const isRenderRes = (res: string): boolean => Object.hasOwn(FINAL_LONG_SIDES, res);
export const resolveRenderRes = (optRes?: string, configRes?: number): string =>
  optRes ?? String(configRes ?? 1440);
export const renderBitrateOf = (
  final: boolean,
  res: RenderRes | string,
  fps: RenderFps,
): number => (final ? FINAL_BITRATES[Number(res) as RenderRes][fps] : DRAFT_BITRATES[fps]);
export const ratioOf = (pkg: any): Ratio => pkg?.["live-studio"]?.ratio ?? "16:9";
export const frameCountOf = (duration: number, fps: number) =>
  Math.max(1, Math.floor(duration * fps + 1e-6));
export const chunksOf = (duration: number, chunk: number, fps: number): [number, number][] => {
  const frames = frameCountOf(duration, fps),
    per = chunk * fps;
  return Array.from({ length: Math.ceil(frames / per) }, (_, i) => [
    i * per,
    Math.min(frames, (i + 1) * per) - 1,
  ]);
};
export const spanOf = ([from, to]: [number, number], fps: number, lastFrame = Infinity) => {
  const first = Math.round(from * fps),
    last = Math.max(first, Math.min(lastFrame, Math.round(to * fps) - 1));
  const s = (f: number) => +(f / fps).toFixed(2);
  return { first, last, file: `span_${s(first)}-${s(last + 1)}.mp4` };
};
export const stillFrameOf = (seconds: number, fps: number, lastFrame = Infinity) =>
  Math.min(lastFrame, Math.max(0, Math.round(seconds * fps)));
export const sizeOf = (ratio: Ratio, long: number): [number, number] => {
  const short = Math.round((long * 9) / 16);
  return ratio === "9:16" ? [short, long] : [long, short];
};
