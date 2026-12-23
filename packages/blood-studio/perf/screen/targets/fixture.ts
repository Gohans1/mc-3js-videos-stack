import type { ScreenTarget } from "../types";

export const fixture = (id: string, delayMs: number): ScreenTarget => ({
  id,
  size: [1600, 900],
  gpu: false,
  command: ({ build }) => `"${build("fixture")}" ${delayMs}`,
  plan: [
    "until launch.usableMs 100 100 200 100 10000 launch @usable",
    "mem afterLoad",
    "idle idle.cpuMsPerS 3000",
    "click 800 450 input.click.changeMs 100 100 200 100 3000",
    "scroll scroll.down 100 100 800 600 2000 -30 8",
  ],
});

export default fixture("fixture", 0);
