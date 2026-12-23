// @ts-nocheck
export const post = async (url, body) => {
  const response = await fetch(url, { method: "POST", body }).catch((cause) => {
    throw new Error(`POST ${url} (${new Blob([body]).size} bytes): the render's local server did not answer`, { cause });
  });
  if (!response.ok) {
    const err = new Error(`POST ${url}: HTTP ${response.status}`);
    err.httpStatus = response.status;
    if (String(url).startsWith("/stream-")) err.isNonEncoderError = true;
    throw err;
  }
  return response;
};
let said = Promise.resolve();
const rawConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};
let forwardingConsole = false;
const formatConsoleArg = (arg) => {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
};
const logTo = (url, m) =>
  (said = said.then(() => post(url, String(m))).catch((error) => rawConsole.error(m, error)));
export const log = (m) => logTo("/log", m);
export const checkLog = (m) => logTo("/check-log", m);
const SHADER_ERROR = /^THREE\.WebGLProgram: Shader Error/;
const postShaderErrorBeforeUseProgram = (text) => {
  const request = new XMLHttpRequest();
  request.open("POST", "/log", false);
  request.send(`ERROR SHADER: ${text.replaceAll("\0", "")}`);
};
if (typeof window !== "undefined") {
  window.onerror = (m, s, l, c, e) => {
    log("ERROR " + String(e?.stack ?? (typeof m === "string" ? m : "script error")));
  };
  window.onunhandledrejection = (e) => {
    log("ERROR " + (e.reason?.stack ?? e.reason));
  };
  for (const level of ["log", "warn", "error"]) {
    const orig = rawConsole[level];
    const prefix = level === "log" ? "[console.log]" : `WARN [console.${level}]`;
    console[level] = (...args) => {
      orig(...args);
      if (forwardingConsole) return;
      forwardingConsole = true;
      try {
        const text = args.map(formatConsoleArg).join(" ");
        if (level === "error" && SHADER_ERROR.test(text)) postShaderErrorBeforeUseProgram(text);
        else if (text) void log(`${prefix} ${text}`);
      } finally {
        forwardingConsole = false;
      }
    };
  }
}

export const config = async () => (await fetch("/config")).json();
export const canvas = () => document.getElementById("gl") as HTMLCanvasElement;
export const still = async (name, from = canvas(), quality = 0.92) => {
  const blob = await new Promise((res) =>
    /\.png$/i.test(name)
      ? from.toBlob(res, "image/png")
      : from.toBlob(res, "image/jpeg", quality),
  );
  if (!blob || blob.size <= 0) {
    throw new Error(
      `still ${name}: canvas.toBlob returned empty or null readback (possible WebGL context loss)`,
    );
  }
  return post(`/still/${name}`, blob);
};
export const done = (chunks?: number) =>
  said.then(() => post("/done", chunks === undefined ? "" : String(chunks)));

const CAPTION = 44;

const inFrame = (id, { seconds, width, height }) =>
  new Promise((resolve) => {
    const frame = document.createElement("iframe");
    let reading = "no word from its page";
    const finish = (shot) => {
      clearTimeout(timer);
      clearInterval(beat);
      removeEventListener("message", heard);
      frame.remove();
      resolve(shot);
    };
    const heard = (event) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.shot) finish(event.data.shot);
      else if (event.data?.reading) reading = event.data.reading;
    };
    const timer = setTimeout(
      () => finish({ silent: true, error: `no answer in ${seconds} s (${reading})` }),
      seconds * 1000,
    );
    const beat = setInterval(() => void post("/alive", "").catch(() => {}), 30_000);
    addEventListener("message", heard);
    frame.width = String(width);
    frame.height = String(height);
    frame.src = `/#${encodeURIComponent(id)}`;
    document.body.append(frame);
  });

