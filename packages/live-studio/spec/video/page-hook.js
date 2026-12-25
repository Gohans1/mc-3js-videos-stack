// Runs in the render page before any of its code. Reports every frame handed to the video encoder, by the hash of its
// pixels, and the encoder's settings. The frame itself goes on untouched.
(() => {
  if (!globalThis.VideoEncoder) return;
  const { configure, encode, flush } = VideoEncoder.prototype;
  const say = (line) => globalThis.specTap(JSON.stringify(line));
  let last = Promise.resolve();
  let encoders = 0;
  const known = new WeakMap();
  const hash = async (frame, line) => {
    try {
      const size = frame.allocationSize({ format: "RGBA" });
      const pixels = new Uint8Array(size);
      await frame.copyTo(pixels, { format: "RGBA" });
      const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", pixels));
      line.sha256 = [...sum].map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch (error) {
      line.error = String(error);
    } finally {
      frame.close();
    }
    say(line);
  };
  VideoEncoder.prototype.configure = function (config) {
    if (!known.has(this)) known.set(this, { encoder: encoders++, frames: 0 });
    say({ configure: known.get(this).encoder, config });
    return configure.call(this, config);
  };
  VideoEncoder.prototype.encode = function (frame, options) {
    const mine = known.get(this);
    const line = {
      encoder: mine.encoder, frame: mine.frames++, time: frame.timestamp, lasts: frame.duration,
      size: `${frame.codedWidth}x${frame.codedHeight}`, format: frame.format, key: Boolean(options?.keyFrame),
    };
    const copy = frame.clone();
    last = last.then(() => hash(copy, line));
    return encode.call(this, frame, options);
  };
  // The page reports a chunk as finished only after its encoder is flushed, so no hash is lost when Chrome is closed.
  VideoEncoder.prototype.flush = async function () {
    await last;
    return flush.call(this);
  };
  // A page may only close itself when it was opened with its address; this one was sent there.
  globalThis.close = () => say({ close: true });
})();
