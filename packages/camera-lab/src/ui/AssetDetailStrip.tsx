import { Button } from "@ui-sdk/react/button";
import { ArrowLeft, Check, Copy } from "lucide-react";

import { ASSET_BY_ID, buildAssetImportSnippet } from "../assets/catalog";
import type { AssetMeta } from "../assets/types";
import type { AssetTelemetry } from "../types";
import { formatAssetAiCopy, formatAssetBounds } from "./aiCopy";

interface AssetDetailStripProps {
  activeAsset: AssetMeta;
  assetTelemetry: AssetTelemetry | null;
  fromSetId: string | null;
  copiedSnippet: boolean;
  onJumpToProp: (id: string, sourceSetId: string) => void;
  onBackToSet: (setId: string) => void;
  onCopySnippet: (snippet: string, label: string) => void;
}

export function AssetDetailStrip({
  activeAsset,
  assetTelemetry,
  fromSetId,
  copiedSnippet,
  onJumpToProp,
  onBackToSet,
  onCopySnippet,
}: AssetDetailStripProps) {
  const fromSet = fromSetId ? ASSET_BY_ID[fromSetId] : null;
  const activeBounds =
    assetTelemetry && assetTelemetry.assetId === activeAsset.id && !assetTelemetry.loading
      ? assetTelemetry.boundsMeters
      : null;
  const snippet = formatAssetAiCopy(
    activeAsset,
    buildAssetImportSnippet(activeAsset),
    activeBounds,
  );
  const includedItems = (activeAsset.includedItemIds ?? [])
    .map((id) => ASSET_BY_ID[id])
    .filter((item): item is AssetMeta => Boolean(item));

  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5 py-2.5">
      {fromSet && activeAsset.scale === "prop" && (
        <Button
          aria-label={`Back to ${fromSet.label}`}
          onClick={() => onBackToSet(fromSet.id)}
          className="ui-press ui-hover mb-2 inline-flex h-6 items-center gap-1 rounded-[var(--radius-inner)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] px-2 text-[10.5px] font-semibold text-[var(--text-primary)]"
        >
          <ArrowLeft aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
          Back to {fromSet.label}
        </Button>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
            {activeAsset.label}
          </span>
          <span className="shrink-0 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--text-muted)] uppercase">
            {activeAsset.scale === "set" ? "Set" : "Prop"}
          </span>
        </div>

        <Button
          aria-label="Copy Import Snippet"
          onClick={() => onCopySnippet(snippet, activeAsset.label)}
          className="ui-press ui-hover inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)]"
        >
          {copiedSnippet ? (
            <Check aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
          ) : (
            <Copy aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
          )}
          <span>Copy Import</span>
        </Button>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-muted)]">
        <span className="font-mono text-[var(--text-secondary)]">
          film-props/{activeAsset.subpath}
        </span>
        <span>·</span>
        <span className="font-mono">{activeAsset.factory}()</span>
        {activeBounds && (
          <>
            <span>·</span>
            <span className="num font-mono text-[var(--accent)]">
              {formatAssetBounds(activeBounds)} m
            </span>
          </>
        )}
      </div>

      {includedItems.length > 0 && (
        <div className="mt-2">
          <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
            Inside this set ({includedItems.length})
          </div>
          <div className="scroll-contain flex max-h-16 flex-wrap gap-1 overflow-y-auto">
            {includedItems.map((item) => (
              <Button
                key={item.id}
                aria-label={`Inspect ${item.label} inside set`}
                onClick={() => onJumpToProp(item.id, activeAsset.id)}
                className="ui-press ui-hover h-6 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {item.label}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
