
import { LOOK } from "../look";
import { fetchBytes, type FilePart, fileUrl, refusal } from "../files";
import type { Control, Fact } from "../messages";
import { type OpenContext, type Opener, type View, type ViewCommand, ViewerError } from "../session";
import { still, unknownControl } from "./common";

const WAVEFORM_BYTES = 2 * 1024 * 1024;

const ELEMENT_STYLE = "display:block;width:100%;height:100%;object-fit:contain";

function source(context: OpenContext, part: FilePart): string {
  const path = context.record.preview?.[part as "audio" | "video" | "thumb"] ?? "";
  return /^https?:/.test(path) ? path : fileUrl(context.apiBase, context.record.uid, part);
}

async function mediaReason(url: string): Promise<string> {
  try {
    const response = await fetch(url, { headers: { range: "bytes=0-0" } });
    void response.body?.cancel();
    if (!response.ok) return refusal(response.status);
  } catch {
    return "This file cannot be reached right now.";
  }
  return "This file cannot be played here: it may be damaged, or of a kind the browser does not know.";
}

async function openPicture(context: OpenContext): Promise<View> {
  const image = new Image();
  image.style.cssText = ELEMENT_STYLE;
  image.alt = context.record.title;
  const url = source(context, context.record.preview?.thumb ? "thumb" : "file");
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new ViewerError(await mediaReason(url));
  }
  context.signal.throwIfAborted();
  context.surface.host.append(image);
  const facts = [{ key: "pixels", value: `${image.naturalWidth} × ${image.naturalHeight}` }];
  return {
    snapshot: () => ({ ...still, angle: "", angles: [], controls: [], facts }),
    command(command) {
      if (command.type !== "reset") throw new ViewerError(`a picture has no ${command.type}`);
    },
    setTheme: () => {},
    setActive: () => {},
    capture: () => grab(image, image.naturalWidth, image.naturalHeight),
    dispose: () => image.remove(),
  };
}

function grab(element: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(element, 0, 0);
  return { dataUrl: canvas.toDataURL("image/png"), width, height };
}

