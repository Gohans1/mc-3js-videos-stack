import { Box, FileCode, Image as ImageIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import type { PropCatalog, PropEntry, PropScope } from "../../src/prop-library";
import { Segmented } from "../components/inspector";
import { onEvent } from "../core/events";

const ModelPreview = lazy(() => import("./PropModelPreview"));
const PROP_REFRESH_MIN_MS = 5000;

type CatalogState =
  | { status: "loading" | "error"; data?: undefined }
  | { status: "ready"; data: PropCatalog };

export function usePropCatalog(active = true) {
  const [state, setState] = useState<CatalogState>({ status: "loading" });
  const lastTextRef = useRef<string | undefined>(undefined);
  const lastFetchAtRef = useRef(0);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => {
    lastFetchAtRef.current = 0;
    setState((current) => (current.status === "error" ? { status: "loading" } : current));
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let inFlight = false;
    const read = async (force: boolean) => {
      if (controller.signal.aborted || document.hidden || inFlight) return;
      const now = Date.now();
      if (
        !force &&
        lastFetchAtRef.current > 0 &&
        now - lastFetchAtRef.current < PROP_REFRESH_MIN_MS
      ) {
        return;
      }
      inFlight = true;
      try {
        const response = await fetch("/api/props", { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load props");
        const text = await response.text();
        if (controller.signal.aborted) return;
        lastFetchAtRef.current = Date.now();
        if (lastTextRef.current === text) return;
        const data: PropCatalog = JSON.parse(text);
        lastTextRef.current = text;
        setState({ status: "ready", data });
      } catch {
        if (!controller.signal.aborted) {
          lastTextRef.current = undefined;
          lastFetchAtRef.current = 0;
          setState({ status: "error" });
        }
      } finally {
        inFlight = false;
      }
    };

    void read(lastTextRef.current === undefined);

    const onRefreshEvent = () => {
      void read(false);
    };
    const onVisibility = () => {
      if (!document.hidden) void read(false);
    };
    window.addEventListener("focus", onRefreshEvent);
    document.addEventListener("visibilitychange", onVisibility);
    const offCode = onEvent("code", onRefreshEvent);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onRefreshEvent);
      document.removeEventListener("visibilitychange", onVisibility);
      offCode();
    };
  }, [active, nonce]);

  return { ...state, refresh };
}

const previewUrl = (scope: PropScope, preview: { path: string; version: string }) =>
  "/api/props/preview?" + new URLSearchParams({ scope, path: preview.path, v: preview.version });

const nameOf = (entry: PropEntry) => entry.id.split("/").at(-1)!.replace(/[_-]/g, " ");

function PropRow({ entry, scope }: { entry: PropEntry; scope: PropScope }) {
  const name = nameOf(entry);
  const image = entry.image && previewUrl(scope, entry.image);
  const model = entry.model && previewUrl(scope, entry.model);
  const path = entry.source ?? entry.model?.path ?? entry.image?.path;
  const Fallback = model ? Box : entry.image ? ImageIcon : FileCode;
  const [failedImage, setFailedImage] = useState<string>();
  const [view, setView] = useState<"image" | "model">("image");
  const imageFailed = image === failedImage;
  const displayedModel = !image || view === "model" ? model : undefined;
  const choice = (
    <>
      <span className="bg-background text-muted-foreground grid size-9 flex-none place-items-center overflow-hidden rounded-md">
        {image && !imageFailed ? (
          <img
            src={image}
            alt=""
            loading="lazy"
            onError={() => setFailedImage(image)}
            className="size-full object-contain"
          />
        ) : (
          <Fallback aria-hidden className="size-4" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="text-ui truncate first-letter:uppercase">{name}</span>
        <span translate="no" className="text-muted-foreground truncate text-xs" title={path}>
          {path}
        </span>
      </span>
    </>
  );
  return (
    <li>
      {model || image ? (
        <Dialog>
          <DialogTrigger
            render={
              <Button
                variant="ghost"
                size="row"
                aria-label={"Preview " + name}
                className="min-h-11 w-full"
              />
            }
          >
            {choice}
          </DialogTrigger>
          <DialogContent className="sm:max-w-xl">
            <DialogTitle className="me-8">{name}</DialogTitle>
            <DialogDescription className="break-all">
              {displayedModel ? entry.model?.path : entry.image?.path}
            </DialogDescription>
            {image && model && (
              <Segmented
                label="Preview type"
                value={view}
                onChange={setView}
                items={[
                  { id: "image", title: "Image" },
                  { id: "model", title: "3D" },
                ]}
              />
            )}
            {displayedModel ? (
              <Suspense fallback={<p role="status">Loading 3D preview…</p>}>
                <ModelPreview key={displayedModel} url={displayedModel} />
              </Suspense>
            ) : imageFailed ? (
              <p role="status">Could not load the image.</p>
            ) : (
              <img
                src={image}
                alt={name}
                onError={() => setFailedImage(image)}
                className="max-h-[65dvh] w-full rounded-md object-contain"
              />
            )}
          </DialogContent>
        </Dialog>
      ) : (
        <div className="flex min-h-11 items-center gap-2 px-1">
          {choice}
          <span className="text-muted-foreground flex-none text-xs">No preview</span>
        </div>
      )}
    </li>
  );
}

export function PropRows({
  entries,
  scope,
  visible,
}: {
  entries: PropEntry[];
  scope: PropScope;
  visible: number;
}) {
  return entries
    .slice(0, visible)
    .map((entry) => <PropRow key={scope + ":" + entry.id} entry={entry} scope={scope} />);
}
