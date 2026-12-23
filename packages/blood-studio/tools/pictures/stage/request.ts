import type { ViewerCommand, ViewerRecord } from "../../../viewer/src/messages";

export type PictureRequest =
  | { recipe: "view"; record: ViewerRecord; actor?: ViewerRecord; angle?: string; at?: number; commands?: ViewerCommand[] }
  | { recipe: "minecraft"; kind: "item" | "block"; id: string }
  | { recipe: "mob"; name: string }
  | { recipe: "toon-face"; name: string }
  | { recipe: "code"; module: string; factory: string }
  | { recipe: "preset"; kind: string; id: string };
