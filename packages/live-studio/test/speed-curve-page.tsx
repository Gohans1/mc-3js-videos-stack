import { createRoot } from "react-dom/client";

import { TooltipProvider } from "../app/components/ui/tooltip";
import { createDoc, setAutoSave, undo } from "../app/core/doc";
import { SpeedCurve } from "../app/timeline/SpeedCurve";
import type { SpeedCurveValue } from "../src/speed-curve.mjs";

let previews = 0;
const root = createRoot(document.querySelector("main")!);
const render = () =>
  root.render(
    <TooltipProvider>
      <SpeedCurve
        value={doc.data!.curve}
        doc={doc}
        playhead={0}
        preview={(value) => {
          previews++;
          doc.preview((data) => Object.assign(data, value));
        }}
        save={(value) => doc.edit((data) => Object.assign(data, value))}
      />
    </TooltipProvider>,
  );
const doc = createDoc<SpeedCurveValue>("speed-curve-fixture", { label: "Speed", changed: render });
setAutoSave(false);
await doc.load();

const svg = () => document.querySelector('svg[aria-label="Speed curve editor"]')!;
const point = () => svg().querySelector<SVGGElement>('[aria-label="Speed point 2"]')!;
const event = (type: string, x: number, rate: number) => {
  const rect = svg().getBoundingClientRect();
  return new PointerEvent(type, {
    bubbles: true,
    pointerId: 1,
    clientX: rect.left + ((12 + 256 * x) / 280) * rect.width,
    clientY: rect.top + ((80 - Math.log10(rate) * 64) / 160) * rect.height,
  });
};
Object.assign(window, {
  speedCurve: {
    start: () => point().dispatchEvent(event("pointerdown", 0.5, 1)),
    move: (x: number, rate: number) => svg().dispatchEvent(event("pointermove", x, rate)),
    end: (type = "pointerup") => svg().dispatchEvent(event(type, 0.3, 0.3)),
    key: (key: string) => {
      const slider = point();
      slider.focus();
      slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    },
    read: () => ({ point: doc.data!.curve[1], previews }),
    undo,
    unmount: () => root.unmount(),
    frame: () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  },
});
