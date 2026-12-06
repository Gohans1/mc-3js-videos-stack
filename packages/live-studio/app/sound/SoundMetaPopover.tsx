import { Info, Plus, RotateCcw, Tag, X } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { KIT_CATEGORIES, type KitCategoryId } from "../../src/sound-kit-classify.mjs";
import { notePlaceholderForCategory } from "./sound-kit-view";

const MAX_TAGS = 24;
const MAX_VISIBLE_SUGGESTIONS = 16;

export interface SoundMetaInfo {
  vaultCategory?: string;
  sourceLabel?: string;
  originLabel?: string;
  license?: string;
  durationLabel?: string;
  variantCount?: number;
  kind?: string;
}

export interface SoundMetaPopoverProps {
  id: string;
  originalTitle: string;
  displayName: string;
  category: KitCategoryId;
  tags: readonly string[];
  note: string;
  availableTags: readonly string[];
  meta: SoundMetaInfo;
  onSaveDisplayName: (displayName: string) => void;
  onSaveCategory?: (category: KitCategoryId) => void;
  onSaveTags: (tags: string[]) => void;
  onSaveNote: (note: string) => void;
}

const normalizeTag = (raw: string): string => raw.trim().replace(/\s+/g, " ").slice(0, 40);

function DisplayNameInput({
  displayName,
  originalTitle,
  onSaveDisplayName,
}: {
  displayName: string;
  originalTitle: string;
  onSaveDisplayName: (displayName: string) => void;
}) {
  const [draft, setDraft] = useState(displayName);
  const skipNextBlurRef = useRef(false);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed !== displayName.trim()) onSaveDisplayName(trimmed);
  };

  return (
    <Input
      type="text"
      size="xs"
      value={draft}
      maxLength={120}
      placeholder={originalTitle}
      aria-label={`Display name for ${originalTitle}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (skipNextBlurRef.current) {
          skipNextBlurRef.current = false;
          return;
        }
        commit();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          skipNextBlurRef.current = true;
          commit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          skipNextBlurRef.current = true;
          setDraft(displayName);
          e.currentTarget.blur();
        }
      }}
      className="w-full"
    />
  );
}

function TasteNoteField({
  note,
  category,
  title,
  onSaveNote,
}: {
  note: string;
  category: KitCategoryId;
  title: string;
  onSaveNote: (note: string) => void;
}) {
  const [draft, setDraft] = useState(note);
  const skipNextBlurRef = useRef(false);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed !== note) onSaveNote(trimmed);
  };

  return (
    <Input
      type="text"
      size="xs"
      value={draft}
      maxLength={240}
      placeholder={notePlaceholderForCategory(category)}
      aria-label={`Taste note for ${title}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (skipNextBlurRef.current) {
          skipNextBlurRef.current = false;
          return;
        }
        commit();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          skipNextBlurRef.current = true;
          commit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          skipNextBlurRef.current = true;
          setDraft(note);
          e.currentTarget.blur();
        }
      }}
      className="w-full"
    />
  );
}

