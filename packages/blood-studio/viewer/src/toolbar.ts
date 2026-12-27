import { LOOK } from "./look";
import type { Control, CopyText, ViewerCommand, ViewerEvent, ViewerState } from "./messages";

const EXPAND = "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5";
const COPIED_FOR_MS = 1500;
const STYLE = `
.bv-tools{position:absolute;inset:8px 8px auto;display:none;gap:6px;align-items:flex-start;pointer-events:none;color-scheme:dark;color:${LOOK.ink};font:12px/1 system-ui,sans-serif}
.bv-tools>*{pointer-events:auto}
.bv-tools button{all:unset;box-sizing:border-box;height:28px;padding:0 10px;display:grid;place-items:center;border-radius:7px;cursor:pointer;color:${LOOK.ink};transition:background .12s,color .12s}
@media (hover:hover){.bv-tools button:hover{background:#ffffff1c;color:${LOOK.bright}}}
.bv-tools button[aria-pressed=true],.bv-tools button[aria-expanded=true]{background:${LOOK.accent};color:${LOOK.bright}}
.bv-tools :focus-visible{outline:2px solid ${LOOK.focus};outline-offset:1px}
.bv-group{display:flex;gap:2px;border-radius:7px;background:${LOOK.shade}cc}
.bv-right{margin-left:auto}
@media (max-width:480px){.bv-tools{gap:4px}.bv-tools .bv-group button{padding:0 5px}}
.bv-sheet{position:absolute;top:36px;right:0;width:min(280px,100%);max-height:var(--bv-room);overflow:auto;overscroll-behavior:contain;box-sizing:border-box;padding:12px 14px;border-radius:10px;background:${LOOK.sheet}f2;box-shadow:0 8px 28px #0008}
.bv-sheet{transform-origin:top right;transition:opacity .2s ease-out,scale .2s ease-out,display .2s allow-discrete}
.bv-sheet[hidden]{display:none;opacity:0;scale:.97;pointer-events:none;transition-duration:.15s}
@starting-style{.bv-sheet:not([hidden]){opacity:0;scale:.97}}
@media (prefers-reduced-motion:reduce){.bv-sheet{scale:1!important}}
.bv-sheet label{display:grid;grid-template-columns:1fr auto;gap:6px 10px;align-items:center;min-height:28px;margin:4px 0;color:${LOOK.ink}}
.bv-sheet .bv-wide{width:100%;height:36px;place-items:center start}
.bv-sheet output{color:${LOOK.soft};font-variant-numeric:tabular-nums}
.bv-sheet input[type=range]{grid-column:1/-1;width:100%;height:20px;margin:0;accent-color:${LOOK.focus};cursor:pointer}
.bv-sheet input[type=checkbox]{width:16px;height:16px;margin:0;accent-color:${LOOK.accentLine};cursor:pointer}
.bv-sheet select{max-width:160px;height:28px;padding:0 6px;border:0;border-radius:7px;background:${LOOK.field};color:${LOOK.ink};font:inherit;cursor:pointer}`;

export interface Toolbar {
  hear(event: ViewerEvent): void;
  hide(): void;
  dispose(): void;
}

function digits(control: Extract<Control, { type: "range" }>): string {
  const places = control.step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(control.step)));
  return control.value.toFixed(places);
}

interface Row {
  element: HTMLElement;
  update(control: Control): void;
}

function rowFor(control: Control, set: (value: number | string | boolean) => void): Row {
  const label = document.createElement("label");
  label.append(control.label);
  if (control.type === "choice") {
    const select = document.createElement("select");
    for (const option of control.options) select.append(new Option(option.label, option.id));
    select.addEventListener("change", () => set(select.value));
    label.append(select);
    return { element: label, update: (next) => next.type === "choice" && (select.value = next.value) };
  }
  const input = document.createElement("input");
  if (control.type === "toggle") {
    input.type = "checkbox";
    input.addEventListener("change", () => set(input.checked));
    label.append(input);
    return { element: label, update: (next) => next.type === "toggle" && (input.checked = next.value) };
  }
  const output = document.createElement("output");
  input.type = "range";
  // The label itself names `output`, which comes first in it.
  input.setAttribute("aria-label", control.label);
  input.min = String(control.min);
  input.max = String(control.max);
  input.step = String(control.step);
  input.addEventListener("input", () => {
    output.textContent = digits({ ...control, value: Number(input.value) });
    set(Number(input.value));
  });
  label.append(output, input);
  return {
    element: label,
    update(next) {
      if (next.type !== "range") return;
      input.value = String(next.value);
      output.textContent = digits(next);
    },
  };
}

const RATES = [0.25, 0.5, 1, 1.5, 2];

