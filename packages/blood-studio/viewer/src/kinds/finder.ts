import type { createCameraLabEngine } from "../../../../camera-lab/src/engine/CameraLabEngine";
import type { GuideId, ViewportLayout, ViewportRect } from "../../../../camera-lab/src/types";

import { LOOK } from "../look";
import type { Control } from "../messages";

type Engine = ReturnType<typeof createCameraLabEngine>;

const GUIDES: readonly { id: GuideId; label: string }[] = [
  { id: "thirds", label: "Rule of thirds" },
  { id: "center", label: "Centre cross" },
  { id: "horizon", label: "Horizon" },
  { id: "safe", label: "Safe frame" },
];

const LEVEL_WITHIN_DEG = 0.5;
const TAP = { withinPx: 6, withinMs: 320 };

const STYLE = `
.bv-finder{position:absolute;inset:0;overflow:hidden;pointer-events:none;font:12px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:${LOOK.ink}}
.bv-pane{position:absolute;overflow:hidden}
.bv-pane>*{position:absolute}
.bv-pane[data-show~=thirds] .bv-thirds,.bv-pane[data-show~=center] .bv-center,.bv-pane[data-show~=horizon] .bv-horizon,.bv-pane[data-show~=safe] .bv-safe{display:block}
.bv-thirds,.bv-center,.bv-horizon,.bv-safe{display:none}
.bv-thirds{inset:0;width:100%;height:100%;stroke:#ffffff80}
.bv-center{left:50%;top:50%;width:24px;height:24px;margin:-12px;stroke:${LOOK.accentLine};stroke-width:1.6}
.bv-horizon{left:50%;top:50%;width:128px;height:2px;margin:-1px -64px;background:linear-gradient(90deg,currentColor 36px,#0000 36px 92px,currentColor 92px);color:${LOOK.bright}}
.bv-horizon[data-level=true]{color:${LOOK.accentLine}}
.bv-horizon output{position:absolute;left:36px;width:56px;top:-6px;line-height:14px;text-align:center;text-shadow:0 0 3px #000,0 0 3px #000}
.bv-safe{inset:7%;border:1px dashed #ffffff80}
.bv-safe::after{content:"";position:absolute;inset:6%;border:1px solid #ffffff59}
.bv-lens{left:8px;bottom:56px;padding:6px 8px;border-radius:7px;background:${LOOK.shade}cc}
.bv-focus{position:absolute;width:48px;height:48px;margin:-24px;box-sizing:border-box;border:2px solid ${LOOK.bright};border-radius:50%;box-shadow:0 0 0 1px #0b0b0cb3}`;

const PANE = `<svg class="bv-thirds" viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true"><path d="M1 0V3M2 0V3M0 1H3M0 2H3" fill="none" vector-effect="non-scaling-stroke"/></svg><div class="bv-safe"></div><svg class="bv-center" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V9M12 15V20M4 12H9M15 12H20" fill="none"/></svg><div class="bv-horizon"><output></output></div><span class="bv-lens"></span>`;

class Pane {
  readonly element = document.createElement("div");
  private readonly horizon: HTMLElement;
  private readonly roll: HTMLElement;
  private readonly lens: HTMLElement;

  constructor(parent: HTMLElement) {
    this.element.className = "bv-pane";
    this.element.innerHTML = PANE;
    this.horizon = this.element.querySelector(".bv-horizon")!;
    this.roll = this.horizon.querySelector("output")!;
    this.lens = this.element.querySelector(".bv-lens")!;
    parent.append(this.element);
  }

  place(rect: ViewportRect | null, { width, height }: ViewportLayout) {
    const { style } = this.element;
    style.display = rect ? "block" : "none";
    if (!rect) return;
    style.left = `${(rect.x / width) * 100}%`;
    style.top = `${((height - rect.y - rect.h) / height) * 100}%`;
    style.width = `${(rect.w / width) * 100}%`;
    style.height = `${(rect.h / height) * 100}%`;
  }