function waveform(host: HTMLElement, poster: string | undefined, seek: (fraction: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:pointer";
  let peaks: Float32Array | null = null;
  let picture: HTMLImageElement | null = null;
  let position = 0;
  let color: string = LOOK.soft;
  const draw = () => {
    const ratio = Math.min(window.devicePixelRatio, 2);
    const width = Math.max(1, Math.round(host.clientWidth * ratio));
    const height = Math.max(1, Math.round(host.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const g = canvas.getContext("2d")!;
    g.clearRect(0, 0, width, height);
    if (peaks) {
      const bars = Math.floor(width / 3);
      for (let i = 0; i < bars; i++) {
        const from = Math.floor((i * peaks.length) / bars);
        const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / bars));
        let peak = 0;
        for (let k = from; k < to; k++) peak = Math.max(peak, peaks[k]!);
        const tall = Math.max(2, peak * height * 0.7);
        g.fillStyle = i / bars < position ? LOOK.accentLine : color;
        g.fillRect(i * 3, (height - tall) / 2, 2, tall);
      }
    } else {
      if (picture) {
        const tall = (width * picture.naturalHeight) / picture.naturalWidth;
        g.drawImage(picture, 0, (height - tall) / 2, width, tall);
      } else {
        g.fillStyle = color;
        g.fillRect(0, height / 2 - 1, width, 2);
      }
      g.fillStyle = LOOK.accentLine;
      g.fillRect(width * position - ratio, 0, 2 * ratio, height);
    }
  };
  canvas.addEventListener("pointerdown", (event) => {
    const rect = canvas.getBoundingClientRect();
    seek((event.clientX - rect.left) / rect.width);
  });
  const observer = new ResizeObserver(draw);
  observer.observe(host);
  if (poster) {
    const image = new Image();
    image.src = poster;
    void image.decode().then(() => {
      picture = image;
      draw();
    }, () => {});
  }
  return {
    canvas,
    draw,
    at(fraction: number) {
      position = fraction;
      draw();
    },
    theme(next: "light" | "dark") {
      color = next === "dark" ? LOOK.soft : LOOK.light.ink;
      draw();
    },
    fill(samples: Float32Array) {
      peaks = new Float32Array(Math.min(samples.length, 4000));
      const step = samples.length / peaks.length;
      for (let i = 0; i < peaks.length; i++)
        for (let k = Math.floor(i * step); k < (i + 1) * step; k++)
          peaks[i] = Math.max(peaks[i]!, Math.abs(samples[k] ?? 0));
      draw();
    },
    dispose() {
      observer.disconnect();
      canvas.remove();
    },
  };
}

async function decodeInto(context: OpenContext, url: string, fill: (samples: Float32Array) => void) {
  const head = await fetch(url, { headers: { range: "bytes=0-0" }, signal: context.signal });
  void head.body?.cancel();
  const size = Number(head.headers.get("content-range")?.split("/")[1] ?? head.headers.get("content-length"));
  if (!(size <= WAVEFORM_BYTES)) return;
  const bytes = await fetchBytes(url, context.signal, () => {});
  const audio = new OfflineAudioContext(1, 1, 22050);
  const buffer = await audio.decodeAudioData(bytes);
  if (!context.signal.aborted) fill(buffer.getChannelData(0));
}

async function openPlayer(context: OpenContext, part: "audio" | "video"): Promise<View> {
  const url = source(context, part);
  const media = document.createElement(part);
  media.preload = "metadata";
  media.loop = true;
  (media as HTMLVideoElement).playsInline = true;
  const play = () =>
    media.play().catch((error: Error) => {
      if (error.name === "AbortError") return;
      context.warn(
        error.name === "NotAllowedError"
          ? "the browser blocked autoplay; tap the preview to start it"
          : `playback did not start: ${error.message}`,
      );
    });
  const wave =
    part === "audio"
      ? waveform(context.surface.host, context.options.poster, (fraction) => {
          media.currentTime = fraction * media.duration;
          if (media.paused) void play();
        })
      : null;
  const dispose = () => {
    media.pause();
    media.removeAttribute("src");
    media.load();
    media.remove();
    wave?.dispose();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      media.addEventListener("loadedmetadata", () => resolve(), { once: true });
      media.addEventListener("error", () => reject(new Error("media")), { once: true });
      context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true });
      media.src = url;
    });
  } catch (error) {
    dispose();
    context.signal.throwIfAborted();
    throw new ViewerError(await mediaReason(url), { cause: error });
  }

  if (wave) context.surface.host.append(wave.canvas);
  else {
    media.style.cssText = ELEMENT_STYLE;
    context.surface.host.append(media);
  }
  wave?.theme(context.theme);
  if (wave) void decodeInto(context, url, wave.fill).catch((error: Error) => {
    if (!context.signal.aborted) context.warn(`no waveform: ${error.message}`);
  });

  let frame = 0;
  const tick = () => {
    wave?.at(media.currentTime / media.duration);
    context.ticked(media.currentTime, !media.paused);
    frame = media.paused ? 0 : requestAnimationFrame(tick);
  };
  const changed = () => {
    if (!frame) tick();
    context.changed();
  };
  for (const type of ["play", "pause", "seeked", "ratechange"]) media.addEventListener(type, changed);
  media.addEventListener("error", () => context.fail("Playing stopped: the rest of the file could not be read."));
  media.addEventListener("click", () => void (media.paused ? play() : media.pause()));
  if (context.options.autoplay !== false) void play();

  let resume = false;
  const facts: Fact[] = [];
  if (media instanceof HTMLVideoElement)
    facts.push({ key: "pixels", value: `${media.videoWidth} × ${media.videoHeight}` });

  return {
    snapshot() {
      const controls: Control[] = [
        { type: "range", id: "volume", label: "Volume", min: 0, max: 1, step: 0.05, value: media.volume },
      ];
      const duration = Number.isFinite(media.duration) ? media.duration : 0;
      return {
        duration,
        time: media.currentTime,
        playing: !media.paused,
        loop: media.loop,
        rate: media.playbackRate,
        angle: "",
        angles: [],
        controls,
        facts,
      };
    },
    command(command: ViewCommand) {
      if (command.type === "play") return play() as Promise<void>;
      if (command.type === "pause") media.pause();
      else if (command.type === "seek") media.currentTime = Math.max(0, command.time);
      else if (command.type === "rate") media.playbackRate = Math.min(4, Math.max(0.25, command.rate));
      else if (command.type === "loop") media.loop = command.loop;
      else if (command.type === "reset") media.currentTime = 0;
      else if (command.type === "set" && command.id === "volume")
        media.volume = Math.min(1, Math.max(0, Number(command.value)));
      else if (command.type === "set") unknownControl(command.id);
      else throw new ViewerError(`${part} has no ${command.type}`);
    },
    setTheme: (theme) => wave?.theme(theme),
    setActive(active) {
      if (!active) {
        resume = !media.paused;
        media.pause();
        cancelAnimationFrame(frame);
        frame = 0;
      } else if (resume) {
        resume = false;
        void play();
      }
    },
    capture() {
      if (media instanceof HTMLVideoElement) return grab(media, media.videoWidth, media.videoHeight);
      wave!.draw();
      return { dataUrl: wave!.canvas.toDataURL("image/png"), width: wave!.canvas.width, height: wave!.canvas.height };
    },
    dispose() {
      cancelAnimationFrame(frame);
      dispose();
    },
  };
}

export const open: Opener = (context) => {
  const preview = context.record.preview;
  if (preview?.video) return openPlayer(context, "video");
  if (preview?.audio) return openPlayer(context, "audio");
  return openPicture(context);
};
