export type WorldItemKind = "area" | "corner" | "object";

export interface WorldItem {
  readonly id: string;
  readonly kind: WorldItemKind;
  readonly label: string;
  readonly about?: string;
  readonly area?: string;
  readonly size: readonly [number, number, number];
  readonly mb: number;
  readonly files: number;
  readonly still: string | null;
  readonly command: string;
}

export interface WorldMeta {
  readonly id: string;
  readonly label: string;
  readonly about: string;
  readonly items: readonly WorldItem[];
}

export interface WorldsManifest {
  readonly worlds: readonly WorldMeta[];
}
