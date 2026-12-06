import type { ExternalAuditionSource } from "./audition-controller";

type SectionKind = "original" | "edited";

interface SectionRange {
  from: number;
  to: number;
  duration: number;
  repeat: boolean;
}

interface SectionHandle extends ExternalAuditionSource {
  url: string;
  setRepeat: (repeat: boolean) => void;
  pending: () => boolean;
}

type SectionState =
  | { kind: "loading"; at: number }
  | { kind: "paused"; buffer: AudioBuffer; at: number }
  | {
      kind: "playing";
      buffer: AudioBuffer;
      node: AudioBufferSourceNode;
      offset: number;
      startedAt: number;
    }
  | { kind: "stopped" };

export function createVoiceSectionAudition({
  getContext,
  attach,
  release,
  reportError,
}: {
  getContext: () => AudioContext;
  attach: (source: ExternalAuditionSource) => void;
  release: (source: ExternalAuditionSource, keepTarget?: boolean) => void;
  reportError: () => void;
}) {
  const cache = new Map<SectionKind, { url: string; buffer: AudioBuffer }>();
  let active: SectionHandle | null = null;

  function resumeContext() {
    const ctx = getContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    return ctx;
  }

  function play(kind: SectionKind, id: string, url: string, range: SectionRange) {
    if (active?.id === id && active.url === url) {
      active.toggle();
      return;
    }

    const ctx = resumeContext();
    const request = new AbortController();
    let { from, repeat, to } = range;
    let state: SectionState = { kind: "loading", at: from };

    function currentTime() {
      if (state.kind === "stopped") return from;
      if (state.kind !== "playing") return state.at;
      const played = state.offset + Math.max(0, ctx.currentTime - state.startedAt);
      return repeat ? from + ((played - from) % (to - from)) : Math.min(to, played);
    }

    function disconnect(node: AudioBufferSourceNode) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }

    function start(buffer: AudioBuffer, offset: number) {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      const startedAt = ctx.currentTime;
      const offsetSample = Math.round(offset * buffer.sampleRate);
      const snappedOffset = offsetSample / buffer.sampleRate;
      if (repeat) {
        node.loop = true;
        node.loopStart = from;
        node.loopEnd = to;
        node.start(startedAt, snappedOffset);
      } else {
        const endSample = Math.round(to * buffer.sampleRate);
        node.start(startedAt, snappedOffset, (endSample - offsetSample) / buffer.sampleRate);
      }
      state = { kind: "playing", buffer, node, offset: snappedOffset, startedAt };
      node.onended = () => {
        node.disconnect();
        if (state.kind !== "playing" || state.node !== node) return;
        state = { kind: "paused", buffer, at: to };
        release(handle, true);
      };
      attach(handle);
    }

    function seek(seconds: number) {
      const at = Math.min(to, Math.max(from, seconds));
      if (state.kind === "loading" || state.kind === "paused") {
        state.at = at;
        return;
      }
      if (state.kind !== "playing") return;
      const { buffer, node } = state;
      disconnect(node);
      if (at < to || repeat) {
        start(buffer, at < to ? at : from);
      } else {
        state = { kind: "paused", buffer, at: to };
        release(handle, true);
      }
    }

    const handle: SectionHandle = {
      id,
      url,
      duration: range.duration,
      currentTime,
      isPlaying: () => state.kind === "playing",
      pending: () => state.kind === "loading",
      toggle() {
        if (state.kind === "loading") {
          handle.stop();
          release(handle);
        } else if (state.kind === "playing") {
          const at = currentTime();
          const { buffer, node } = state;
          disconnect(node);
          state = { kind: "paused", buffer, at };
          release(handle, true);
        } else if (state.kind === "paused") {
          start(state.buffer, state.at < to ? state.at : from);
        }
      },
      seek,
      stop() {
        request.abort();
        if (state.kind === "playing") disconnect(state.node);
        state = { kind: "stopped" };
        if (active === handle) active = null;
      },
      setRepeat(next) {
        if (repeat === next) return;
        const at = currentTime();
        repeat = next;
        if (state.kind === "playing") seek(at);
      },
    };
    active = handle;
    attach(handle);

    async function load() {
      const cached = cache.get(kind);
      let buffer = cached?.url === url ? cached.buffer : undefined;
      if (!buffer) {
        const response = await fetch(url, { signal: request.signal });
        if (!response.ok) throw new Error("Could not load section audio");
        buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      }
      if (state.kind !== "loading") return;
      cache.set(kind, { url, buffer });
      from = Math.round(from * buffer.sampleRate) / buffer.sampleRate;
      to = Math.min(buffer.length, Math.round(to * buffer.sampleRate)) / buffer.sampleRate;
      if (to <= from) throw new Error("Section audio is outside its source");
      start(buffer, state.at < to ? Math.max(from, state.at) : from);
    }

    void load().catch(() => {
      if (request.signal.aborted) return;
      handle.stop();
      release(handle);
      reportError();
    });
  }

  return {
    play,
    resumeContext,
    pending: (id: string) => active?.id === id && active.pending(),
    setRepeat: (repeat: boolean) => active?.setRepeat(repeat),
  };
}
