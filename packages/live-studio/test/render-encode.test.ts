import { describe, expect, test } from "bun:test";

import { encodeChunkFrames, formatEncodeError } from "../render/encode.ts";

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
});