export function SoundMetaPopoverContent({
  id,
  originalTitle,
  displayName,
  category,
  tags,
  note,
  availableTags,
  meta,
  onSaveDisplayName,
  onSaveCategory,
  onSaveTags,
  onSaveNote,
}: SoundMetaPopoverProps) {
  const [tagDraft, setTagDraft] = useState("");
  const lowerTags = useMemo(() => new Set(tags.map((t) => t.toLowerCase())), [tags]);
  const hasCustomName = displayName.trim().length > 0;
  const activeTitle = hasCustomName ? displayName.trim() : originalTitle;

  const filteredSuggestions = useMemo(() => {
    const q = tagDraft.trim().toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of availableTags) {
      const clean = normalizeTag(raw);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (seen.has(lower)) continue;
      if (q && !lower.includes(q)) continue;
      seen.add(lower);
      out.push(clean);
      if (out.length >= MAX_VISIBLE_SUGGESTIONS) break;
    }
    return out;
  }, [availableTags, tagDraft]);

  const addTagsFromRaw = (raw: string) => {
    const pieces = raw
      .split(",")
      .map(normalizeTag)
      .filter(Boolean);
    if (pieces.length === 0) return;
    const next = [...tags];
    const seen = new Set(next.map((t) => t.toLowerCase()));
    for (const piece of pieces) {
      if (next.length >= MAX_TAGS) break;
      const lower = piece.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      next.push(piece);
    }
    if (next.length !== tags.length) onSaveTags(next);
    setTagDraft("");
  };

  const toggleTag = (tag: string) => {
    const lower = tag.toLowerCase();
    if (lowerTags.has(lower)) {
      onSaveTags(tags.filter((t) => t.toLowerCase() !== lower));
      return;
    }
    if (tags.length >= MAX_TAGS) return;
    onSaveTags([...tags, tag]);
  };

  const handleTagKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    e.nativeEvent.stopPropagation();
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTagsFromRaw(tagDraft);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setTagDraft("");
      e.currentTarget.blur();
    } else if (e.key === "Backspace" && !tagDraft && tags.length > 0) {
      e.preventDefault();
      onSaveTags(tags.slice(0, -1));
    }
  };

  const trimmedDraft = normalizeTag(tagDraft);
  const canAddDraft =
    trimmedDraft.length > 0 && !lowerTags.has(trimmedDraft.toLowerCase()) && tags.length < MAX_TAGS;

  const lengthSummary = meta.durationLabel
    ? meta.variantCount && meta.variantCount > 1
      ? `${meta.durationLabel} · ${meta.variantCount} takes`
      : meta.durationLabel
    : meta.variantCount && meta.variantCount > 1
      ? `${meta.variantCount} takes`
      : undefined;

  const metaEntries: readonly { label: string; value: string; mono?: boolean }[] = [
    { label: "Original ID", value: id, mono: true },
    ...(meta.vaultCategory ? [{ label: "Vault category", value: meta.vaultCategory }] : []),
    ...(meta.sourceLabel ? [{ label: "Pack / Source", value: meta.sourceLabel }] : []),
    ...(meta.originLabel ? [{ label: "Origin", value: meta.originLabel }] : []),
    ...(meta.kind ? [{ label: "Kind", value: meta.kind.toUpperCase(), mono: true }] : []),
    ...(lengthSummary ? [{ label: "Length", value: lengthSummary, mono: true }] : []),
    ...(meta.license ? [{ label: "License", value: meta.license }] : []),
  ];

  return (
    <div data-sound-meta-popover className="flex w-full flex-col gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground text-xs font-semibold">Display name</span>
          {hasCustomName && (
            <Button
              type="button"
              variant="quiet"
              size="xs"
              onClick={() => onSaveDisplayName("")}
              title={`Reset to "${originalTitle}"`}
            >
              <RotateCcw aria-hidden />
              Reset
            </Button>
          )}
        </div>
        <DisplayNameInput
          key={`${id}:name:${displayName}`}
          displayName={displayName}
          originalTitle={originalTitle}
          onSaveDisplayName={onSaveDisplayName}
        />
        {hasCustomName && (
          <span className="text-muted-foreground truncate text-xs" title={originalTitle}>
            Original: {originalTitle}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground inline-flex items-center gap-1 text-xs font-semibold">
            <Tag aria-hidden className="text-muted-foreground size-3" />
            Tags
          </span>
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {tags.length}/{MAX_TAGS}
          </span>
        </div>

        {tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {tags.map((tag) => (
              <span
                key={tag}
                className="border-primary/45 bg-tint text-primary-text text-tag inline-flex items-center gap-1 rounded-full border ps-2 pe-1 py-0.5 font-medium"
              >
                <span className="max-w-36 truncate">{tag}</span>
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => toggleTag(tag)}
                  className="hover:bg-primary/20 focus-visible:ring-ring inline-flex size-3.5 items-center justify-center rounded-full outline-none focus-visible:ring-2"
                >
                  <X aria-hidden className="size-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1">
          <Input
            type="text"
            size="xs"
            value={tagDraft}
            maxLength={40}
            disabled={tags.length >= MAX_TAGS}
            placeholder={
              tags.length >= MAX_TAGS ? `Max ${MAX_TAGS} tags reached` : "Add tag (Enter or comma)..."
            }
            aria-label={`Add custom tag for ${activeTitle}`}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={handleTagKeyDown}
            className="flex-1"
          />
          {canAddDraft && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => addTagsFromRaw(tagDraft)}
            >
              <Plus aria-hidden />
              Add
            </Button>
          )}
        </div>

        {filteredSuggestions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            {filteredSuggestions.map((tag) => {
              const active = lowerTags.has(tag.toLowerCase());
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(tag)}
                  className={cn(
                    "studio-press focus-visible:ring-ring text-tag h-5.5 rounded-full border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                    active
                      ? "border-primary/45 bg-tint text-primary-text font-medium"
                      : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
                  )}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            {tagDraft.trim()
              ? `Press Enter to create "${trimmedDraft}".`
              : "Type any custom tag and press Enter."}
          </p>
        )}
      </div>

      {onSaveCategory && (
        <div className="flex flex-col gap-1">
          <span className="text-foreground text-xs font-semibold">Core Kit bucket</span>
          <div className="flex flex-wrap items-center gap-1">
            {KIT_CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  title={cat.hint}
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onSaveCategory(cat.id as KitCategoryId);
                  }}
                  className={cn(
                    "studio-press focus-visible:ring-ring text-tag h-6 rounded-md border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                    active
                      ? "border-primary/50 bg-tint text-primary-text font-semibold"
                      : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
                  )}
                >
                  {cat.title}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-semibold">Taste note</span>
        <TasteNoteField
          key={`${id}:note:${note}`}
          note={note}
          category={category}
          title={activeTitle}
          onSaveNote={onSaveNote}
        />
      </div>

      <div className="border-hairline bg-surface-subtle/70 flex flex-col gap-1.5 rounded-md border p-2">
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs font-medium">
          <Info aria-hidden className="size-3" />
          Source & vault info
        </span>
        <dl className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-xs">
          {metaEntries.map((entry) => (
            <div key={entry.label} className={cn("min-w-0", entry.label === "Original ID" && "col-span-2")}>
              <dt className="text-muted-foreground text-tag leading-tight">{entry.label}</dt>
              <dd
                title={entry.value}
                className={cn(
                  "text-foreground/90 truncate leading-snug",
                  entry.mono && "font-mono text-tag",
                )}
              >
                {entry.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
