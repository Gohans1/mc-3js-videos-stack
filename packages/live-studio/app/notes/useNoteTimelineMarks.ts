import { useStudio } from "../core/store";
import { visibleNoteMarks } from "./notes";

export function useNoteTimelineMarks() {
  useStudio((s) => s.notes);
  useStudio((s) => s.noteSearch);
  useStudio((s) => s.noteScope);
  useStudio((s) => s.noteShot);
  useStudio((s) => s.noteFacets);
  useStudio((s) => s.noteStatus);
  useStudio((s) => s.noteMetadataFilter);
  useStudio((s) => (s.noteScope === "shot" ? s.shot : null));
  useStudio((s) => s.compareVideo);
  useStudio((s) => s.compareVideoMode);
  return visibleNoteMarks();
}
