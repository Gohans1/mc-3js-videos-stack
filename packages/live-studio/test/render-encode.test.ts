import { describe, expect, test } from "bun:test";
import { Quality, VideoSampleSource } from "mediabunny";

import {
  buildVideoSourceConfig,
  encodeChunkFrames,
  formatEncodeError,
} from "../render/encode.ts";

const makeMediabunnyOverwrittenError = (name: string, message: string) => {
  const err = new DOMException(message, name);
  err.stack = new Error("Encoding error").stack;
  return err;
};

describe("render WebCodecs chunk encoding", () => {
  test("encodes frames sequentially with backpressure and closes every sample", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const closed: number[] = [];
    const seenModes: string[] = [];

    const result = await encodeChunkFrames({
      first: 10,
      last: 14,
      fps: 60,
      bitrate: 16_000_000,
      keyFrameInterval: 0.5,
      draw: async (f) => ({ frame: f }),
      createSample: (pic, opts) => ({
        pic,
        timestamp: opts.timestamp,
        duration: opts.duration,
        close: () => {
          closed.push((pic as { frame: number }).frame);
        },
      }),
      createPipeline: (cfg) => {
        seenModes.push(cfg.hardwareAcceleration);
        return {
          start: async () => {},
          add: async () => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await Promise.resolve();
            inFlight--;
          },
          finalize: async () => new Uint8Array([1, 2, 3]).buffer,
        };
      },
    });

    expect(seenModes).toEqual(["prefer-hardware"]);
    expect(maxInFlight).toBe(1);
    expect(closed).toEqual([10, 11, 12, 13, 14]);
    expect(result.hardwareAcceleration).toBe("prefer-hardware");
    expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("preserves original DOMException details and failing frame even when stack is overwritten", () => {
    const err = makeMediabunnyOverwrittenError("EncodingError", "NVENC session limit exceeded");
    const msg = formatEncodeError(err, {
      frame: 412,
      fps: 60,
      hardwareAcceleration: "prefer-hardware",
      stage: "add",
    });

    expect(msg).toContain("frame 412");
    expect(msg).toContain("6.87s");
    expect(msg).toContain("prefer-hardware");
    expect(msg).toContain("stage=add");
    expect(msg).toContain("EncodingError: NVENC session limit exceeded");
  });

  test("falls back once to prefer-software on WebCodecs encoder failure and closes failed sample", async () => {
    const seenModes: string[] = [];
    const closed: number[] = [];
    const warnings: string[] = [];

    const result = await encodeChunkFrames({
      first: 0,
      last: 3,
      fps: 60,
      bitrate: 32_000_000,
      keyFrameInterval: 0.5,
      onWarn: async (line) => {
        warnings.push(line);
      },
      draw: async (f) => ({ frame: f }),
      createSample: (pic, opts) => ({
        pic,
        timestamp: opts.timestamp,
        duration: opts.duration,
        close: () => {
          closed.push((pic as { frame: number }).frame);
        },
      }),
      createPipeline: (cfg) => {
        seenModes.push(cfg.hardwareAcceleration);
        let calls = 0;
        return {
          start: async () => {},
          add: async () => {
            calls++;
            if (cfg.hardwareAcceleration === "prefer-hardware" && calls === 2) {
              throw makeMediabunnyOverwrittenError("EncodingError", "Hardware encoder dropped");
            }
          },
          finalize: async () => new Uint8Array([9, 8]).buffer,
        };
      },
    });

    expect(seenModes).toEqual(["prefer-hardware", "prefer-software"]);
    expect(closed).toEqual([0, 1, 0, 1, 2, 3]);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("frame 1");
    expect(warnings[0]).toContain("Hardware encoder dropped");
    expect(warnings[0]).toContain("prefer-software");
    expect(result.hardwareAcceleration).toBe("prefer-software");
    expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array([9, 8]));
  });

  test("does not retry software encoder when scene draw() throws", async () => {
    const seenModes: string[] = [];

    await expect(
      encodeChunkFrames({
        first: 0,
        last: 2,
        fps: 60,
        bitrate: 16_000_000,
        keyFrameInterval: 0.5,
        draw: async (f) => {
          if (f === 1) throw new TypeError("scene shader uniform missing");
          return { frame: f };
        },
        createSample: (pic, opts) => ({
          pic,
          timestamp: opts.timestamp,
          duration: opts.duration,
          close: () => {},
        }),
        createPipeline: (cfg) => {
          seenModes.push(cfg.hardwareAcceleration);
          return {
            start: async () => {},
            add: async () => {},
            finalize: async () => new ArrayBuffer(0),
          };
        },
      }),
    ).rejects.toThrow("scene shader uniform missing");

    expect(seenModes).toEqual(["prefer-hardware"]);
  });

  test("builds non-deprecated mediabunny VideoSampleSource config with exact bitrate, variable bitrateMode, and quality latencyMode", () => {
    const config = buildVideoSourceConfig({
      bitrate: 90_000_000,
      keyFrameInterval: 0.5,
      hardwareAcceleration: "prefer-hardware",
    });

    expect(config.codec).toBe("avc");
    expect(config.quality).toEqual(new Quality({ bitrate: 90_000_000, bitrateMode: "variable" }));
    expect(config.quality).not.toEqual(
      new Quality({ bitrate: 90_000_000, bitrateMode: "constant" }),
    );
    expect("bitrate" in config).toBe(false);
    expect("bitrateMode" in config).toBe(false);
    expect(config.latencyMode).toBe("quality");
    expect(config.hardwareAcceleration).toBe("prefer-hardware");
    expect(config.keyFrameInterval).toBe(0.5);
    expect(() => new VideoSampleSource(config)).not.toThrow();

    const rounded = buildVideoSourceConfig({
      bitrate: 48_000_000.4,
      hardwareAcceleration: "prefer-software",
    });
    expect(rounded.quality).toEqual(new Quality({ bitrate: 48_000_000, bitrateMode: "variable" }));
    expect("keyFrameInterval" in rounded).toBe(false);
    expect(() => new VideoSampleSource(rounded)).not.toThrow();
  });

  test("calls pipeline.cancel() on hardware failure and on draw() error so VideoEncoder sessions never leak", async () => {
    const canceled: string[] = [];

    const fallback = await encodeChunkFrames({
      first: 0,
      last: 1,
      fps: 30,
      bitrate: 16_000_000,
      draw: async (f) => ({ frame: f }),
      createSample: (pic, opts) => ({ pic, ...opts, close() {} }),
      createPipeline: (cfg) => ({
        start: async () => {},
        add: async () => {
          if (cfg.hardwareAcceleration === "prefer-hardware") {
            throw new DOMException("NVENC OOM", "EncodingError");
          }
        },
        finalize: async () => new Uint8Array([7]).buffer,
        cancel: async () => {
          canceled.push(cfg.hardwareAcceleration);
        },
      }),
    });
    expect(fallback.hardwareAcceleration).toBe("prefer-software");
    expect(canceled).toEqual(["prefer-hardware"]);

    canceled.length = 0;
    await expect(
      encodeChunkFrames({
        first: 0,
        last: 1,
        fps: 30,
        bitrate: 16_000_000,
        draw: async () => {
          throw new Error("CONTEXT_LOST during draw");
        },
        createSample: (pic, opts) => ({ pic, ...opts, close() {} }),
        createPipeline: (cfg) => ({
          start: async () => {},
          add: async () => {},
          finalize: async () => new ArrayBuffer(0),
          cancel: async () => {
            canceled.push(cfg.hardwareAcceleration);
          },
        }),
      }),
    ).rejects.toThrow("CONTEXT_LOST during draw");
    expect(canceled).toEqual(["prefer-hardware"]);
  });

  test("respects encoderMode sw (software-only) and hw (hardware-only without fallback)", async () => {
    const seenSw: string[] = [];
    const swRes = await encodeChunkFrames({
      first: 0,
      last: 0,
      fps: 30,
      bitrate: 16_000_000,
      encoderMode: "sw",
      draw: async (f) => ({ frame: f }),
      createSample: (pic, opts) => ({ pic, ...opts, close() {} }),
      createPipeline: (cfg) => {
        seenSw.push(cfg.hardwareAcceleration);
        return {
          start: async () => {},
          add: async () => {},
          finalize: async () => new Uint8Array([4, 2]).buffer,
          cancel: async () => {},
        };
      },
    });
    expect(seenSw).toEqual(["prefer-software"]);
    expect(swRes.hardwareAcceleration).toBe("prefer-software");

    const seenHw: string[] = [];
    await expect(
      encodeChunkFrames({
        first: 0,
        last: 0,
        fps: 30,
        bitrate: 16_000_000,
        encoderMode: "hw",
        draw: async (f) => ({ frame: f }),
        createSample: (pic, opts) => ({ pic, ...opts, close() {} }),
        createPipeline: (cfg) => {
          seenHw.push(cfg.hardwareAcceleration);
          return {
            start: async () => {
              throw new DOMException("HW encoder unavailable", "EncodingError");
            },
            add: async () => {},
            finalize: async () => new ArrayBuffer(0),
            cancel: async () => {},
          };
        },
      }),
    ).rejects.toThrow(/HW encoder unavailable/);
    expect(seenHw).toEqual(["prefer-hardware"]);
  });
});
