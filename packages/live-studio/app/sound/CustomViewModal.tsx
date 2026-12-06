import { Loader2, Plus, Sparkles, Star, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useMemo, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { KIT_CATEGORIES } from "../../src/sound-kit-classify.mjs";

export type CustomViewScope = "core" | "popular" | "all";
export type CustomViewGroupMode = "none" | "selected-vs-other" | "by-tag" | "by-category";
export type CustomViewSortBy =
  | "stars-desc"
  | "stars-asc"
  | "name-asc"
  | "recent"
  | "used"
  | "elo";

export interface CustomViewDraft {
  id?: string;
  name: string;
  icon: string;
  scope: CustomViewScope;
  tags: string[];
  categories: string[];
  sources: string[];
  minRating: number;
  groupMode: CustomViewGroupMode;
  sortBy: CustomViewSortBy;
}

export interface CustomViewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: CustomViewDraft | null;
  availableTags: readonly string[];
  availableSources?: readonly string[];
  onSave: (draft: CustomViewDraft) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
}

const EMOJI_PALETTE = [
  "✨",
  "🌪️",
  "💥",
  "🎵",
  "🎮",
  "🎬",
  "⚡",
  "🔔",
  "🔥",
  "🌊",
  "😂",
  "⭐",
  "🎙️",
  "📌",
  "🗂️",
  "🎯",
] as const;

const SCOPE_OPTIONS: readonly { id: CustomViewScope; label: string }[] = [
  { id: "core", label: "Core Kit" },
  { id: "popular", label: "Popular Pool" },
  { id: "all", label: "All" },
];

const RATING_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: "Any" },
  { value: 1, label: "1★+" },
  { value: 2, label: "2★+" },
  { value: 3, label: "3★+" },
  { value: 4, label: "4★+" },
  { value: 5, label: "5★" },
];

const SORT_OPTIONS: readonly { id: CustomViewSortBy; label: string }[] = [
  { id: "stars-desc", label: "Stars High → Low" },
  { id: "stars-asc", label: "Stars Low → High" },
  { id: "name-asc", label: "Name A–Z" },
  { id: "used", label: "Most Used" },
  { id: "recent", label: "Recently Updated" },
  { id: "elo", label: "Elo" },
];

const GROUP_OPTIONS: readonly { id: CustomViewGroupMode; label: string; hint: string }[] = [
  {
    id: "selected-vs-other",
    label: "Selected first + Other below",
    hint: "Keeps everything visible while surfacing matching tags/categories at the top and putting the rest in Other.",
  },
  {
    id: "by-tag",
    label: "By Tag",
    hint: "Groups sounds under their primary custom tag, with untagged sounds in Other.",
  },
  {
    id: "by-category",
    label: "By Category",
    hint: "Groups sounds by Core Kit category bucket.",
  },
  {
    id: "none",
    label: "Flat list",
    hint: "Single sorted grid without section dividers.",
  },
];

const MAX_TAGS = 24;
const MAX_VISIBLE_SUGGESTIONS = 18;

const normalizeTag = (raw: string): string => raw.trim().replace(/\s+/g, " ").slice(0, 40);

