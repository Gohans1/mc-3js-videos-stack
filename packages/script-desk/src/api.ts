import type { Script, ScriptSummary } from "../model";
import type { DeskChange } from "../validation";

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    `/api/${path}`,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) {
    const result: { error?: string } = await response.json().catch(() => ({}));
    throw new Error(result.error ?? "Không kết nối được Script Desk.");
  }
  return response.json();
}

export const desk = {
  list: () => request<ScriptSummary[]>("scripts"),
  read: (id: string) => request<Script>(`scripts/${id}`),
  create: (title: string, text: string) => request<Script>("scripts", { title, text }),
  change: (script: Script, change: DeskChange) =>
    request<Script>(`scripts/${script.id}/change`, { revision: script.revision, change }),
  removeScript: (script: Script) =>
    request<ScriptSummary[]>(`scripts/${script.id}/delete`, { revision: script.revision }),
  restore: (id: string, snapshotId: string) =>
    request<Script>(`scripts/${id}/restore`, { snapshotId }),
};
