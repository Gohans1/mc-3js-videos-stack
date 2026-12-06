import { postJson } from "../core/net";
import { itemOf, type LibraryItem, registerAudioItems } from "./sound";

export type AudioAssetKind = "voice" | "sfx" | "bgm";
export type GeneratedAudio = {
  source: "take" | "try" | "playground";
  file: string;
  scope?: "project" | "global";
  title?: string;
};
type AudioDrag = GeneratedAudio | { source: "library"; name: string };
export type AudioFolder = { id: string; label: string; path: string };
type ImportResult = { items: LibraryItem[]; errors: string[] };

const BASE = "/api/audio-assets";
export const AUDIO_ASSET_DRAG = "application/x-studio-audio-asset";
export const hasDroppedFiles = (data: DataTransfer) => data.types.includes("Files");
export const isAudioAssetDrag = (data: DataTransfer) =>
  hasDroppedFiles(data) || data.types.includes(AUDIO_ASSET_DRAG);

export const setAudioAssetDrag = (data: DataTransfer, asset: AudioDrag) => {
  data.effectAllowed = "copy";
  data.setData(AUDIO_ASSET_DRAG, JSON.stringify(asset));
};

async function responseJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `HTTP ${response.status}`);
  return data as T;
}

export async function importAudioFiles(
  files: readonly File[],
  kind: AudioAssetKind,
): Promise<ImportResult> {
  const result: ImportResult = { items: [], errors: [] };
  for (const file of files) {
    const body = new FormData();
    body.append("file", file);
    body.append("kind", kind);
    try {
      const response = await fetch(`${BASE}/import`, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(90_000),
      });
      const { item } = await responseJson<{ item: LibraryItem }>(response);
      result.items.push(item);
    } catch (error) {
      result.errors.push(`${file.name}: ${audioAssetError(error)}`);
    }
  }
  if (result.items.length) registerAudioItems(result.items);
  return result;
}

export async function useGeneratedAudio(asset: GeneratedAudio): Promise<LibraryItem> {
  const title = asset.title?.trim().slice(0, 200) || undefined;
  const { item } = await responseJson<{ item: LibraryItem }>(
    await postJson(`${BASE}/use`, { ...asset, title }),
  );
  registerAudioItems([item]);
  return item;
}

export async function resolveAudioDrop(
  data: DataTransfer,
  kind: AudioAssetKind,
): Promise<ImportResult> {
  if (data.files.length) return importAudioFiles(Array.from(data.files), kind);
  try {
    const asset = JSON.parse(data.getData(AUDIO_ASSET_DRAG)) as AudioDrag;
    const item = asset.source === "library" ? itemOf(asset.name) : await useGeneratedAudio(asset);
    if (!item) throw new Error("Audio is no longer in the library");
    return { items: [item], errors: [] };
  } catch (error) {
    return { items: [], errors: [audioAssetError(error)] };
  }
}

export const audioAssetError = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function getAudioFolders() {
  return (await responseJson<{ folders: AudioFolder[] }>(await fetch(`${BASE}/folders`))).folders;
}

export async function revealAudioFolder(id: string) {
  const response = await postJson(`${BASE}/reveal`, { id });
  if (!response.ok) await responseJson(response);
}

export async function promoteAudioToGlobal(
  id: string,
  title?: string,
): Promise<{ item: LibraryItem; alreadyGlobal: boolean; fromFilm?: string | null }> {
  const cleanTitle = title?.trim().slice(0, 200) || undefined;
  const result = await responseJson<{
    item: LibraryItem;
    alreadyGlobal: boolean;
    fromFilm?: string | null;
  }>(await postJson(`${BASE}/promote-global`, { id, title: cleanTitle }));
  if (result.item) registerAudioItems([result.item]);
  return result;
}
