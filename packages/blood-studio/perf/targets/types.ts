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
  /** Numbers read once the scenario is over, recorded as `input.<id>.<name>`. */
  after?: Record<string, string>;
}

export interface Target {
  id: string;
  url: string;
  distDir?: string;
  /** The first screen can be read and pressed; its pictures may still be on their way. */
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
