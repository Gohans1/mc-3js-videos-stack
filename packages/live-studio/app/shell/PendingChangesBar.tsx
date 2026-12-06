import { AlertTriangle, Check, Copy, FolderOpen, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";

import { Tip } from "../components/Tip";
import { bootData } from "../core/boot";
import {
  confirmDocs,
  createDraftCopy,
  exportPendingDrafts,
  getPendingSnapshot,
  isAutoSave,
  keepMineDocs,
  restoreDraftCopy,
  revertDocs,
  subscribePending,
} from "../core/doc";
import { say, setPref } from "../core/store";

type PendingSnapshot = ReturnType<typeof getPendingSnapshot>;
type PresenceState =
  | { kind: "hidden" }
  | { kind: "entering"; items: PendingSnapshot }
  | { kind: "open"; items: PendingSnapshot }
  | { kind: "exiting"; items: PendingSnapshot };
type PendingAction = "idle" | "confirming" | "reverting" | "keeping";

function downloadDraftCopy(projectId: string, documents: readonly string[], filmName?: string) {
  const data = createDraftCopy(projectId, documents);
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = document.createElement("a");
  const film = filmName?.replace(/[^a-z0-9_-]+/gi, "-") || "studio";
  const date = new Date().toISOString().replace(/[:.]/g, "-");
  link.href = url;
  link.download = `${film}-draft-${date}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say("Draft copy downloaded. Reopen it in Settings → AI & Save.");
}

export function RestoreDraftCopyButton() {
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const projectId = bootData()?.projectId;

  const restore = async (file: File) => {
    if (!projectId) return;
    setLoading(true);
    try {
      const { restored, restoredAudio, overlaps } = await restoreDraftCopy(await file.text(), projectId);
      if (restored) setPref("manualConfirm", true);
      if (restoredAudio) setPref("audioAutoSave", false);
      const summary = restored
        ? `Restored ${restored} ${restored === 1 ? "timeline" : "timelines"} to preview.`
        : "This copy has no new changes to restore.";
      say(overlaps ? `${summary} The copy takes precedence for overlapping edits.` : summary, 6000);
    } catch (error) {
      say(error instanceof Error ? error.message : "Couldn't open the draft copy.", 6000);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void restore(file);
        }}
      />
      <Button
        variant="secondary"
        size="lg"
        aria-label="Open draft copy"
        disabled={loading || !projectId}
        onClick={() => input.current?.click()}
      >
        <FolderOpen data-icon="inline-start" aria-hidden />
        {loading ? "Restoring…" : "Open copy"}
      </Button>
    </>
  );
}

export function PendingChangesBar() {
  const drafts = useSyncExternalStore(subscribePending, getPendingSnapshot, getPendingSnapshot);
  const pending = useMemo(() => drafts.filter((item) => !item.savingAutomatically), [drafts]);
  const [action, setAction] = useState<PendingAction>("idle");
  const hasConflict = pending.some((p) => p.conflict);
  const active =
    pending.length > 0 && (!isAutoSave() || pending.some((item) => item.recovered) || hasConflict);
  const [presence, setPresence] = useState<PresenceState>(() =>
    active ? { kind: "open", items: pending } : { kind: "hidden" },
  );

  if (active) {
    if (presence.kind === "hidden" || presence.kind === "exiting") {
      setPresence({ kind: "entering", items: pending });
    } else if (presence.items !== pending) {
      setPresence({ kind: presence.kind, items: pending });
    }
  } else if (presence.kind === "entering" || presence.kind === "open") {
    setPresence({ kind: "exiting", items: presence.items });
  }

  useEffect(() => {
    if (presence.kind === "entering") {
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() =>
          setPresence((prev) =>
            prev.kind === "entering" ? { kind: "open", items: prev.items } : prev,
          ),
        );
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    if (presence.kind !== "exiting") return;
    const delay = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 240;
    const timer = window.setTimeout(
      () => setPresence((prev) => (prev.kind === "exiting" ? { kind: "hidden" } : prev)),
      delay,
    );
    return () => window.clearTimeout(timer);
  }, [presence.kind]);

  if (presence.kind === "hidden") return null;

  const busy = action !== "idle";
  const items = active ? pending : presence.items;
  const current = bootData();
  const projectId = current?.projectId;
  const documents = items.map((p) => p.name);
  const names = items.map((p) => p.label).join(", ");
  const externalItems = items.filter((p) => p.externalUpdate);
  const conflictItems = items.filter((p) => p.conflict);
  const conflictMode = conflictItems.length > 0;
  const externalNames = externalItems.map((p) => p.label).join(", ");
  const conflictNames = conflictItems.map((p) => p.label).join(", ") || names;
  const draftLabel =
    items.length === 1
      ? `${items[0].label} draft${items[0].recovered ? " recovered" : ""}`
      : `${items.length} unconfirmed · ${names}`;
  const handleConfirm = async () => {
    if (busy || !active) return;
    setAction("confirming");
    try {
      const ok = await confirmDocs(documents);
      if (ok) {
        say(`Confirmed: ${names}`);
      } else if (getPendingSnapshot().some((p) => p.conflict)) {
        say(`Conflict on ${names} — choose Keep Mine, Take Disk, or Copy Draft`, 6000);
      } else {
        say("Couldn't confirm all changes");
      }
    } finally {
      setAction("idle");
    }
  };
  const handleRevert = async () => {
    if (busy || !active) return;
    setAction("reverting");
    try {
      await revertDocs(documents);
      say(conflictMode ? `Took disk version for ${names}` : `Reverted ${names} back to saved files`);
    } finally {
      setAction("idle");
    }
  };
  const handleKeepMine = async () => {
    if (busy || !active) return;
    setAction("keeping");
    try {
      const ok = await keepMineDocs(documents);
      say(ok ? `Kept your edits and saved ${names}` : `Couldn't save ${names}`);
    } finally {
      setAction("idle");
    }
  };
  const handleCopyDraft = async () => {
    if (!active) return;
    const text = exportPendingDrafts();
    try {
      await navigator.clipboard?.writeText(text);
      say("Copied draft JSON to clipboard");
    } catch {
      say("Clipboard unavailable — your draft stays safe in this tab");
    }
  };

  return (
    <Collapsible open={presence.kind === "open"}>
      <CollapsibleContent
        variant="animated"
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && !active) {
            setPresence((prev) => (prev.kind === "exiting" ? { kind: "hidden" } : prev));
          }
        }}
      >
        <div
          role="group"
          aria-label="Unconfirmed Studio changes"
          aria-hidden={!active || undefined}
          inert={!active || undefined}
          className="border-hairline-subtle bg-warn-card/55 flex items-center justify-between gap-2 border-b px-3 py-1 @max-[380px]:px-2"
        >
          {conflictMode ? (
            <Tip
              label={`Couldn't auto-merge ${conflictNames}. Choose Keep Mine to overwrite disk, Take Disk to discard your draft, or Copy Draft first.`}
            >
              <span className="text-warn-text text-ui flex min-w-0 items-center gap-1.5 font-medium">
                <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">Conflict on {conflictNames}</span>
              </span>
            </Tip>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <Tip
                label={`Unconfirmed preview changes (not yet written to files so AI can work freely): ${names}`}
              >
                <span className="text-warn-text text-ui flex min-w-0 items-center gap-1.5 font-medium">
                  <span aria-hidden className="bg-warn size-1.5 shrink-0 rounded-full" />
                  <span className="truncate">{draftLabel}</span>
                </span>
              </Tip>
              {externalItems.length > 0 && (
                <Tip
                  label={`Updated on disk (${externalNames}) while you were drafting — your draft stays intact and merges on Confirm`}
                >
                  <span
                    data-external-update="true"
                    className="border-hairline-strong bg-hairline-subtle text-muted-foreground text-tag shrink-0 rounded-sm border px-1.5 py-0.5 font-medium"
                  >
                    Updated on disk · merges on Confirm
                  </span>
                </Tip>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {conflictMode ? (
              <>
                <Tip label={`Copy your unconfirmed draft (${conflictNames}) as JSON`}>
                  <Button
                    variant="subtle"
                    size="sm"
                    disabled={busy}
                    aria-label="Copy draft JSON to clipboard"
                    onClick={() => void handleCopyDraft()}
                  >
                    <Copy data-icon="inline-start" aria-hidden />
                    Copy Draft
                  </Button>
                </Tip>
                <Tip label={`Discard your draft and reload the disk version (${conflictNames})`}>
                  <Button
                    variant="subtle"
                    size="sm"
                    disabled={busy}
                    aria-label="Take disk version and discard draft"
                    onClick={() => void handleRevert()}
                  >
                    <RotateCcw data-icon="inline-start" aria-hidden />
                    Take Disk
                  </Button>
                </Tip>
                <Tip label={`Overwrite disk with your draft (${conflictNames})`}>
                  <Button
                    variant="warn"
                    size="sm"
                    disabled={busy}
                    aria-label="Keep mine and overwrite disk"
                    onClick={() => void handleKeepMine()}
                  >
                    <Check data-icon="inline-start" aria-hidden />
                    Keep Mine
                  </Button>
                </Tip>
              </>
            ) : (
              <>
                <Tip label="Download a separate copy of your draft">
                  <Button
                    variant="subtle"
                    size="sm"
                    disabled={busy || !projectId}
                    aria-label="Copy pending changes"
                    onClick={() => {
                      if (projectId) downloadDraftCopy(projectId, documents, current?.film?.name);
                    }}
                  >
                    <Copy data-icon="inline-start" aria-hidden />
                    Copy
                  </Button>
                </Tip>
                <Tip label={`Discard unconfirmed changes (${names}) and revert to files on disk`}>
                  <Button
                    variant="subtle"
                    size="sm"
                    disabled={busy}
                    aria-label="Revert pending changes"
                    onClick={() => void handleRevert()}
                  >
                    <RotateCcw data-icon="inline-start" aria-hidden />
                    Revert
                  </Button>
                </Tip>
                <Tip label={`Confirm and write changes to film files (${names})`}>
                  <Button
                    size="sm"
                    disabled={busy}
                    aria-label="Confirm pending changes"
                    onClick={() => void handleConfirm()}
                  >
                    <Check data-icon="inline-start" aria-hidden />
                    Confirm
                  </Button>
                </Tip>
              </>
            )}
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
