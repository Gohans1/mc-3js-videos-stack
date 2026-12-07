export type HardwareAccelerationMode = "prefer-hardware" | "prefer-software";
export type EncodeStage = "start" | "add" | "finalize";

export interface EncodeErrorContext {
  frame: number;
  fps: number;
  hardwareAcceleration: HardwareAccelerationMode;
  stage: EncodeStage;
}

export interface EncodePipeline<TSample> {
  start: () => Promise<void>;
  add: (sample: TSample) => Promise<void>;
  finalize: () => Promise<ArrayBuffer>;
}

export interface EncodeChunkOptions<TPic, TSample extends { close(): void }> {
  first: number;
  last: number;
  fps: number;
  bitrate: number;
  keyFrameInterval?: number;
  draw: (frame: number) => Promise<TPic>;
  createSample: (pic: TPic, opts: { timestamp: number; duration: number }) => TSample;
  createPipeline: (config: {
    bitrate: number;
    keyFrameInterval?: number;
    hardwareAcceleration: HardwareAccelerationMode;
  }) => EncodePipeline<TSample>;
  onFrameDone?: (frame: number, elapsedMs: number) => void;
  onWarn?: (message: string) => void | Promise<void>;
}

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

export const encodeChunkFrames = async <TPic, TSample extends { close(): void }>(
  opts: EncodeChunkOptions<TPic, TSample>,
): Promise<{ buffer: ArrayBuffer; hardwareAcceleration: HardwareAccelerationMode }> => {
  const runAttempt = async (
    hardwareAcceleration: HardwareAccelerationMode,
  ): Promise<ArrayBuffer> => {
    const pipeline = opts.createPipeline({
      bitrate: opts.bitrate,
      keyFrameInterval: opts.keyFrameInterval,
      hardwareAcceleration,
    });
    try {
      await pipeline.start();
    } catch (error) {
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
      return await pipeline.finalize();
    } catch (error) {
      throw new EncodeStageError(error, {
        frame: opts.last,
        fps: opts.fps,
        hardwareAcceleration,
        stage: "finalize",
      });
    }
  };

  try {
    const buffer = await runAttempt("prefer-hardware");
    return { buffer, hardwareAcceleration: "prefer-hardware" };
  } catch (hwError) {
    if (!(hwError instanceof EncodeStageError)) throw hwError;
    await opts.onWarn?.(
      `WARN hardware video encoder failed (${hwError.message.split("\n")[0]}); retrying with prefer-software`,
    );
    try {
      const buffer = await runAttempt("prefer-software");
      return { buffer, hardwareAcceleration: "prefer-software" };
    } catch (swError) {
      if (!(swError instanceof EncodeStageError)) throw swError;
      throw new Error(
        `Both hardware and software video encoders failed.\nHardware: ${hwError.message}\nSoftware: ${swError.message}`,
        { cause: swError.original },
      );
    }
  }
};
