import { FolderOpen } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { say } from "../core/store";
import {
  audioAssetError,
  type AudioFolder,
  getAudioFolders,
  revealAudioFolder,
} from "./audio-assets";

type FolderList =
  | { kind: "idle" | "loading" }
  | { kind: "ready"; folders: AudioFolder[] }
  | { kind: "error"; message: string };

export function AssetFolders({ ids, label }: { ids: readonly string[]; label: string }) {
  const [state, setState] = useState<FolderList>({ kind: "idle" });
  const onOpenChange = (open: boolean) => {
    if (!open || state.kind === "loading") return;
    setState({ kind: "loading" });
    void getAudioFolders().then(
      (folders) => setState({ kind: "ready", folders }),
      (error) => setState({ kind: "error", message: audioAssetError(error) }),
    );
  };
  const available =
    state.kind === "ready"
      ? ids.flatMap((id) => state.folders.filter((folder) => folder.id === id))
      : [];
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={<Button variant="tool" size="icon-sm" aria-label={label} title={label} />}
      >
        <FolderOpen />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[min(26rem,90vw)]">
        {available.map((folder) => (
          <DropdownMenuItem
            key={folder.id}
            onClick={() =>
              void revealAudioFolder(folder.id).catch((error) => say(audioAssetError(error), 6000))
            }
            className="items-start"
          >
            <FolderOpen />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>{folder.label}</span>
              <span className="text-muted-foreground truncate text-xs" title={folder.path}>
                {folder.path}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
        {available.length === 0 && (
          <p role="status" className="text-muted-foreground px-3 py-2 text-xs">
            {state.kind === "error"
              ? state.message
              : state.kind === "ready"
                ? "No folders for this library"
                : "Loading folders…"}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
