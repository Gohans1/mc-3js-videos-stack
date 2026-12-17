import { Button } from "@ui-sdk/react/button";
import { ImageOff, Loader2 } from "lucide-react";
import { type ReactNode, memo, useEffect, useRef, useState } from "react";

interface ShowcaseCardProps {
  ariaLabel: string;
  title: string;
  subtitle?: string;
  thumbUrl: string;
  active: boolean;
  compareB?: boolean;
  loading?: boolean;
  topLeftBadge?: ReactNode;
  topRightBadge?: ReactNode;
  fallbackVisual?: ReactNode;
  onSelect: () => void;
  onPrefetch?: () => void;
}

const CAN_HOVER_PREFETCH =
  typeof window !== "undefined" &&
  window.matchMedia?.("(hover: hover) and (pointer: fine)").matches === true;

export const ShowcaseCard = memo(function ShowcaseCard({
  ariaLabel,
  title,
  subtitle,
  thumbUrl,
  active,
  compareB = false,
  loading = false,
  topLeftBadge,
  topRightBadge,
  fallbackVisual,
  onSelect,
  onPrefetch,
}: ShowcaseCardProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [imgState, setImgState] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete) {
      setImgState(el.naturalWidth > 0 ? "loaded" : "error");
      return;
    }
    setImgState("loading");
  }, [thumbUrl]);

  return (
    <Button
      aria-label={ariaLabel}
      aria-pressed={active}
      data-active={active ? "true" : "false"}
      data-compare-b={compareB ? "true" : "false"}
      onClick={onSelect}
      onPointerEnter={(e) => {
        if (onPrefetch && e.pointerType === "mouse" && CAN_HOVER_PREFETCH) {
          onPrefetch();
        }
      }}
      onFocus={() => {
        onPrefetch?.();
      }}
      className={[
        "showcase-card card-cv-thumb ui-press group relative flex w-full flex-col overflow-hidden rounded-[var(--radius-mid)] border text-left",
        active
          ? "border-[var(--accent-edge)] bg-[var(--accent-surface)] shadow-[0_0_0_1px_var(--accent-edge)]"
          : compareB
            ? "border-[var(--compare-b)] bg-[var(--compare-b-surface)] shadow-[0_0_0_1px_var(--compare-b)]"
            : "border-[var(--border-subtle)] bg-[var(--bg-surface)]",
      ].join(" ")}
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--bg-stage)]">
        {imgState === "loading" && (
          <div aria-hidden="true" className="thumb-skeleton absolute inset-0" />
        )}

        {imgState !== "error" ? (
          <img
            ref={imgRef}
            src={thumbUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setImgState("loaded")}
            onError={() => setImgState("error")}
            className={[
              "showcase-thumb-img block h-full w-full object-cover",
              imgState === "loaded" ? "opacity-100" : "opacity-0",
            ].join(" ")}
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex h-full w-full items-center justify-center bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            {fallbackVisual ?? <ImageOff className="h-5 w-5 opacity-60" />}
          </div>
        )}

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/45 to-transparent"
        />

        {topLeftBadge && (
          <div className="pointer-events-none absolute top-1.5 left-1.5 flex items-center gap-1">
            {topLeftBadge}
          </div>
        )}

        <div className="pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-1">
          {active && loading && (
            <span className="grid h-5 w-5 place-items-center rounded-[var(--radius-inner)] bg-black/75 text-[var(--accent)] backdrop-blur-[4px]">
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
            </span>
          )}
          {topRightBadge}
        </div>

        {active && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-[var(--radius-inner)] bg-black/78 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-[var(--accent)] uppercase backdrop-blur-[4px]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            Active
          </span>
        )}
      </div>

      <div className="flex w-full flex-col gap-0.5 px-2.5 py-2">
        <span className="line-clamp-1 text-[12px] leading-snug font-semibold text-[var(--text-primary)]">
          {title}
        </span>
        {subtitle && (
          <span className="num truncate text-[10.5px] leading-tight text-[var(--text-muted)]">
            {subtitle}
          </span>
        )}
      </div>
    </Button>
  );
});
