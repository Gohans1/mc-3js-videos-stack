import { Quality, type VideoEncodingConfig } from "mediabunny";

export type HardwareAccelerationMode = "prefer-hardware" | "prefer-software";
export type EncoderSelection = "auto" | "hw" | "sw";
export type EncodeStage = "start" | "add" | "finalize";

export const buildVideoSourceConfig = ({
  bitrate,
  keyFrameInterval,
  hardwareAcceleration,
}: {
  bitrate: number;
  keyFrameInterval?: number;
  hardwareAcceleration: HardwareAccelerationMode;
}): VideoEncodingConfig => ({
  codec: "avc",
  quality: new Quality({ bitrate: Math.round(bitrate), bitrateMode: "variable" }),
  latencyMode: "quality",
  hardwareAcceleration,
  ...(keyFrameInterval !== undefined ? { keyFrameInterval } : {}),
});

export interface EncodeErrorContext {
  frame: number;
  fps: number;
  hardwareAcceleration: HardwareAccelerationMode;
  stage: EncodeStage;
}

export interface EncodePipeline<TSample, TResult = ArrayBuffer> {
  start: () => Promise<void>;
  add: (sample: TSample) => Promise<void>;
  finalize: () => Promise<TResult>;
  cancel?: () => Promise<void> | void;
}

export interface EncodeChunkOptions<TPic, TSample extends { close(): void }, TResult = ArrayBuffer> {
  first: number;
  last: number;
  fps: number;
  bitrate: number;
  keyFrameInterval?: number;
  encoderMode?: EncoderSelection;
  draw: (frame: number) => Promise<TPic>;
  createSample: (pic: TPic, opts: { timestamp: number; duration: number }) => TSample;
  createPipeline: (config: {
    bitrate: number;
    keyFrameInterval?: number;
    hardwareAcceleration: HardwareAccelerationMode;
  }) => EncodePipeline<TSample, TResult> | Promise<EncodePipeline<TSample, TResult>>;
  onFrameDone?: (frame: number, elapsedMs: number) => void;
  onWarn?: (message: string) => void | Promise<void>;
}

export class NonEncoderRenderError extends Error {
  readonly isNonEncoderError = true;
  readonly kind: string;

  constructor(message: string, kind = "fatal", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NonEncoderRenderError";
    this.kind = kind;
  }
}

const NON_ENCODER_MSG_RE =
  /CONTEXT_LOST|OUT_OF_MEMORY|POST \/stream-(?:start|write|finish|abort)|Render aborted:/i;

export const isNonEncoderError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && NON_ENCODER_MSG_RE.test(error);
  }
  const rec = error as {
    isNonEncoderError?: unknown;
    httpStatus?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  if (rec.isNonEncoderError === true) return true;
  if (typeof rec.httpStatus === "number" && rec.httpStatus >= 400) return true;
  if (typeof rec.message === "string" && NON_ENCODER_MSG_RE.test(rec.message)) return true;
  if (rec.cause && rec.cause !== error) return isNonEncoderError(rec.cause);
  return false;
};

class EncodeStageError extends Error {
  readonly context: EncodeErrorContext;
  readonly original: unknown;

  constructor(original: unknown, context: EncodeErrorContext) {
    super(formatEncodeError(original, context), { cause: original });
    this.name = "EncodeStageError";
    this.context = context;
    this.original = original;
  }
}

const describeError = (error: unknown): string => {
  if (error && typeof error === "object") {
    const rec = error as { name?: unknown; message?: unknown; cause?: unknown };
    const name = typeof rec.name === "string" && rec.name ? rec.name : "Error";
    const message = typeof rec.message === "string" ? rec.message : "";
    const head = message ? `${name}: ${message}` : name;
    if (rec.cause && rec.cause !== error) return `${head} (cause: ${describeError(rec.cause)})`;
    return head;
  }
  return String(error);
};

export const formatEncodeError = (error: unknown, ctx: EncodeErrorContext): string => {
  const sec = (ctx.frame / ctx.fps).toFixed(2);
  const summary = `frame ${ctx.frame} (${sec}s), mode=${ctx.hardwareAcceleration}, stage=${ctx.stage}: ${describeError(error)}`;
  const stack =
    error && typeof error === "object" && typeof (error as { stack?: unknown }).stack === "string"
      ? (error as { stack: string }).stack
      : "";
  return stack ? `${summary}\n${stack}` : summary;
};

export const encodeChunkFrames = async <
  TPic,
  TSample extends { close(): void },
  TResult = ArrayBuffer,
>(
  opts: EncodeChunkOptions<TPic, TSample, TResult>,
): Promise<{
  buffer: TResult;
  result: TResult;
  hardwareAcceleration: HardwareAccelerationMode;
}> => {
  const runAttempt = async (
    hardwareAcceleration: HardwareAccelerationMode,
  ): Promise<TResult> => {
    const pipeline = await opts.createPipeline({
      bitrate: opts.bitrate,
      keyFrameInterval: opts.keyFrameInterval,
      hardwareAcceleration,
    });
    let finalized = false;
    try {
      try {
        await pipeline.start();
      } catch (error) {
        if (isNonEncoderError(error)) throw error;
        throw new EncodeStageError(error, {
          frame: opts.first,
          fps: opts.fps,
          hardwareAcceleration,
          stage: "start",
        });
      }
      let mark = performance.now();
      for (let f = opts.first; f <= opts.last; f++) {
        const pic = await opts.draw(f);
        const sample = opts.createSample(pic, {
          timestamp: (f - opts.first) / opts.fps,
          duration: 1 / opts.fps,
        });
        try {
          await pipeline.add(sample);
        } catch (error) {
          if (isNonEncoderError(error)) throw error;
          throw new EncodeStageError(error, {
            frame: f,
            fps: opts.fps,
            hardwareAcceleration,
            stage: "add",
          });
        } finally {
          sample.close();
        }
        const now = performance.now();
        opts.onFrameDone?.(f, now - mark);
        mark = now;
      }
      try {
        const out = await pipeline.finalize();
        finalized = true;
        return out;
      } catch (error) {
        if (isNonEncoderError(error)) throw error;
        throw new EncodeStageError(error, {
          frame: opts.last,
          fps: opts.fps,
          hardwareAcceleration,
          stage: "finalize",
        });
      }
    } catch (error) {
      if (!finalized) {
        try {
          await pipeline.cancel?.();
        } catch {}
      }
      throw error;
    }
  };

  const mode = opts.encoderMode ?? "auto";
  if (mode === "sw") {
    const result = await runAttempt("prefer-software");
    return { buffer: result, result, hardwareAcceleration: "prefer-software" };
  }
  if (mode === "hw") {
    const result = await runAttempt("prefer-hardware");
    return { buffer: result, result, hardwareAcceleration: "prefer-hardware" };
  }

  try {
    const result = await runAttempt("prefer-hardware");
    return { buffer: result, result, hardwareAcceleration: "prefer-hardware" };
  } catch (hwError) {
    if (!(hwError instanceof EncodeStageError)) throw hwError;
    await opts.onWarn?.(
      `WARN hardware video encoder failed (${hwError.message.split("\n")[0]}); retrying with prefer-software`,
    );
    try {
      const result = await runAttempt("prefer-software");
      return { buffer: result, result, hardwareAcceleration: "prefer-software" };
    } catch (swError) {
      if (!(swError instanceof EncodeStageError)) throw swError;
      throw new Error(
        `Both hardware and software video encoders failed.\nHardware: ${hwError.message}\nSoftware: ${swError.message}`,
        { cause: swError.original },
      );
    }
  }
};
