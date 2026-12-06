import type { PlaygroundConnection, PlaygroundProvider } from "../../src/voice-playground.mjs";

export const playgroundAuditionId = (id: string) => `pg:${id}`;

export function parseVoicePreviewTarget(
  target: string,
): { provider: PlaygroundProvider; id: string; connection?: PlaygroundConnection } | null {
  if (!target.startsWith("gv:")) return null;
  const value = target.slice(3);
  for (const connection of ["elevenlabs", "google"] as const) {
    if (value.startsWith(`${connection}:`)) {
      return { provider: "elevenlabs", connection, id: value.slice(connection.length + 1) };
    }
  }
  for (const provider of ["minimax", "capcut"] as const)
    if (value.startsWith(`${provider}:`)) return { provider, id: value.slice(provider.length + 1) };
  return { provider: "elevenlabs", id: value };
}

export const playgroundAudioUrl = (audioFile: string, scope?: "project" | "global") =>
  `/api/voice/playground/audio/${encodeURIComponent(audioFile)}${scope === "global" ? "?scope=global" : ""}`;

export const isSafeAudioUrl = (raw: string): boolean => {
  if (!raw) return false;
  if (raw.startsWith("/")) return !raw.startsWith("//");
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1"))
    );
  } catch {
    return false;
  }
};
