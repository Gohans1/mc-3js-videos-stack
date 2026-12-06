import type { VoicePlaygroundItem } from "../../src/voice-playground.mjs";
import { matcher } from "../core/search";
import type { LibraryItem } from "./sound";

const recordingTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export const voiceFileEntry = (item: LibraryItem, narration?: string | null) => ({
  id: item.name,
  title: item.title || (item.name === narration ? "Full narration stem" : item.name),
  seconds: item.seconds,
  scope: "Project" as const,
  kind: "file" as const,
  item,
});

export function voiceAssetEntries(
  items: readonly LibraryItem[],
  recordings: readonly VoicePlaygroundItem[],
  query: string,
  narration: string | null,
) {
  const matches = matcher(query);
  return [
    ...items
      .filter((item) => item.audioAssetKind === "voice" || item.name === narration)
      .map((item) => voiceFileEntry(item, narration))
      .filter((entry) => matches(`${entry.title} Project`)),
    ...recordings.flatMap((item) => {
      if (!item.audioFile || item.archivedAt) return [];
      const title = item.title || item.text || item.audioFile;
      const scope = item.scope === "global" ? ("Global" as const) : ("Project" as const);
      if (!matches(`${title} ${scope}`)) return [];
      const date = new Date(item.createdAt);
      const recorded = Number.isFinite(+date) ? recordingTime.format(date) : null;
      return [
        {
          id: `pg:${item.id}`,
          title,
          recorded,
          seconds: item.durationSeconds ?? 0,
          scope,
          kind: "recording" as const,
          asset: {
            source: "playground" as const,
            file: item.audioFile,
            scope: item.scope,
            title: recorded ? `${recorded} · ${title}` : title,
          },
        },
      ];
    }),
  ];
}
