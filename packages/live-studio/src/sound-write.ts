import { SoundTimeline } from "./contract.ts";
import { compactJson, openTimelineFile } from "./timeline_file.mjs";
import { writeAtomicSync } from "./voice-map.mjs";

type Read = { version: string; data: Record<string, unknown> } | null;
type Written = { conflict?: boolean; problems?: string[]; replaced?: string[] };
type SoundFile = {
  FILE: string;
  read(): Read;
  write(base: string, data: unknown, options: { actor: "tool" }): Written;
};

export const openSoundEdit = (project: string, rel: string) => {
  const sound = openTimelineFile(project, rel, SoundTimeline) as unknown as SoundFile;
  sound.read();
  return {
    write<Doc>(change: (doc: Doc) => Doc | null): { replaced: string[]; direct?: string } | null {
      const current = sound.read();
      const next = current && change(structuredClone(current.data) as Doc);
      if (!next) return null;
      const written = sound.write(current.version, next, { actor: "tool" });
      if (written.problems) {
        writeAtomicSync(sound.FILE, `${compactJson(next)}\n`);
        return {
          replaced: [],
          direct: `${rel} fails its schema (${written.problems.join("; ")}): written straight to the file, so Studio can bring a saved value back over it`,
        };
      }
      if (written.conflict) throw new Error(`${rel} was not written: it changed while this ran, run again`);
      return { replaced: written.replaced ?? [] };
    },
  };
};
