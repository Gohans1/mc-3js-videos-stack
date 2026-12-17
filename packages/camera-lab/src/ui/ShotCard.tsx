import { memo } from "react";

import { getCameraThumbUrl } from "../thumbs";
import type { ShotPreset } from "../types";
import { ShowcaseCard } from "./ShowcaseCard";
import { ShotGlyph } from "./ShotGlyph";

interface ShotCardProps {
  preset: ShotPreset;
  active: boolean;
  compareB: boolean;
  onSelect: (preset: ShotPreset) => void;
}

export const ShotCard = memo(function ShotCard({
  preset,
  active,
  compareB,
  onSelect,
}: ShotCardProps) {
  const topLeftBadge = compareB ? (
    <span className="rounded-[var(--radius-inner)] bg-[var(--compare-b)] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-[var(--accent-ink)] uppercase">
      B
    </span>
  ) : null;

  const topRightBadge = preset.badge ? (
    <span
      aria-hidden="true"
      className={[
        "num rounded-[var(--radius-inner)] px-1.5 py-0.5 text-[9.5px] leading-none font-semibold tracking-tight backdrop-blur-[4px]",
        active
          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
          : compareB
            ? "bg-[var(--compare-b)] text-[var(--accent-ink)]"
            : "bg-black/72 text-[var(--text-primary)]",
      ].join(" ")}
    >
      {preset.badge}
    </span>
  ) : null;

  return (
    <ShowcaseCard
      ariaLabel={preset.label}
      title={preset.label}
      subtitle={`${preset.durationSec.toFixed(1)}s · ${preset.category}`}
      thumbUrl={getCameraThumbUrl(preset.id)}
      active={active}
      compareB={compareB}
      topLeftBadge={topLeftBadge}
      topRightBadge={topRightBadge}
      fallbackVisual={<ShotGlyph glyph={preset.glyph} />}
      onSelect={() => onSelect(preset)}
    />
  );
});
