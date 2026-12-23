export function equalJson(a: unknown, b: unknown): boolean;
export function mergeEdits<T>(
  base: T,
  person: T,
  incoming: T,
  mode?: boolean | "sound",
): { data: T; retained: string[] };
export function holds(saved: unknown, value: unknown): boolean;
export function rowTitle(row: object): string;
