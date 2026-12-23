export function openTimelineClientSync(projectDir: string): {
  listDocs(): { name: string; edit?: string; rel: string }[];
  resolveDoc(name: string): { schema: unknown };
};
