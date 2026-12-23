export function compactJson(value: unknown): string;
export function openTimelineFile(
  project: string,
  rel: string,
  schema: unknown,
): {
  read(): { version: string; data: unknown } | null;
  write(
    base: string,
    data: unknown,
    options?: { actor?: "person" | "agent" },
  ): { version: string } | { conflict: true } | { problems: string[] };
  collaboration(): { protected: string[] };
};