const drawAlone = async (id, draw) => {
  const tell = (message) => window.parent.postMessage(message, "*");
  const fail = (error) => tell({ shot: { error: String(error?.stack ?? error) } });
  window.onerror = (message, source, line, column, error) => fail(error ?? message);
  window.onunhandledrejection = (event) => fail(event.reason);
  const reading = setInterval(() => {
    const files = performance.getEntriesByType("resource");
    tell({ reading: `files read: ${files.length}, the last ${files.at(-1)?.name.split("/").pop() ?? "none"}` });
  }, 1000);
  try {
    const { picture, note, data } = await draw(id);
    const image = typeof picture === "string" ? picture : picture.toDataURL("image/jpeg", 0.92);
    tell({ shot: { image, note, data } });
  } catch (error) {
    fail(error);
  } finally {
    clearInterval(reading);
  }
};

export const partsSheet = async (
  ids,
  draw,
  { name = "parts", seconds = 180, width = 480, height = 360, columns = 5, rows = 4 } = {},
) => {
  if (window.parent !== window) return drawAlone(decodeURIComponent(location.hash.slice(1)), draw);
  const { lab = {} } = await config();
  const wanted = lab.ids ? lab.ids.split(",") : ids;
  const unknown = wanted.filter((id) => !ids.includes(id));
  if (unknown.length) return log(`ERROR no such part: ${unknown.join(", ")} (parts: ${ids.join(", ")})`);
  const prefix = lab.sheet ?? name;
  const perSheet = columns * rows;
  const sheet = document.createElement("canvas");
  const pen = sheet.getContext("2d");
  const records = {};
  const failed = [];
  let silent = 0;
  for (const [index, id] of wanted.entries()) {
    const at = index % perSheet;
    if (at === 0) {
      sheet.width = columns * width;
      sheet.height = Math.ceil(Math.min(perSheet, wanted.length - index) / columns) * (height + CAPTION);
      pen.fillStyle = "#111";
      pen.fillRect(0, 0, sheet.width, sheet.height);
    }
    const x = (at % columns) * width;
    const y = Math.floor(at / columns) * (height + CAPTION);
    const rest = wanted.slice(index + 1).join(",");
    const drawRest = rest ? `, or draw the others now with --lab ids=${rest} --lab sheet=rest` : "";
    await post(
      "/step",
      JSON.stringify({
        seconds: seconds + 60,
        hung: `part ${id} never gave the page back, so its build() or draw loops or is far too heavy`,
        next: `fix part ${id}${drawRest}`,
      }),
    );
    const shot = await inFrame(id, { seconds, width, height });
    silent = shot.silent ? silent + 1 : 0;
    if (shot.image) {
      const picture = new Image();
      picture.src = shot.image;
      await picture.decode();
      pen.drawImage(picture, x, y, width, height);
    }
    const reason = shot.error?.split("\n")[0];
    if (reason) failed.push(id);
    pen.fillStyle = reason ? "#ff6b6b" : "#fff";
    pen.font = "bold 20px sans-serif";
    pen.fillText(id, x + 8, y + height + 20);
    pen.font = "14px sans-serif";
    pen.fillText((reason ?? shot.note ?? "").slice(0, 60), x + 8, y + height + 38);
    records[id] = reason ? { error: shot.error } : { note: shot.note, ...shot.data };
    await still(`${prefix}_${Math.floor(index / perSheet) + 1}.jpg`, sheet, 0.9);
    await post(`/still/${prefix}_records.json`, JSON.stringify(records, null, 1));
    await log(`part ${index + 1}/${wanted.length} ${id}${reason ? ` FAILED ${reason}` : shot.note ? ` ${shot.note}` : ""}`);
    const left = wanted.slice(index + 1);
    if (silent === 2 && left.length)
      return log(
        `ERROR parts sheet stopped: ${wanted[index - 1]} and ${id} both gave no answer, so suspect the page or the machine before each part; not drawn: ${left.join(", ")}\nnext: the sheets so far are in renders/; draw the rest with --lab ids=${left.join(",")} --lab sheet=rest`,
      );
  }
  if (failed.length) await log(`WARN ${failed.length} of ${wanted.length} parts failed: ${failed.join(", ")}`);
  await done();
};
