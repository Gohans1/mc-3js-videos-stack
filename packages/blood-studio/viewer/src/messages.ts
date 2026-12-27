
export interface ViewerRecord {
  uid: string;
  kind: string;
  title: string;
  path?: string;
  cli?: string;
  import_path?: string;
  file?: string;
  preview?: {
    thumb?: string;
    audio?: string;
    video?: string;
    model?: string;
    loader?: string;
  };
}

export type Theme = "light" | "dark";

export interface ShowOptions {
  actor?: ViewerRecord;
  motion?: ViewerRecord;
  autoplay?: boolean;
  poster?: string;
  large?: string;
  angle?: string;
}

export type ViewerCommand =
  | { type: "show"; record: ViewerRecord; options?: ShowOptions }
  | { type: "motion"; record: ViewerRecord | null }
  | { type: "set"; id: string; value: number | string | boolean }
  | { type: "play" }
  | { type: "pause" }
  | { type: "seek"; time: number }
  | { type: "rate"; rate: number }
  | { type: "loop"; loop: boolean }
  | { type: "angle"; id: string }
  | { type: "reset" }
  | { type: "theme"; theme: Theme }
  | { type: "visible"; visible: boolean }
  | { type: "capture"; request?: string }
  | { type: "stats"; request?: string }
  | { type: "clear" };

export interface Choice {
  id: string;
  label: string;
}

export type Control =
  | { type: "range"; id: string; label: string; min: number; max: number; step: number; value: number }
  | { type: "choice"; id: string; label: string; value: string; options: Choice[] }
  | { type: "toggle"; id: string; label: string; value: boolean };

export interface Playback {
  duration: number;
  time: number;
  playing: boolean;
  loop: boolean;
  rate: number;
}

export interface Fact {
  key: string;
  value: string;
}

/** Something to paste into a chat with an AI that depends on how the item is set right now. */
export interface CopyText {
  id: string;
  label: string;
  text: string;
}

export interface ViewSnapshot extends Playback {
  angle: string;
  angles: Choice[];
  controls: Control[];
  facts: Fact[];
  copies?: CopyText[];
  /** How fast the camera is, 0 to 1, at even steps from start to end. */
  curve?: number[];
}

export interface ViewerState extends ViewSnapshot {
  uid: string;
}

export interface ViewerStats {
  geometries: number;
  textures: number;
  programs: number;
  contexts: number;
  frames: number;
  pixelRatio: number;
}

export type ViewerEvent =
  | { type: "ready" }
  | { type: "progress"; uid: string; stage: "download" | "prepare"; loaded: number; total: number }
  | { type: "state"; state: ViewerState | null }
  | { type: "time"; uid: string; time: number; playing: boolean }
  /** The item has only its picture, which nothing can change. */
  | { type: "still"; uid: string }
  | { type: "error"; uid: string; reason: string }
  | { type: "warning"; uid: string; reason: string }
  | { type: "captured"; uid: string; dataUrl: string; width: number; height: number; request?: string }
  | { type: "stats"; stats: ViewerStats; request?: string };

const COMMAND_FIELDS: { [K in ViewerCommand["type"]]: Record<string, (v: unknown) => boolean> } = {
  show: { record: isRecord },
  motion: { record: (v) => v === null || isRecord(v) },
  set: { id: isString, value: (v) => isString(v) || typeof v === "boolean" || Number.isFinite(v) },
  play: {},
  pause: {},
  seek: { time: Number.isFinite },
  rate: { rate: Number.isFinite },
  loop: { loop: (v) => typeof v === "boolean" },
  angle: { id: isString },
  reset: {},
  theme: { theme: (v) => v === "light" || v === "dark" },
  visible: { visible: (v) => typeof v === "boolean" },
  capture: {},
  stats: {},
  clear: {},
};

function isString(v: unknown): boolean {
  return typeof v === "string";
}

function isRecord(v: unknown): boolean {
  const r = v as ViewerRecord | null;
  return typeof r === "object" && r !== null && isString(r.uid) && isString(r.kind) && isString(r.title);
}

export function parseCommand(input: unknown): ViewerCommand {
  const value: unknown = typeof input === "string" ? JSON.parse(input) : input;
  const command = value as { type?: unknown } & Record<string, unknown>;
  const type = command?.type;
  if (typeof type !== "string" || !Object.hasOwn(COMMAND_FIELDS, type))
    throw new Error(`unknown viewer command ${JSON.stringify(type)}`);
  for (const [field, valid] of Object.entries(COMMAND_FIELDS[type as ViewerCommand["type"]])) {
    if (!valid(command[field])) throw new Error(`viewer command ${type}: bad or missing ${field}`);
  }
  return command as unknown as ViewerCommand;
}
