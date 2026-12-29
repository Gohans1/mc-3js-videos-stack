export const WORLD_DIR = "worlds/korea-border/";
export const worldUrl = (path: string) => `${WORLD_DIR}${path}`;

export async function orInstall<T>(piece: string, loading: Promise<T>): Promise<T> {
  try {
    return await loading;
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "a file did not load";
    throw new Error(`${reason}\nIf a file is missing in this film: bun run real-asset pack install korea-border ${piece}`, { cause });
  }
}
