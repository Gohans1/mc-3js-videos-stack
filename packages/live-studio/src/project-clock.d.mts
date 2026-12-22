import type { compileTiming, TimingPlan } from "./timing.mjs";

export function projectClock(
  project: string,
  conf: { timingTimeline?: string } | undefined,
  kind: "picture" | "text" | "overlays" | "adjustment" | "audio" | "sfx" | "voice",
  fallback: number | undefined,
  options?: { duration?: number },
): {
  clock: ReturnType<typeof compileTiming>;
  voiceWarp: unknown[];
  basis: { base: TimingPlan; changes: unknown[]; sourceDuration: number };
};
