import { LOOK } from "./look";
import type { ViewerCommand, ViewerEvent } from "./messages";

const PLAY = "M8 5.5v13l11-6.5z";
const PAUSE = "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z";
const STYLE = `
.bv-transport{position:absolute;left:0;right:0;bottom:0;display:none;align-items:center;gap:4px;padding:0 14px 6px 6px;background:linear-gradient(transparent,${LOOK.shade}b8 40%);color-scheme:dark;color:${LOOK.bright};font:12px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums}
.bv-transport button{all:unset;box-sizing:border-box;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;border-radius:8px}
.bv-transport button:focus-visible,.bv-transport input:focus-visible{outline:2px solid ${LOOK.focus};outline-offset:-4px}
.bv-transport input{flex:1;min-width:0;height:44px;margin:0;accent-color:${LOOK.accentLine};cursor:pointer}
.bv-transport span{min-width:74px;text-align:right}`;

const clock = (seconds: number, tenths: boolean) => {
  if (tenths) return `${(Math.floor(seconds * 10) / 10).toFixed(1)} s`;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export interface Transport {
  hear(event: ViewerEvent): void;
  hide(): void;
  dispose(): void;
}

export function createTransport(root: HTMLElement, send: (command: ViewerCommand) => void): Transport {
  const bar = document.createElement("div");
  bar.className = "bv-transport";
  bar.innerHTML = `<style>${STYLE}</style><button type="button"><svg width="24" height="24" fill="currentColor" aria-hidden="true"><path/></svg></button><input type="range" min="0" step="any" aria-label="Position"><span></span>`;
  const button = bar.querySelector("button")!;
  const icon = bar.querySelector("path")!;
  const slider = bar.querySelector("input")!;
  const label = bar.querySelector("span")!;
  root.append(bar);

  let duration = 0;
  let playing: boolean | null = null;
  let held = false;

  const show = (time: number, isPlaying: boolean) => {
    if (!held) slider.value = String(time);
    const text = `${clock(time, duration < 10)} / ${clock(duration, duration < 10)}`;
    if (label.textContent !== text) label.textContent = text;
    if (playing === isPlaying) return;
    playing = isPlaying;
    icon.setAttribute("d", playing ? PAUSE : PLAY);
    button.setAttribute("aria-label", playing ? "Pause" : "Play");
  };

  button.addEventListener("click", () => send({ type: playing ? "pause" : "play" }));
  slider.addEventListener("input", () => {
    held = true;
    send({ type: "seek", time: Number(slider.value) });
  });
  slider.addEventListener("change", () => (held = false));

  const hide = () => {
    bar.style.display = "none";
    held = false;
  };

  return {
    hide,
    hear(event) {
      if (event.type === "time") show(event.time, event.playing);
      else if (event.type === "state") {
        duration = event.state?.duration ?? 0;
        bar.style.display = duration > 0 ? "flex" : "none";
        slider.max = String(duration);
        if (event.state) show(event.state.time, event.state.playing);
      } else if (event.type === "error") hide();
    },
    dispose: () => bar.remove(),
  };
}
