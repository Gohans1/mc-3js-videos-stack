// Runs in the page before its own code: what a visit starts, when, and how long the main thread is blocked.
(() => {
  const now = () => Math.round(performance.now() * 10) / 10;
  const at = (what) => ({ at: now(), ...what });
  const told = (window.__entry = {
    marks: {}, long: [], paints: {}, workers: [], audio: [], decoded: [], contexts: [], streams: [], frames: 0,
    graphics: { shaders: 0, programs: 0, draws: 0, uploads: 0 },
  });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) told.long.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) });
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) told.paints[e.name] = Math.round(e.startTime); }).observe({ type: "paint", buffered: true });

  const left = new Map(Object.entries(window.__entryMarks ?? {}));
  const look = () => {
    for (const [name, test] of left) if (test()) { told.marks[name] = now(); left.delete(name); }
    if (!left.size) { clearInterval(timer); told.done = true; }
  };
  const timer = setInterval(look, 25);
  if (!window.__entryDeep) return;

  const frame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (run) => { told.frames++; return frame(run); };
  for (const name of ["Worker", "SharedWorker", "EventSource", "AudioContext", "OfflineAudioContext"]) {
    const list = /Worker/.test(name) ? told.workers : name === "EventSource" ? told.streams : told.audio;
    window[name] = new Proxy(window[name], {
      construct(kind, args, self) { list.push(at({ kind: name, of: String(args[0] ?? "").slice(0, 200) })); return Reflect.construct(kind, args, self); },
    });
  }
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (bytes, ...rest) {
    const one = at({ bytes: bytes.byteLength });
    told.decoded.push(one);
    const done = decode.call(this, bytes, ...rest);
    done.then((b) => { one.ms = Math.round((now() - one.at) * 10) / 10; one.seconds = Math.round(b.duration * 100) / 100; one.memory = b.length * b.numberOfChannels * 4; }, () => {});
    return done;
  };

  // Bytes the page asked the graphics card to hold, by object, so that a thing replaced or deleted counts once.
  const held = new Map(), bound = new Map();
  const sizes = { 0x8058: 4, 0x8c43: 4, 0x881a: 8, 0x8814: 16, 0x8c3a: 4, 0x8229: 1, 0x822b: 2, 0x822d: 2, 0x822e: 4, 0x822f: 4, 0x8230: 8, 0x81a5: 2, 0x81a6: 4, 0x8cac: 4, 0x88f0: 4, 0x1909: 1, 0x1903: 1 };
  const each = (format) => sizes[format] ?? 4;
  const hold = (object, bytes, add) => { if (object) held.set(object, (add ? (held.get(object) ?? 0) : 0) + bytes); told.graphics.uploads++; };
  told.graphicsBytes = () => { let sum = 0; for (const b of held.values()) sum += b; return sum; };
  const wrap = (kind, name, before) => {
    const own = kind.prototype[name];
    if (own) kind.prototype[name] = function (...args) { before.call(this, ...args); return own.apply(this, args); };
  };
  const cube = (t) => (t >= 0x8515 && t <= 0x851a ? 0x8513 : t);
  const wideOf = (args) => (args.length >= 9 ? args[3] * args[4] : (args[5]?.width ?? args[5]?.videoWidth ?? 0) * (args[5]?.height ?? args[5]?.videoHeight ?? 0));
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!kind) continue;
    for (const name of ["bindTexture", "bindBuffer", "bindRenderbuffer"]) wrap(kind, name, (target, object) => bound.set(target, object));
    for (const name of ["deleteTexture", "deleteBuffer", "deleteRenderbuffer"]) wrap(kind, name, (object) => held.delete(object));
    wrap(kind, "texImage2D", (...a) => hold(bound.get(cube(a[0])), wideOf(a) * each(a[2]), a[1] > 0 || cube(a[0]) !== a[0]));
    wrap(kind, "texImage3D", (...a) => hold(bound.get(a[0]), a[3] * a[4] * a[5] * each(a[2]), a[1] > 0));
    wrap(kind, "texStorage2D", (t, levels, format, w, h) => hold(bound.get(t), w * h * each(format) * (levels > 1 ? 4 / 3 : 1) * (t === 0x8513 ? 6 : 1)));
    wrap(kind, "texStorage3D", (t, levels, format, w, h, d) => hold(bound.get(t), w * h * d * each(format) * (levels > 1 ? 4 / 3 : 1)));
    wrap(kind, "compressedTexImage2D", (...a) => hold(bound.get(cube(a[0])), a[6]?.byteLength ?? 0, a[1] > 0));
    wrap(kind, "bufferData", (t, data) => hold(bound.get(t), typeof data === "number" ? data : (data?.byteLength ?? 0)));
    wrap(kind, "renderbufferStorage", (t, format, w, h) => hold(bound.get(t), w * h * each(format)));
    wrap(kind, "renderbufferStorageMultisample", (t, samples, format, w, h) => hold(bound.get(t), w * h * each(format) * Math.max(1, samples)));
    wrap(kind, "compileShader", () => told.graphics.shaders++);
    wrap(kind, "linkProgram", () => told.graphics.programs++);
    for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) wrap(kind, name, () => told.graphics.draws++);
  }
  const seen = new WeakSet();
  for (const kind of [HTMLCanvasElement, window.OffscreenCanvas]) {
    const own = kind.prototype.getContext;
    kind.prototype.getContext = function (type, ...rest) {
      const got = own.call(this, type, ...rest);
      if (got && /webgl|webgpu/.test(type) && !seen.has(got)) {
        seen.add(got);
        const one = at({ type, on: kind === HTMLCanvasElement ? "page" : "offscreen" });
        told.contexts.push(one);
        setTimeout(() => { one.size = `${this.width}x${this.height}`; }, 1000);
      }
      return got;
    };
  }
})();