/** What the sheet offers: the item's own settings, then how its time runs. */
function settingsOf(state: ViewerState): Control[] {
  if (state.duration <= 0) return state.controls;
  return [
    ...state.controls,
    { type: "choice", id: "playback-rate", label: "Speed", value: String(state.rate), options: RATES.map((rate) => ({ id: String(rate), label: `${rate}×` })) },
    { type: "toggle", id: "playback-loop", label: "Loop", value: state.loop },
  ];
}

function commandFor(id: string, value: number | string | boolean): ViewerCommand {
  if (id === "playback-rate") return { type: "rate", rate: Number(value) };
  if (id === "playback-loop") return { type: "loop", loop: Boolean(value) };
  return { type: "set", id, value };
}

/** Everything an item can be looked at with besides its time: where from, its settings, how large. */
export function createToolbar(root: HTMLElement, send: (command: ViewerCommand) => void, canFill: boolean): Toolbar {
  const bar = document.createElement("div");
  bar.className = "bv-tools";
  const style = document.createElement("style");
  style.textContent = STYLE;
  const angles = document.createElement("div");
  angles.className = "bv-group";
  angles.setAttribute("role", "group");
  angles.setAttribute("aria-label", "View from");
  const right = document.createElement("div");
  right.className = "bv-group bv-right";
  const adjust = document.createElement("button");
  adjust.type = "button";
  adjust.textContent = "Adjust";
  const sheet = document.createElement("div");
  sheet.className = "bv-sheet";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy";
  const texts = document.createElement("div");
  texts.className = "bv-sheet";
  right.append(copy, adjust);
  if (canFill) {
    const fill = document.createElement("button");
    fill.type = "button";
    fill.title = "Full screen";
    fill.setAttribute("aria-label", "Full screen");
    fill.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${EXPAND}"/></svg>`;
    fill.addEventListener("click", () => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()));
    right.append(fill);
  }
  bar.append(style, angles, right, sheet, texts);
  root.append(bar);

  let shape = "";
  let rows = new Map<string, Row>();

  let latest: CopyText[] = [];

  const open = (wanted: HTMLElement | null) => {
    for (const [button, part] of [[adjust, sheet], [copy, texts]] as const) {
      part.hidden = part !== wanted;
      button.setAttribute("aria-expanded", String(part === wanted));
      part.style.setProperty("--bv-room", `${root.clientHeight - 100}px`);
    }
  };
  adjust.addEventListener("click", () => open(sheet.hidden ? sheet : null));
  copy.addEventListener("click", () => open(texts.hidden ? texts : null));
  open(null);

  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "bv-wide";
  reset.textContent = "Reset";
  reset.addEventListener("click", () => send({ type: "reset" }));

  const copyButton = ({ id, label }: CopyText) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bv-wide";
    button.textContent = label;
    button.addEventListener("click", async () => {
      const text = latest.find((one) => one.id === id)?.text;
      if (text === undefined) return;
      const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
      button.textContent = copied ? "✓ Copied" : "Not copied: allow the clipboard";
      window.setTimeout(() => {
        button.textContent = label;
      }, COPIED_FOR_MS);
    });
    return button;
  };

  const build = (state: ViewerState, controls: Control[]) => {
    angles.replaceChildren(
      ...state.angles.map(({ id, label }) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.id = id;
        button.textContent = label;
        button.addEventListener("click", () => send({ type: "angle", id }));
        return button;
      }),
    );
    rows = new Map(controls.map((control) => [control.id, rowFor(control, (value) => send(commandFor(control.id, value)))]));
    sheet.replaceChildren(...[...rows.values()].map((row) => row.element), reset);
    angles.style.display = state.angles.length ? "flex" : "none";
    adjust.style.display = controls.length ? "grid" : "none";
    texts.replaceChildren(...latest.map(copyButton));
    copy.style.display = latest.length ? "grid" : "none";
    if (!controls.length || (!latest.length && !texts.hidden)) open(null);
  };

  const show = (state: ViewerState) => {
    latest = state.copies ?? [];
    const controls = settingsOf(state);
    const next = JSON.stringify([
      latest.map((c) => c.id),
      state.uid,
      state.angles,
      controls.map((c) => [c.id, c.type, c.type === "choice" ? c.options : 0]),
    ]);
    if (next !== shape) {
      shape = next;
      build(state, controls);
    }
    for (const button of angles.children) button.setAttribute("aria-pressed", String((button as HTMLElement).dataset.id === state.angle));
    for (const control of controls) {
      const row = rows.get(control.id);
      if (row && !(control.type === "range" && row.element.contains(document.activeElement) && row.element.matches(":active"))) row.update(control);
    }
    bar.style.display = "flex";
  };

  const hide = () => {
    bar.style.display = "none";
    shape = "";
    open(null);
  };

  return {
    hide,
    hear(event) {
      if (event.type === "state") {
        if (event.state) show(event.state);
        else hide();
      } else if (event.type === "error") hide();
    },
    dispose: () => bar.remove(),
  };
}
