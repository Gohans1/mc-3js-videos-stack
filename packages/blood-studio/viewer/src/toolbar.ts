import { LOOK } from "./look";
import type { Control, ViewerCommand, ViewerEvent, ViewerState } from "./messages";

const EXPAND = "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5";
const STYLE = `
.bv-tools{position:absolute;inset:8px 8px auto;display:none;gap:6px;align-items:flex-start;pointer-events:none;color-scheme:dark;color:${LOOK.ink};font:12px/1 system-ui,sans-serif}
.bv-tools>*{pointer-events:auto}
.bv-tools button{all:unset;box-sizing:border-box;height:28px;padding:0 10px;display:grid;place-items:center;border-radius:7px;cursor:pointer;color:${LOOK.ink};transition:background .12s,color .12s}
.bv-tools button:hover{background:#ffffff1c;color:${LOOK.bright}}
.bv-tools button[aria-pressed=true],.bv-tools button[aria-expanded=true]{background:${LOOK.accent};color:${LOOK.bright}}
.bv-tools :focus-visible{outline:2px solid ${LOOK.focus};outline-offset:1px}
.bv-group{display:flex;gap:2px;border-radius:7px;background:${LOOK.shade}cc}
.bv-right{margin-left:auto}
.bv-sheet{position:absolute;top:36px;right:0;width:min(280px,100%);max-height:var(--bv-room);overflow:auto;box-sizing:border-box;padding:12px 14px;border-radius:10px;background:${LOOK.sheet}f2;box-shadow:0 8px 28px #0008}
.bv-sheet{transform-origin:top right;transition:opacity .2s ease-out,scale .2s ease-out,display .2s allow-discrete}
.bv-sheet[hidden]{display:none;opacity:0;scale:.97;pointer-events:none;transition-duration:.15s}
@starting-style{.bv-sheet:not([hidden]){opacity:0;scale:.97}}
@media (prefers-reduced-motion:reduce){.bv-sheet{scale:1!important}}
.bv-sheet label{display:grid;grid-template-columns:1fr auto;gap:6px 10px;align-items:center;min-height:28px;margin:4px 0;color:${LOOK.ink}}
.bv-sheet output{color:${LOOK.soft};font-variant-numeric:tabular-nums}
.bv-sheet input[type=range]{grid-column:1/-1;width:100%;height:20px;margin:0;accent-color:${LOOK.accentLine};cursor:pointer}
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
  right.append(adjust);
  if (canFill) {
    const fill = document.createElement("button");
    fill.type = "button";
    fill.title = "Full screen";
    fill.setAttribute("aria-label", "Full screen");
    fill.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${EXPAND}"/></svg>`;
    fill.addEventListener("click", () => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()));
    right.append(fill);
  }
  bar.append(style, angles, right, sheet);
  root.append(bar);

  let shape = "";
  let rows = new Map<string, Row>();

  const open = (shown: boolean) => {
    sheet.hidden = !shown;
    adjust.setAttribute("aria-expanded", String(shown));
    sheet.style.setProperty("--bv-room", `${root.clientHeight - 100}px`);
  };
  adjust.addEventListener("click", () => open(sheet.hidden));
  open(false);

  const build = (state: ViewerState) => {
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
    rows = new Map(state.controls.map((control) => [control.id, rowFor(control, (value) => send({ type: "set", id: control.id, value }))]));
    sheet.replaceChildren(...[...rows.values()].map((row) => row.element));
    angles.style.display = state.angles.length ? "flex" : "none";
    adjust.style.display = state.controls.length ? "grid" : "none";
    if (!state.controls.length) open(false);
  };

  const show = (state: ViewerState) => {
    const next = JSON.stringify([
      state.uid,
      state.angles,
      state.controls.map((c) => [c.id, c.type, c.type === "choice" ? c.options : 0]),
    ]);
    if (next !== shape) {
      shape = next;
      build(state);
    }
    for (const button of angles.children) button.setAttribute("aria-pressed", String((button as HTMLElement).dataset.id === state.angle));
    for (const control of state.controls) {
      const row = rows.get(control.id);
      if (row && !(control.type === "range" && row.element.contains(document.activeElement) && row.element.matches(":active"))) row.update(control);
    }
    bar.style.display = "flex";
  };

  const hide = () => {
    bar.style.display = "none";
    shape = "";
    open(false);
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
