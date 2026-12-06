import { Star } from "lucide-react";
import { memo, useState } from "react";

import { cn } from "@/lib/utils";

import { Tip } from "../components/Tip";

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

export const StarRatingPicker = memo(function StarRatingPicker({
  rating,
  title,
  onChange,
}: {
  rating: number;
  title: string;
  onChange: (next: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered ?? rating;
  return (
    <span
      role="group"
      aria-label={`Rate ${title} (0 to 5 stars)`}
      onPointerLeave={() => setHovered(null)}
      className="inline-flex flex-none items-center gap-0.5"
    >
      {STAR_VALUES.map((star) => {
        const active = star <= shown;
        const isCurrent = rating === star;
        return (
          <Tip key={star} label={isCurrent ? "Clear rating (0★)" : `Rate ${star}/5★`}>
            <button
              type="button"
              aria-pressed={isCurrent}
              aria-label={isCurrent ? `Clear rating for ${title}` : `Rate ${title} ${star} of 5 stars`}
              onPointerEnter={() => setHovered(star)}
              onClick={() => onChange(isCurrent ? 0 : star)}
              className={cn(
                "focus-visible:ring-ring studio-press inline-flex size-4.5 items-center justify-center rounded-sm transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:size-7",
                active ? "text-favorite" : "text-muted-foreground/45 hover:text-favorite/80",
              )}
            >
              <Star aria-hidden className={cn("size-3", active && "fill-current")} />
            </button>
          </Tip>
        );
      })}
    </span>
  );
});
