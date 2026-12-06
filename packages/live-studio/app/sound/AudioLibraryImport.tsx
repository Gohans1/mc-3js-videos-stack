import { Loader2, Upload } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { say } from "../core/store";
import { type AudioAssetKind, hasDroppedFiles, importAudioFiles } from "./audio-assets";

export function AudioLibraryImport({ kind }: { kind: AudioAssetKind }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const active = useRef(false);
  const noun = kind === "voice" ? "voice" : kind === "bgm" ? "music" : "sound";

  const upload = async (files: FileList | null) => {
    if (!files?.length || active.current) return;
    active.current = true;
    setBusy(true);
    setErrors([]);
    try {
      const result = await importAudioFiles(Array.from(files), kind);
      setErrors(result.errors);
      if (result.items.length)
        say(`Imported ${result.items.length} ${result.items.length === 1 ? "file" : "files"}`);
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  const dragOver = (event: DragEvent) => {
    if (!hasDroppedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = active.current ? "none" : "copy";
    setOver(!active.current);
  };
  return (
    <div
      data-audio-import={kind}
      data-drag-over={over || undefined}
      onDragOver={dragOver}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOver(false);
      }}
      onDrop={(event) => {
        if (!hasDroppedFiles(event.dataTransfer)) return;
        event.preventDefault();
        setOver(false);
        void upload(event.dataTransfer.files);
      }}
      className="border-border/70 bg-card/45 data-[drag-over]:border-primary data-[drag-over]:bg-tint flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-dashed px-2 py-1.5"
    >
      <input
        type="file"
        ref={input}
        hidden
        multiple
        accept="audio/*,.mp3,.wav,.flac,.ogg,.opus,.aac,.m4a,.aif,.aiff,.wma,.mka,.webm"
        onChange={(event) => {
          void upload(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Upload />}
        {busy ? "Importing…" : `Import ${noun}`}
      </Button>
      <span className="text-muted-foreground text-xs">or drop audio here</span>
      {errors.length > 0 && (
        <ul role="alert" className="text-warn-text basis-full text-xs break-words">
          {errors.map((error, index) => (
            <li key={index}>{error}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