function CustomViewModalBody({
  initial,
  availableTags,
  availableSources,
  onClose,
  onSave,
  onDelete,
}: Omit<CustomViewModalProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const isEditing = Boolean(initial?.id);
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState(initial?.icon || "✨");
  const [scope, setScope] = useState<CustomViewScope>(initial?.scope ?? "core");
  const [tags, setTags] = useState<string[]>(initial?.tags ? [...initial.tags] : []);
  const [categories, setCategories] = useState<string[]>(
    initial?.categories ? [...initial.categories] : [],
  );
  const [sources, setSources] = useState<string[]>(initial?.sources ? [...initial.sources] : []);
  const [minRating, setMinRating] = useState<number>(initial?.minRating ?? 0);
  const [sortBy, setSortBy] = useState<CustomViewSortBy>(initial?.sortBy ?? "stars-desc");
  const [groupMode, setGroupMode] = useState<CustomViewGroupMode>(
    initial?.groupMode ?? "selected-vs-other",
  );
  const [tagDraft, setTagDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lowerTags = useMemo(() => new Set(tags.map((t) => t.toLowerCase())), [tags]);
  const categorySet = useMemo(() => new Set(categories), [categories]);
  const sourceSet = useMemo(() => new Set(sources), [sources]);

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
    setTags((prev) => {
      const next = [...prev];
      const seen = new Set(next.map((t) => t.toLowerCase()));
      for (const piece of pieces) {
        if (next.length >= MAX_TAGS) break;
        const lower = piece.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        next.push(piece);
      }
      return next;
    });
    setTagDraft("");
  };

  const toggleTag = (tag: string) => {
    const lower = tag.toLowerCase();
    setTags((prev) => {
      if (prev.some((t) => t.toLowerCase() === lower)) {
        return prev.filter((t) => t.toLowerCase() !== lower);
      }
      if (prev.length >= MAX_TAGS) return prev;
      return [...prev, tag];
    });
  };

  const toggleCategory = (catId: string) => {
    setCategories((prev) =>
      prev.includes(catId) ? prev.filter((c) => c !== catId) : [...prev, catId],
    );
  };

  const toggleSource = (src: string) => {
    setSources((prev) => (prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src]));
  };

  const handleTagKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTagsFromRaw(tagDraft);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || saving || deleting) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        ...(initial?.id ? { id: initial.id } : {}),
        name: trimmedName,
        icon: icon.trim() || "✨",
        scope,
        tags,
        categories,
        sources,
        minRating,
        groupMode,
        sortBy,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save custom view");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initial?.id || !onDelete || saving || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete(initial.id);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to delete custom view");
    } finally {
      setDeleting(false);
    }
  };

  const busy = saving || deleting;
  const trimmedDraft = normalizeTag(tagDraft);
  const canAddDraft =
    trimmedDraft.length > 0 && !lowerTags.has(trimmedDraft.toLowerCase()) && tags.length < MAX_TAGS;

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
      <DialogHeader>
        <DialogTitle>
          <span className="inline-flex items-center gap-2">
            <Sparkles aria-hidden className="text-primary-text size-4" />
            {isEditing ? "Edit Custom View" : "New Custom View"}
          </span>
        </DialogTitle>
        <DialogDescription variant="compact">
          Save a Notion-style sidebar view with your own emoji, tag/category focus, star threshold,
          sorting, and grouping.
        </DialogDescription>
      </DialogHeader>

      <div className="flex max-h-[68vh] flex-col gap-3.5 overflow-y-auto pe-1">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[auto_1fr]">
          <div className="flex flex-col gap-1">
            <label htmlFor="custom-view-icon" className="text-label text-xs font-medium">
              Icon
            </label>
            <Input
              id="custom-view-icon"
              size="sm"
              value={icon}
              maxLength={16}
              disabled={busy}
              onChange={(e) => setIcon(e.target.value)}
              placeholder="✨"
              className="w-16 text-center"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="custom-view-name" className="text-label text-xs font-medium">
              View name
            </label>
            <Input
              id="custom-view-name"
              size="sm"
              autoFocus
              value={name}
              maxLength={60}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My Transitions, 5-Star Whooshes"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {EMOJI_PALETTE.map((emoji) => {
            const active = icon === emoji;
            return (
              <button
                key={emoji}
                type="button"
                disabled={busy}
                aria-pressed={active}
                aria-label={`Choose icon ${emoji}`}
                onClick={() => setIcon(emoji)}
                className={cn(
                  "studio-press focus-visible:ring-ring flex size-7 items-center justify-center rounded-md border text-sm transition-colors outline-none focus-visible:ring-2",
                  active
                    ? "border-primary bg-tint"
                    : "border-hairline bg-surface-subtle hover:border-hairline-strong hover:bg-raised-3",
                )}
              >
                {emoji}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-label text-xs font-medium">Scope</span>
          <div className="flex flex-wrap items-center gap-1">
            {SCOPE_OPTIONS.map((opt) => (
              <Button
                key={opt.id}
                type="button"
                variant="choice"
                size="sm"
                disabled={busy}
                aria-pressed={scope === opt.id}
                onClick={() => setScope(opt.id)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label text-xs font-medium">Tags filter / priority tags</span>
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
                  <span>{tag}</span>
                  <button
                    type="button"
                    disabled={busy}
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

          <div className="flex items-center gap-1.5">
            <Input
              type="text"
              size="xs"
              value={tagDraft}
              maxLength={40}
              disabled={busy || tags.length >= MAX_TAGS}
              placeholder="Pick or type a tag and press Enter..."
              aria-label="Add tag to custom view"
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={handleTagKeyDown}
              className="flex-1"
            />
            {canAddDraft && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={busy}
                onClick={() => addTagsFromRaw(tagDraft)}
              >
                <Plus aria-hidden />
                Add
              </Button>
            )}
          </div>

          {filteredSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {filteredSuggestions.map((tag) => {
                const active = lowerTags.has(tag.toLowerCase());
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "studio-press focus-visible:ring-ring text-tag h-5.5 rounded-full border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2",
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
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-label text-xs font-medium">Categories</span>
          <div className="flex flex-wrap items-center gap-1">
            {KIT_CATEGORIES.map((cat) => {
              const active = categorySet.has(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  disabled={busy}
                  title={cat.hint}
                  aria-pressed={active}
                  onClick={() => toggleCategory(cat.id)}
                  className={cn(
                    "studio-press focus-visible:ring-ring text-tag h-6 rounded-md border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2",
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

        {availableSources && availableSources.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-xs font-medium">Sources</span>
            <div className="flex flex-wrap items-center gap-1">
              {availableSources.map((src) => {
                const active = sourceSet.has(src);
                return (
                  <button
                    key={src}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => toggleSource(src)}
                    className={cn(
                      "studio-press focus-visible:ring-ring text-tag h-6 rounded-md border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2",
                      active
                        ? "border-primary/50 bg-tint text-primary-text font-semibold"
                        : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
                    )}
                  >
                    {src}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-label inline-flex items-center gap-1 text-xs font-medium">
            <Star aria-hidden className="text-favorite size-3" />
            Minimum stars
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {RATING_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                type="button"
                variant="choice"
                size="sm"
                disabled={busy}
                aria-pressed={minRating === opt.value}
                onClick={() => setMinRating(opt.value)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-label text-xs font-medium">Sort by</span>
          <div className="flex flex-wrap items-center gap-1">
            {SORT_OPTIONS.map((opt) => (
              <Button
                key={opt.id}
                type="button"
                variant="choice"
                size="sm"
                disabled={busy}
                aria-pressed={sortBy === opt.id}
                onClick={() => setSortBy(opt.id)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-label text-xs font-medium">Group mode</span>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {GROUP_OPTIONS.map((opt) => {
              const active = groupMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  onClick={() => setGroupMode(opt.id)}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary bg-tint text-foreground"
                      : "border-hairline bg-surface-subtle text-label hover:border-hairline-strong hover:text-foreground",
                  )}
                >
                  <span className="text-xs font-semibold">{opt.label}</span>
                  <span className="text-muted-foreground text-tag leading-snug">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DialogFooter className="sm:justify-between">
        <div>
          {isEditing && initial?.id && onDelete && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void handleDelete()}
            >
              {deleting ? (
                <Loader2 aria-hidden className="animate-spin" />
              ) : (
                <Trash2 aria-hidden />
              )}
              Delete view
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || name.trim().length === 0}>
            {saving && <Loader2 aria-hidden className="animate-spin" />}
            {isEditing ? "Save changes" : "Create view"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function CustomViewModal({
  open,
  onOpenChange,
  initial,
  availableTags,
  availableSources,
  onSave,
  onDelete,
}: CustomViewModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {open && (
          <CustomViewModalBody
            key={initial?.id ?? "__new_custom_view__"}
            initial={initial}
            availableTags={availableTags}
            availableSources={availableSources}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
            onDelete={onDelete}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
