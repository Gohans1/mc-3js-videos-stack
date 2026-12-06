import type WaveSurfer from "wavesurfer.js";
import type { Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import { createDragStream } from "wavesurfer.js/dist/reactive/drag-stream.js";

import { fitWaveformSelection } from "./voice-region-view";

export function bindVoiceRegionSelection(
  wave: WaveSurfer,
  region: Region,
  enabled: () => boolean,
  commit: (region: Region) => void,
) {
  const wrapper = wave.getWrapper();
  const stream = createDragStream(wrapper);
  const duration = wave.getDuration();
  let gesture: { anchor: number; pointer: number; start: number; end: number } | undefined;

  function timeAt(clientX: number) {
    const { left, width } = wrapper.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - left) / width) * duration));
  }

  function draw(clientX: number, anchor: number) {
    const cursor = timeAt(clientX);
    const [start, end] = fitWaveformSelection(
      Math.min(anchor, cursor),
      Math.max(anchor, cursor),
      duration,
    );
    region.setOptions({ start, end });
  }

  function update() {
    if (!gesture || !enabled()) return;
    const scroll = wave.getScroll();
    const left = wrapper.getBoundingClientRect().left + scroll;
    const right = left + wave.getWidth();
    const overflow = gesture.pointer - Math.max(left, Math.min(right, gesture.pointer));
    if (overflow) wave.setScroll(scroll + overflow);
    draw(gesture.pointer, gesture.anchor);
  }

  function cancel() {
    if (!gesture) return;
    const { start, end } = gesture;
    gesture = undefined;
    region.setOptions({ start, end });
  }

  let existingEdit: { pointerId: number; start: number; end: number } | undefined;

  function rememberEdit(event: PointerEvent) {
    const element = region.element;
    if (
      event.isPrimary &&
      event.button === 0 &&
      enabled() &&
      element &&
      event.composedPath().includes(element)
    ) {
      existingEdit = { pointerId: event.pointerId, start: region.start, end: region.end };
    }
  }

  function finishEdit(event: PointerEvent) {
    if (existingEdit?.pointerId === event.pointerId) existingEdit = undefined;
  }

  function cancelPointer(event: PointerEvent) {
    cancel();
    if (existingEdit?.pointerId !== event.pointerId) return;
    const { start, end } = existingEdit;
    existingEdit = undefined;
    region.setOptions({ start, end });
  }

  const offDrag = stream.signal.subscribe((event) => {
    if (event?.clientX === undefined) return;
    if (event.type === "start") {
      if (!enabled()) return;
      gesture = {
        anchor: timeAt(event.clientX),
        pointer: event.clientX,
        start: region.start,
        end: region.end,
      };
    } else if (gesture && event.type === "move") {
      gesture.pointer = event.clientX;
      update();
    } else if (gesture && event.type === "end") {
      const { anchor } = gesture;
      if (!enabled()) return cancel();
      gesture = undefined;
      draw(event.clientX, anchor);
      commit(region);
    }
  });
  const offScroll = wave.on("scroll", update);
  wrapper.addEventListener("pointerdown", rememberEdit, true);
  window.addEventListener("pointerup", finishEdit);
  window.addEventListener("pointercancel", cancelPointer, true);
  return () => {
    wrapper.removeEventListener("pointerdown", rememberEdit, true);
    window.removeEventListener("pointerup", finishEdit);
    window.removeEventListener("pointercancel", cancelPointer, true);
    offScroll();
    offDrag();
    stream.cleanup();
  };
}
