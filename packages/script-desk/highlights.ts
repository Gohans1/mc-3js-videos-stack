import { diffWordsWithSpace } from "diff";

import type { Beat, BeatHighlight } from "./model";

function mergeAdjacent(highlights: BeatHighlight[]) {
  const merged: BeatHighlight[] = [];
  for (const mark of highlights) {
    const previous = merged.at(-1);
    if (previous?.end === mark.start && previous.color === mark.color) {
      previous.end = mark.end;
    } else {
      merged.push({ ...mark });
    }
  }
  return merged;
}

export function applyBeatHighlight(current: readonly BeatHighlight[], mark: BeatHighlight) {
  const next = current.flatMap((item) => {
    if (item.end <= mark.start || item.start >= mark.end) return [item];
    const remaining: BeatHighlight[] = [];
    if (item.start < mark.start) remaining.push({ ...item, end: mark.start });
    if (item.end > mark.end) remaining.push({ ...item, start: mark.end });
    return remaining;
  });
  next.push(mark);
  return mergeAdjacent(next.sort((a, b) => a.start - b.start));
}

export function uppercaseBeatSelection(
  text: string,
  start: number,
  end: number,
  highlights: readonly BeatHighlight[],
) {
  const selected = text.slice(start, end);
  const uppercase = selected.toUpperCase();
  const delta = uppercase.length - selected.length;
  function offset(position: number) {
    if (position <= start) return position;
    if (position >= end) return position + delta;
    return start + selected.slice(0, position - start).toUpperCase().length;
  }
  return {
    text: text.slice(0, start) + uppercase + text.slice(end),
    end: end + delta,
    highlights: delta
      ? highlights.map((mark) => ({ ...mark, start: offset(mark.start), end: offset(mark.end) }))
      : highlights,
  };
}

export function remapBeatHighlights(
  marks: readonly BeatHighlight[],
  original: string,
  text: string,
) {
  if (original === text || !marks.length) return marks;
  const next: BeatHighlight[] = [];
  let before = 0;
  let after = 0;
  let index = 0;
  const changes = diffWordsWithSpace(original, text, { timeout: 150 }) ?? [];
  for (const change of changes) {
    const length = change.value.length;
    if (!change.added) {
      const end = before + length;
      while (index < marks.length && marks[index].start < end) {
        const mark = marks[index];
        if (!change.removed) {
          next.push({
            start: after + Math.max(mark.start - before, 0),
            end: after + Math.min(mark.end - before, length),
            color: mark.color,
          });
        }
        if (mark.end > end) break;
        index += 1;
      }
      before = end;
    }
    if (!change.removed) after += length;
  }
  return mergeAdjacent(next);
}

export function updateBeatText(beat: Beat, text: string) {
  if (beat.text === text) return;
  if (beat.highlights?.length) {
    const marks = remapBeatHighlights(beat.highlights, beat.text, text);
    if (marks.length) beat.highlights = marks;
    else delete beat.highlights;
  }
  beat.text = text;
}
