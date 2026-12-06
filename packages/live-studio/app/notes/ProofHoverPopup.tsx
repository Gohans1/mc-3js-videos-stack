import { PreviewCard } from "@base-ui/react/preview-card";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function ProofHoverPopup({
  noteId,
  paired,
  portrait = false,
  side = "left",
  children,
}: {
  noteId: string;
  paired: boolean;
  portrait?: boolean;
  side?: "left" | "right";
  children: ReactNode;
}) {
  return (
    <PreviewCard.Portal>
      <PreviewCard.Positioner
        side={side}
        align="center"
        sideOffset={10}
        collisionPadding={12}
        collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
        className="pointer-events-none isolate z-50"
      >
        <PreviewCard.Popup
          data-note-preview={noteId}
          className={cn(
            "bg-popover text-popover-foreground shadow-float ring-hairline-strong rounded-xl p-2 ring-1",
            portrait
              ? paired
                ? "w-[min(88vw,92dvh)]"
                : "w-[min(88vw,46dvh)]"
              : "w-[min(88vw,144dvh)]",
          )}
        >
          {children}
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  );
}
