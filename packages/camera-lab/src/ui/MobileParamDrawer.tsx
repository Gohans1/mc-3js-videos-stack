import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import { SlidersHorizontal, X } from "lucide-react";
import { memo } from "react";

import {
  LiveOpticsSummary,
  MOBILE_DRAWER_MODAL_ABOVE,
  MOBILE_DRAWER_SNAP_POINTS,
  type ParamControlsProps,
  ParamSlidersBody,
} from "./ParamControls";

export const MobileParamDrawer = memo(function MobileParamDrawer(props: ParamControlsProps) {
  const { engine, preset, params } = props;

  return (
    <Drawer
      side="bottom"
      modalAbove={MOBILE_DRAWER_MODAL_ABOVE}
      snapPoints={MOBILE_DRAWER_SNAP_POINTS}
      defaultSnapPoint={MOBILE_DRAWER_MODAL_ABOVE}
    >
      <DrawerTrigger className="ui-press ui-hover flex h-10 w-full items-center justify-between rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)]">
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>Adjust · {preset.label}</span>
        </span>
        <LiveOpticsSummary engine={engine} params={params} />
      </DrawerTrigger>
      <DrawerBackdrop />
      <DrawerContent className="safe-bottom flex h-[56dvh] w-full flex-col px-4 pt-2 pb-4">
        <DrawerHandle
          aria-label="Resize Adjust Sheet"
          className="mx-auto mb-2.5 block h-1.5 w-10 shrink-0 rounded-full bg-[var(--border-control)]"
        />
        <div className="mb-2 flex shrink-0 items-center justify-between">
          <DrawerTitle className="text-[13px] font-semibold">
            Adjust · {preset.label}
          </DrawerTitle>
          <DrawerClose
            aria-label="Close Adjust Sheet"
            className="ui-press ui-hover grid h-8 w-8 place-items-center rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </DrawerClose>
        </div>
        <div className="scroll-contain min-h-0 flex-1 overflow-y-auto pt-1">
          <ParamSlidersBody {...props} showHeading={false} />
        </div>
      </DrawerContent>
    </Drawer>
  );
});

export default MobileParamDrawer;
