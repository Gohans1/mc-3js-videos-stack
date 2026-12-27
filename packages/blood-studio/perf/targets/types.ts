export type Action =
  | { tap: string }
  | { type: string }
  | { eval: string };

export type Step = Action & { done?: Record<string, string> };

export interface Scenario {
  id: string;
  reps: number;
  prepare?: Step[];
  reset?: (rep: number) => Step[];
  step: (rep: number) => Action & { done: Record<string, string> };
  after?: Record<string, string>;
}

export interface Target {
  id: string;
  url: string;
  distDir?: string;
  screen?: string;
  usable: string;
  appReady: string;
  inject?: string;
  pause?: Step;
  scenarios: Scenario[];
  scroll?: {
    prepare: Step[];
    region: string;
    position: string;
    max: string;
  };
}