  tell(name: string, { mm, fstop, rollDeg }: { mm: number; fstop: number; rollDeg: number }) {
    this.lens.textContent = `${name}${Math.round(mm)} mm, f/${fstop.toFixed(1)}`;
    this.horizon.style.transform = `rotate(${(-rollDeg).toFixed(2)}deg)`;
    this.horizon.dataset.level = String(Math.abs(rollDeg) < LEVEL_WITHIN_DEG);
    this.roll.textContent = `${rollDeg >= 0 ? "+" : "−"}${Math.abs(rollDeg).toFixed(1)}°`;
  }
}

/** Where in the camera's own picture somebody pressed, from -1 to 1, or `null` outside it. */
export function inPicture(x: number, y: number, width: number, height: number, layout: ViewportLayout): [number, number] | null {
  const { cameraA: pane } = layout;
  const across = ((x / width) * layout.width - pane.x) / pane.w;
  const up = (((height - y) / height) * layout.height - pane.y) / pane.h;
  return across >= 0 && across <= 1 && up >= 0 && up <= 1 ? [across * 2 - 1, up * 2 - 1] : null;
}

/** Lines, lens and focus over the picture of a camera, as a viewfinder shows them. */
export function createFinder(host: HTMLElement, canvas: HTMLCanvasElement, engine: Engine, changed: () => void) {
  const root = document.createElement("div");
  root.className = "bv-finder";
  const style = document.createElement("style");
  style.textContent = STYLE;
  root.append(style);
  const first = new Pane(root);
  const second = new Pane(root);
  host.append(root);

  const draw = (telemetry: ReturnType<Engine["getTelemetry"]>) => {
    const { layout, compareTelemetry, viewMode } = telemetry;
    const compared = Boolean(compareTelemetry && layout.cameraB);
    first.place(viewMode === "director" && !compared ? null : layout.cameraA, layout);
    second.place(compared ? layout.cameraB! : null, layout);
    first.tell(compared ? "A: " : "", telemetry);
    if (compareTelemetry) second.tell("B: ", compareTelemetry);
  };
  const show = () => {
    first.element.dataset.show = engine.getState().guides.join(" ");
    draw(engine.getTelemetry());
  };
  const stopFrames = engine.subscribeFrame(draw);
  show();

  let pressed: PointerEvent | null = null;
  const press = (event: PointerEvent) => {
    pressed = event;
  };
  const lift = (event: PointerEvent) => {
    const start = pressed;
    pressed = null;
    if (!start || event.timeStamp - start.timeStamp > TAP.withinMs) return;
    if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > TAP.withinPx) return;
    const { viewMode, compareEnabled } = engine.getState();
    if (viewMode === "director" && !compareEnabled) return;
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const at = inPicture(x, y, box.width, box.height, engine.getTelemetry().layout);
    if (!at || engine.tapFocus(...at) === null) return;
    const ring = document.createElement("div");
    ring.className = "bv-focus";
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    root.append(ring);
    void ring.animate({ opacity: [0, 1, 1, 0], scale: ["1.3", "1", "1", "1"] }, { duration: 900, easing: "ease-out" }).finished.finally(() => ring.remove());
    changed();
  };
  canvas.addEventListener("pointerdown", press);
  canvas.addEventListener("pointerup", lift);

  return {
    get controls(): Control[] {
      const { guides } = engine.getState();
      return GUIDES.map(({ id, label }) => ({ type: "toggle", id: `guide-${id}`, label, value: guides.includes(id) }));
    },
    set(control: string, value: boolean): boolean {
      const guide = GUIDES.find(({ id }) => control === `guide-${id}`)?.id;
      if (!guide) return false;
      const others = engine.getState().guides.filter((id) => id !== guide);
      engine.setGuides(value ? [...others, guide] : others);
      return true;
    },
    show,
    dispose() {
      stopFrames();
      canvas.removeEventListener("pointerdown", press);
      canvas.removeEventListener("pointerup", lift);
      root.remove();
    },
  };
}
