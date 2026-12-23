export interface ScreenTarget {
  id: string;
  size: [number, number];
  gpu: boolean;
  command: (context: { profileDir: string; build: (name: "probe" | "fixture") => string }) => string;
  plan: string[];
  payload?: string[];
}
