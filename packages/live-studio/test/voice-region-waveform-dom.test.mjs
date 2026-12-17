import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";

import { build } from "vite";

import { filmPlugin } from "../src/vite_film.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const studio = join(import.meta.dir, "..");
const entry = join(studio, "app", "__voice-waveform-test__.tsx").replaceAll("\\", "/");
const sampleRate = 8000;
function wav(seconds, sample) {
  const data = Buffer.alloc(44 + sampleRate * seconds * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(2 * sampleRate, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < sampleRate * seconds; i++) data.writeInt16LE(sample(i), 44 + 2 * i);
  return data;
}

function streamWav(request, data) {
  const headers = { "content-type": "audio/wav", "accept-ranges": "bytes" };
  const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
  if (!range) return new Response(data, { headers });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
  return new Response(data.subarray(start, end + 1), {
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${data.length}` },
  });
}
const tone = wav(36, (i) =>
  i >= sampleRate * 15 && i < sampleRate * 17
    ? Math.sin((i / sampleRate) * Math.PI * 880) * 6000
    : 0,
);
const section = wav(1, (i) => (i >= 4000 && i < 4080 ? 8192 : -26214));
const archivedRecordings = [
  {
    id: "archived-dub",
    kind: "dubbing",
    title: "Archived Dubbing",
    audioFile: "archived-dub.wav",
    durationSeconds: 1,
    dubbing: { sourceLanguage: "en", targetLanguage: "vi", sourceName: "Fixture" },
  },
  {
    id: "archived-speech",
    kind: "tts",
    title: "Archived Speech",
    audioFile: "archived-speech.wav",
    durationSeconds: 36,
  },
].map((recording) => ({
  scope: "project",
  text: "Archived recording fixture",
  createdAt: "2026-01-01T00:00:00.000Z",
  voiceId: "fixture",
  voiceName: "Fixture voice",
  ...recording,
}));

let server;
let browser;
let audioRequests = 0;
let holdMetadata;
const browserErrors = [];
const fixture = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AuditionWaveform } from '@/sound/AuditionWaveform';
import { VoiceRegionWaveform } from '@/sound/VoiceRegionWaveform';
import { createVoiceSectionAudition } from '@/sound/voice-section-audition';
import './index.css';
const peaks = Array(400).fill(0.25);
window.createVoiceSectionAudition = createVoiceSectionAudition;
window.dockPeakLoads = 0;
window.selectionCommits = 0;
function Dock() {
  const [at, setAt] = useState(7.98);
  const [duration, setDuration] = useState(8);
  return <><AuditionWaveform at={at} duration={duration} waveform={async () => {window.dockPeakLoads++;return {peaks};}} seek={time => setAt(Math.min(7.98, time))} />
    <button id="metadata" onClick={() => setDuration(10)}>Apply measured duration</button></>;
}
function App() {
  const spectrumMode = location.search === '?spectrum';
  const duration = spectrumMode ? 36 : 8;
  const [samples, setSamples] = useState(peaks);
  const [range, setRange] = useState([1, 2]);
  const [playhead, setPlayhead] = useState(location.search === '?paused' ? 1 : undefined);
  const [animationStart, setAnimationStart] = useState(undefined);
  const [seek, setSeek] = useState(-1);
  return <main style={{maxWidth: 760}}>
    <VoiceRegionWaveform duration={duration} audioUrl="/fixture.wav" peaks={samples} from={range[0]} to={range[1]} playhead={playhead} disabled={false}
      select={next => {window.selectionCommits++;setRange(next);}} seek={seconds => {setSeek(seconds); if (playhead !== undefined) setPlayhead(Math.max(range[0], Math.min(range[1], seconds)));}} audition={() => {}}
      livePlayhead={animationStart === undefined ? undefined : () => Math.min(2, 1 + (performance.now()-animationStart)/1000)} />
    <output>{JSON.stringify(range)}</output><output id="seek">{seek}</output><button id="pause" onClick={() => setPlayhead(1)}>Pause at 1s</button>
    <button id="new-range" onClick={() => {setRange([1.9, 2]); setPlayhead(undefined);}}>Select another section</button>
    <button id="new-peaks" onClick={() => setSamples(Array(400).fill(0.5))}>Replace waveform peaks</button>
    <button id="animate" onClick={() => {setPlayhead(1);setAnimationStart(performance.now());}}>Play section</button>
  </main>;
}
const root = createRoot(document.querySelector('#root'));
if (location.search === '?dubbing' || location.search === '?speech') {
  void Promise.all([
    import('@/sound/VoicePlaygroundInspector'),
    import('@/sound/AuditionDock'),
    import('@/sound/voice-playground-client'),
    import('@/sound/voice-playground-view'),
  ]).then(async ([{VoicePlaygroundInspector}, {AuditionDock}, {getPlaygroundSnapshot, loadPlaygroundAll}, {buildUnifiedEntries}]) => {
    await loadPlaygroundAll();
    const pg = getPlaygroundSnapshot();
    const kind = location.search === '?dubbing' ? 'dubbing' : 'tts';
    const entry = buildUnifiedEntries(pg.items, [], new Set()).find(recording => recording.kind === kind);
    const noop = () => {};
    root.render(<main className="grid grid-cols-2 items-start gap-4">
      <VoicePlaygroundInspector key={entry.uid} entry={entry} pg={pg} filmTakes={[]} />
      <AuditionDock libraryItems={[]} voices={[]} voiceTakes={[]} expandedGroup={null}
        variantCursor={{}} copiedId={null} onSelectVariant={noop} onAdvanceVariant={noop}
        onCopyVoiceId={noop} onClearExpanded={noop} />
    </main>);
  });
} else root.render(location.search === '?dock' ? <Dock /> : <App />);
`;

beforeAll(async () => {
  const result = await build({
    configFile: join(studio, "vite.config.ts"),
    logLevel: "silent",
    resolve: { dedupe: ["react", "react-dom"] },
    build: { write: false, rolldownOptions: { input: entry } },
    plugins: [
      filmPlugin({ SRC: join(studio, "demo", "src"), threeFrom: studio }, { deferScene: true }),
      {
        name: "voice-waveform-test",
        resolveId(id) {
          return id === entry ? entry : null;
        },
        load(id) {
          return id === entry ? fixture : null;
        },
      },
    ],
  });
  const files = new Map(result.output.map((asset) => [`/${asset.fileName}`, asset]));
  const script = result.output.find((asset) => asset.type === "chunk" && asset.isEntry);
  const styles = result.output.filter((asset) => asset.fileName.endsWith(".css"));
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/")
        return new Response(
          `<html class="dark"><head>${styles.map(({ fileName }) => `<link rel="stylesheet" href="/${fileName}">`).join("")}</head><body><div id="root"></div><script>window.addEventListener("error", e => document.body.dataset.error = e.message);</script><script type="module" src="/${script.fileName}"></script></body></html>`,
          { headers: { "content-type": "text/html" } },
        );
      if (path === "/fixture.wav") {
        audioRequests++;
        return new Response(tone, { headers: { "content-type": "audio/wav" } });
      }
      if (path === "/section.wav")
        return new Response(section, { headers: { "content-type": "audio/wav" } });
      if (path === "/api/voice/playground/status") return Response.json({ configured: false });
      if (path === "/api/voice/playground/catalog")
        return Response.json({ defaultVoices: [], models: [], languages: [], liveSynced: false });
      if (path === "/api/voice/playground/items")
        return Response.json({ items: archivedRecordings, jobs: [] });
      if (path === "/api/voice/playground/usage") return Response.json({ usage: [] });
      if (path === "/api/voice/playground/clones") return Response.json({ clones: [] });
      if (path === "/api/voice/playground/items/archived-speech" && request.method === "PATCH") {
        const metadata = holdMetadata;
        const details = await request.json();
        metadata.started.resolve(details);
        await metadata.finish.promise;
        return Response.json({ item: { ...archivedRecordings[1], ...details } });
      }
      if (path === "/api/voice/playground/audio/archived-dub.wav") {
        return streamWav(request, section);
      }
      if (path === "/api/voice/playground/audio/archived-speech.wav") {
        return streamWav(request, tone);
      }
      if (
        path === "/api/voice/playground/items/archived-dub/region" ||
        path === "/api/voice/playground/items/archived-speech/region"
      )
        return Response.json({ waveform: { peaks: Array(100).fill(0.25), step: 0.01 } });
      const asset = files.get(path);
      if (!asset) return new Response(null, { status: 404 });
      return new Response(asset.type === "chunk" ? asset.code : asset.source, {
        headers: { "content-type": path.endsWith(".css") ? "text/css" : "application/javascript" },
      });
    },
  });
  browser = await createSwiftShaderWebView({
    width: 940,
    height: 760,
    console(type, ...args) {
      if (type === "error") browserErrors.push(args.map(String).join(" "));
    },
  });
});

beforeEach(() => browser.navigate(server.url.href));

afterAll(async () => {
  browser?.close();
  server?.stop(true);
});

async function waitFor(expression) {
  const deadline = Date.now() + 7000;
  do {
    if (await browser.evaluate(`Boolean(${expression})`)) return;
    await Bun.sleep(25);
  } while (Date.now() < deadline);
  const body = await browser.evaluate(
    `({ body: document.body.innerText.slice(0, 500), error: document.body.dataset.error, wave: [...document.querySelector('[data-voice-waveform] > div')?.shadowRoot?.querySelectorAll('[part=scroll],[part=wrapper]') ?? []].map(el => [el.clientWidth, el.scrollWidth, el.getAttribute('style')]) })`,
  );
  throw new Error(`Timed out: ${expression}\n${JSON.stringify(body)}\n${browserErrors.join("\n")}`);
}

const wave = "document.querySelector('[data-voice-waveform] > div')?.shadowRoot";
const wrapper = `${wave}?.querySelector('[part=wrapper]')`;
const minimap = `${wave}?.querySelector('[part=minimap] div:not([part])')?.shadowRoot`;
const miniWrapper = `${minimap}?.querySelector('[part=wrapper]')`;

test("a saved recording response leaves newer metadata edits ready to save", async () => {
  await browser.navigate(new URL("?speech", server.url).href);
  const form = 'form[aria-label="Recording notes and tags"]';
  const save = `document.querySelector('${form} button[type=submit]')`;
  await waitFor(save);
  const pending = { started: Promise.withResolvers(), finish: Promise.withResolvers() };
  holdMetadata = pending;
  try {
    await browser.click(`${form} textarea`);
    await browser.cdp("Input.insertText", { text: "First edit" });
    await browser.click(`${form} button[type=submit]`);
    expect((await pending.started.promise).description).toBe("First edit");
    await browser.click(`${form} textarea`);
    await browser.cdp("Input.insertText", { text: ", newer edit" });
  } finally {
    pending.finish.resolve();
  }
  await waitFor(`!${save}.disabled`);
  expect(await browser.evaluate(`${save}.textContent`)).toBe("Save details");
});

test("replacing recorded peaks resets zoom for the new waveform", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  const button = (name) =>
    `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
  await browser.evaluate(`${button("Zoom in")}.click()`);
  await waitFor(`!${button("Fit waveform")}.disabled`);
  await browser.evaluate(`window.previousWave = ${wave}`);
  await browser.click("#new-peaks");
  await waitFor(`${wave} !== window.previousWave && ${wave}?.querySelector('[part~=region]')`);
  expect(await browser.evaluate(`${button("Fit waveform")}.disabled`)).toBe(true);
  expect(await browser.evaluate(`${button("Zoom in")}.disabled`)).toBe(false);
});

async function clickAt(surface, fraction) {
  const point = await browser.evaluate(
    `(() => { const b = ${surface}.getBoundingClientRect(); return { x: Math.round(b.left + b.width * ${fraction}), y: Math.round(b.top + b.height / 2) }; })()`,
  );
  for (const [type, buttons] of [
    ["mouseMoved", 0],
    ["mousePressed", 1],
    ["mouseReleased", 0],
  ]) {
    await browser.cdp("Input.dispatchMouseEvent", {
      type,
      ...point,
      button: "left",
      buttons,
      clickCount: 1,
    });
  }
}

test("dragging the waveform selects a section without downloading the recording", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  expect(audioRequests).toBe(0);

  const [left, top, width] = await browser.evaluate(
    `(() => { const b = ${wrapper}.getBoundingClientRect(); return [b.left, b.top, b.width] })()`,
  );
  const mouse = (type, fraction, buttons) =>
    browser.cdp("Input.dispatchMouseEvent", {
      type,
      x: left + width * fraction,
      y: top + 30,
      button: "left",
      buttons,
      clickCount: 1,
    });
  await mouse("mouseMoved", 0.5, 0);
  await mouse("mousePressed", 0.5, 1);
  await mouse("mouseMoved", 0.62, 1);
  await mouse("mouseMoved", 0.75, 1);
  await mouse("mouseReleased", 0.75, 0);
  await waitFor("document.querySelector('output').textContent !== '[1,2]'");
  const [start, end] = await browser.evaluate(
    "JSON.parse(document.querySelector('output').textContent)",
  );
  expect(start).toBeCloseTo(4, 1);
  expect(Math.abs(end - 6)).toBeLessThan(0.1);
});

test("the minimap sends a seek and both cursors follow the clamped audio position", async () => {
  await waitFor(`${miniWrapper}?.getBoundingClientRect().height > 0`);
  await clickAt(miniWrapper, 0.8);
  await waitFor("Math.abs(Number(document.querySelector('#seek').textContent) - 6.4) < 0.12");
  await browser.click("#pause");
  const cursors = `[${wave},${minimap}].map(root => parseFloat(root?.querySelector('[part=cursor]')?.style.left))`;
  await waitFor(`${cursors}.every(left => left === 12.5)`);
  for (const surface of [wrapper, miniWrapper]) {
    await clickAt(surface, 0.05);
    expect(await browser.evaluate(cursors)).toEqual([12.5, 12.5]);
  }
});

test("drawing a region uses the exact pointer endpoints even after reversing across the anchor", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  const geometry = await browser.evaluate(
    `(() => { const b = ${wrapper}.getBoundingClientRect(); return {left:b.left, y:Math.round(b.top+b.height/2), width:b.width}; })()`,
  );
  const origin = Math.round(geometry.left + geometry.width * 0.65);
  const turn = Math.round(geometry.left + geometry.width * 0.94);
  const end = Math.round(geometry.left + geometry.width * 0.48);
  const dispatch = (type, x, buttons) =>
    browser.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y: geometry.y,
      buttons,
      button: "left",
      clickCount: 1,
    });
  await dispatch("mouseMoved", origin, 0);
  await dispatch("mousePressed", origin, 1);
  await dispatch("mouseMoved", turn, 1);
  await dispatch("mouseMoved", end + 18, 1);
  await dispatch("mouseReleased", end, 0);
  await waitFor("document.querySelector('output').textContent !== '[1,2]'");
  const selected = await browser.evaluate(
    "JSON.parse(document.querySelector('output').textContent)",
  );
  const time = (x) => ((x - geometry.left) / geometry.width) * 8;
  expect(Math.abs(selected[0] - time(end))).toBeLessThan(0.008);
  expect(Math.abs(selected[1] - time(origin))).toBeLessThan(0.008);
});

test("a new selection maintains its source anchor while the zoomed waveform autoscrolls", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  await browser.click('[aria-label="Recording waveform"] button:first-child');
  await browser.click('[aria-label="Recording waveform"] button:first-child');
  const scroll = `${wave}?.querySelector('[part=scroll]')`;
  const screen = await browser.evaluate(`(() => {
    const view = ${scroll}.getBoundingClientRect(), track = ${wrapper}.getBoundingClientRect();
    return { start: Math.round(view.left+view.width*.35), past: Math.round(view.right+12), inside: Math.round(view.right-14), y: Math.round(track.top+track.height/2), oldScroll:${scroll}.scrollLeft };
  })()`);
  const timeAt = (x) =>
    browser.evaluate(
      `(() => {const bounds=${wrapper}.getBoundingClientRect();return (8*(${x}-bounds.left))/bounds.width;})()`,
    );
  const anchor = await timeAt(screen.start);
  const mouse = (type, x, buttons) =>
    browser.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y: screen.y,
      button: "left",
      buttons,
      clickCount: 1,
    });
  await mouse("mouseMoved", screen.start, 0);
  await mouse("mousePressed", screen.start, 1);
  await mouse("mouseMoved", screen.past, 1);
  await waitFor(`${scroll}.scrollLeft > ${screen.oldScroll}+15`);
  await mouse("mouseMoved", screen.inside, 1);
  const endTime = await timeAt(screen.inside);
  await mouse("mouseReleased", screen.inside, 0);
  await waitFor("document.querySelector('output').textContent !== '[1,2]'");
  const actual = await browser.evaluate("JSON.parse(document.querySelector('output').textContent)");
  expect(Math.abs(actual[0] - anchor)).toBeLessThan(0.005);
  expect(Math.abs(actual[1] - endTime)).toBeLessThan(0.005);
});

test("canceling a drag restores the previous region without applying an edit", async () => {
  const region = `${wave}?.querySelector('[part~=region]')`;
  await waitFor(region);
  const start = await browser.evaluate(`(() => {
    const track = ${wrapper};
    track.addEventListener('pointerdown', e => window.fixturePointer = e.pointerId, {once:true});
    const b = track.getBoundingClientRect();
    return {x: Math.round(b.left + b.width * 0.6), y: Math.round(b.top + b.height / 2)};
  })()`);
  const mouse = (type, x, buttons) =>
    browser.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y: start.y,
      buttons,
      button: "left",
      clickCount: 1,
    });
  await mouse("mouseMoved", start.x, 0);
  await mouse("mousePressed", start.x, 1);
  await mouse("mouseMoved", start.x + 80, 1);
  await waitFor(`parseFloat(${region}.style.left) > 50`);
  await browser.evaluate(
    `${wrapper}.dispatchEvent(new PointerEvent('pointercancel', {bubbles:true,composed:true,pointerId:window.fixturePointer,clientX:${start.x + 80}}))`,
  );
  await mouse("mouseReleased", start.x + 80, 0);
  await waitFor(`parseFloat(${region}.style.left) === 12.5`);
  expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1,2]");
});

test.each([
  ["resizing the right edge", "[part~=region-handle-right]", "right"],
  ["moving the existing region", "[part~=region]", "left"],
])("canceling while %s restores the existing selection", async (_name, selector, changedSide) => {
  const region = `${wave}?.querySelector('[part~=region]')`;
  await waitFor(`${wave}?.querySelector('${selector}')`);
  const start = await browser.evaluate(`(() => {
    const track = ${wrapper};
    track.addEventListener('pointerdown', e => window.fixturePointer = e.pointerId, {once:true});
    const b = ${wave}.querySelector('${selector}').getBoundingClientRect();
    return {x: Math.round(b.left + b.width * 0.5), y: Math.round(b.top + b.height / 2)};
  })()`);
  const getBound = (side) => browser.evaluate(`parseFloat(${region}.style.${side})`);
  const before = await getBound(changedSide);
  const mouse = (type, x, buttons) =>
    browser.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y: start.y,
      buttons,
      button: "left",
      clickCount: 1,
    });
  await mouse("mouseMoved", start.x, 0);
  await mouse("mousePressed", start.x, 1);
  await mouse("mouseMoved", start.x + 35, 1);
  await mouse("mouseMoved", start.x + 70, 1);
  await waitFor(`Math.abs(parseFloat(${region}.style.${changedSide})-${before}) > 1`);
  await browser.evaluate(
    `${wrapper}.dispatchEvent(new PointerEvent('pointercancel', {bubbles:true,composed:true,pointerId:window.fixturePointer,clientX:${start.x + 70}}))`,
  );
  await mouse("mouseReleased", start.x + 70, 0);
  expect(await getBound(changedSide)).toBe(before);
  expect(await browser.evaluate("window.selectionCommits")).toBe(0);
  expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1,2]");
});

test("a minimap click browses outside a paused selection without moving it or escaping its audio bounds", async () => {
  await browser.navigate(new URL("?paused", server.url).href);
  await waitFor(`${miniWrapper}?.getBoundingClientRect().height > 0`);
  const scroll = `${wave}?.querySelector('[part=scroll]')`;
  const cursor = `${wave}?.querySelector('[part=cursor]')`;
  await waitFor(
    `document.querySelector('input[aria-label="Playhead in selected section"]')?.value === '1' && parseFloat(${cursor}.style.left) === 12.5`,
  );
  await browser.click('[aria-label="Recording waveform"] button:first-child');
  await browser.click('[aria-label="Recording waveform"] button:first-child');
  await clickAt(miniWrapper, 0.92);
  await waitFor(`parseFloat(${cursor}.style.left) === 25`);
  const [left, limit] = await browser.evaluate(
    `[${scroll}.scrollLeft, ${scroll}.scrollWidth - ${scroll}.clientWidth]`,
  );
  expect(limit).toBeGreaterThan(1500);
  expect(left).toBe(limit);
  expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1,2]");
});

test("the playing cursor advances across frames between playhead control updates", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  await browser.click("#animate");
  const positions = await browser.evaluate(`(async () => {
    const cursor = ${wave}.querySelector('[part=cursor]');
    const positions=[];
    for (let i=0; i<14; i++) { await new Promise(requestAnimationFrame); positions.push(parseFloat(cursor.style.left)); }
    return positions;
  })()`);
  expect(new Set(positions).size).toBeGreaterThan(6);
  expect(positions.at(-1)).toBeGreaterThan(positions[0]);
});

test("Tab and arrow keys seek the section without changing its bounds", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  await browser.click("#pause");
  await browser.evaluate(
    `document.querySelector('[aria-label="Recording waveform"] button[aria-pressed]').focus()`,
  );
  for (const [key, windowsVirtualKeyCode] of [
    ["Tab", 9],
    ["ArrowRight", 39],
  ]) {
    for (const type of ["keyDown", "keyUp"])
      await browser.cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
  }
  expect(await browser.evaluate(`document.activeElement.getAttribute('aria-label')`)).toBe(
    "Playhead in selected section",
  );
  await waitFor(`Number(document.querySelector('#seek').textContent) === 1.01`);
  expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1,2]");
});

test("changing the selection clears both audition cursors", async () => {
  await waitFor(`${miniWrapper}?.getBoundingClientRect().height > 0`);
  await browser.click("#pause");
  await clickAt(miniWrapper, 1.5 / 8);
  const markers = `[${wave},${minimap}].map(root => root?.querySelector('[part=cursor]'))`;
  await waitFor(
    `${markers}.every(cursor => Math.abs(parseFloat(cursor.style.left) - 18.75) < 0.1)`,
  );
  await browser.click("#new-range");
  await waitFor(
    `${markers}.every(cursor => parseFloat(cursor.style.left) === 0 && getComputedStyle(cursor).backgroundColor === 'rgba(0, 0, 0, 0)')`,
  );
  expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1.9,2]");
});

test("repeated Ctrl+wheel zoom keeps the same source time under the pointer", async () => {
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  const point = await browser.evaluate(
    `(() => {const b = ${wrapper}.getBoundingClientRect(); return {x:Math.round(b.left + b.width * .39),y:Math.round(b.top + b.height * .4),width:b.width};})()`,
  );
  const at = () =>
    browser.evaluate(
      `(() => {const b = ${wrapper}.getBoundingClientRect();return (${point.x}-b.left)/b.width;})()`,
    );
  const before = await at();
  for (let i = 0; i < 8; i++) {
    await browser.cdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: point.x,
      y: point.y,
      deltaX: 0,
      deltaY: -120,
      modifiers: 2,
    });
  }
  await waitFor(`${wrapper}.getBoundingClientRect().width > ${point.width} * 4`);
  expect(Math.abs((await at()) - before)).toBeLessThan(0.003);
});

test("a tone stays at its source timestamp when the spectrogram is fitted, zoomed and panned", async () => {
  await browser.navigate(new URL("?spectrum", server.url).href);
  await waitFor(`${wave}?.querySelector('[part~=region]')`);
  const spec = `document.querySelector('[aria-label="Recording spectrogram"] > div > div')?.shadowRoot`;
  const readColors = `(() => {
    const guide = ${wrapper}.getBoundingClientRect();
    const canvases = [...(${spec}?.querySelectorAll('canvas') ?? [])].filter(canvas => !canvas.hasAttribute('part') && canvas.height > 0 && canvas.width > 0);
    return [10, 16, 21].map(time => {
      const x = guide.left + guide.width * time / 36;
      const canvas = canvases.find(canvas => { const bounds = canvas.getBoundingClientRect(); return x >= bounds.left && x < bounds.right; });
      if (!canvas) return -1;
      const bounds = canvas.getBoundingClientRect();
      const colors = canvas.getContext('2d').getImageData((x - bounds.left) * canvas.width / bounds.width, 0, 1, canvas.height).data;
      let brightest = 0;
      for (let i = 0; i < colors.length; i += 4) brightest = Math.max(brightest, colors[i] + colors[i + 1] + colors[i + 2]);
      return brightest;
    });
  })()`;
  const toneCorrect = `((colors) => colors.every(color => color >= 0) && colors[1] > Math.max(colors[0], colors[2]) + 50)(${readColors})`;
  const requestsBefore = audioRequests;
  await browser.click('[aria-label="Recording waveform"] button[aria-pressed]');
  await waitFor(toneCorrect);
  expect(audioRequests).toBeGreaterThan(requestsBefore);
  await browser.click('[aria-label="Recording waveform"] button:first-child');
  const scroll = `${wave}?.querySelector('[part=scroll]')`;
  const spectrumScroll = `${spec}?.querySelector('[part=scroll]')`;
  await browser.evaluate(`(() => {const layer = ${scroll}; layer.scrollLeft = 330;})()`);
  await waitFor(`${spectrumScroll}?.scrollLeft === 330`);
  await waitFor(toneCorrect);
  const labels = `${spec}?.querySelector('[part=spec-labels]')`;
  await waitFor(
    `Math.abs(${labels}.getBoundingClientRect().left - ${spectrumScroll}.getBoundingClientRect().left) < 2`,
  );
  await browser.click('[aria-label="Recording waveform"] button:nth-child(4)');
  await waitFor(`${spectrumScroll}?.scrollLeft === 0 && ${toneCorrect}`);
});

test("the audition dock cursor stays at the playable end when clicked at the very end", async () => {
  await browser.navigate(new URL("?dock", server.url).href);
  const dock = "document.querySelector('#root [aria-hidden=true] > div')?.shadowRoot";
  const cursor = `${dock}?.querySelector('[part=cursor]')`;
  await waitFor(`parseFloat(${cursor}?.style.left) === 99.75`);
  await clickAt(`${dock}.querySelector('[part=wrapper]')`, 0.999);
  expect(await browser.evaluate(`parseFloat(${cursor}.style.left)`)).toBe(99.75);
});

test("a duration update keeps the existing dock waveform and reuses its peaks", async () => {
  await browser.navigate(new URL("?dock", server.url).href);
  const surface = "document.querySelector('#root [aria-hidden=true] > div')";
  const cursor = `${surface}?.shadowRoot?.querySelector('[part=cursor]')`;
  await waitFor(`parseFloat(${cursor}?.style.left) === 99.75`);
  await browser.evaluate(`window.initialWaveform = ${surface}`);
  await browser.click("#metadata");
  await waitFor(`Math.abs(parseFloat(${cursor}?.style.left) - 79.8) < 0.001`);
  expect(await browser.evaluate(`window.initialWaveform === ${surface}`)).toBe(true);
  expect(await browser.evaluate("window.dockPeakLoads")).toBe(1);
});

test("short voice selections play and loop without rendering a sample outside the region", async () => {
  await waitFor("typeof window.createVoiceSectionAudition === 'function'");
  const audio = await browser.evaluate(`(async () => {
    async function render(repeat) {
      const ctx = new OfflineAudioContext(1, 1600, 8000);
      const playerStarted = new Promise((resolve, reject) => {
        const player = window.createVoiceSectionAudition({
          getContext: () => ctx,
          attach(handle) { if (handle.isPlaying()) resolve(handle); },
          release() {},
          reportError() { reject(new Error('Could not decode the fixture')); },
        });
        player.play('original', 'section', '/section.wav', { from: 0.5, to: 0.51, duration: 1, repeat });
      });
      const handle = await playerStarted;
      const samples = (await ctx.startRendering()).getChannelData(0);
      handle.stop();
      return {
        selected: samples.filter(value => Math.abs(value - 0.25) < 0.005).length,
        outside: samples.filter(value => value < 0).length,
        silence: samples.filter(value => value === 0).length,
      };
    }
    return { once: await render(false), loop: await render(true) };
  })()`);
  expect(audio).toEqual({
    once: { selected: 80, outside: 0, silence: 1520 },
    loop: { selected: 1600, outside: 0, silence: 0 },
  });
});

test("playing an archived dubbing in the inspector keeps one recording player with a waveform", async () => {
  await browser.navigate(new URL("?dubbing", server.url).href);
  const inspector = '[aria-label="Voice clip inspector"]';
  const play = `${inspector} button[aria-label="Play Archived Dubbing"]`;
  const pause = `${inspector} button[aria-label="Pause Archived Dubbing"]`;
  await waitFor(`document.querySelector(${JSON.stringify(play)})`);
  await browser.click(play);
  await waitFor(`document.querySelector(${JSON.stringify(pause)})`);
  expect(
    await browser.evaluate(
      `document.querySelectorAll(${JSON.stringify(`${play}, ${pause}`)}).length`,
    ),
  ).toBe(1);
  await waitFor(`(() => {
    const slider = document.querySelector('input[aria-label="Seek Archived Dubbing"]');
    const waveform = slider?.closest('[data-slot=slider]')?.previousElementSibling;
    return waveform && !waveform.hidden && waveform.firstElementChild?.shadowRoot?.querySelector('canvas');
  })()`);
});

test("the Speech inspector and dock show one waveform playhead and follow keyboard and pointer seeks", async () => {
  await browser.navigate(new URL("?speech", server.url).href);
  const inspector = '[aria-label="Voice clip inspector"]';
  const dock = '[aria-label="Active audio preview"]';
  const play = `${inspector} button[aria-label="Play Archived Speech"]`;
  const pause = `${inspector} button[aria-label="Pause Archived Speech"]`;
  const input = (region) =>
    `document.querySelector(${JSON.stringify(`${region} input[aria-label="Seek Archived Speech"]`)})`;
  const waveform = (region) =>
    `${input(region)}?.closest('[data-slot=slider]')?.previousElementSibling`;
  const shadow = (region) => `${waveform(region)}?.firstElementChild?.shadowRoot`;
  const cursors = `[${shadow(inspector)}, ${shadow(dock)}].map(root => parseFloat(root.querySelector('[part=cursor]').style.left))`;

  await waitFor(`document.querySelector(${JSON.stringify(play)})`);
  expect(
    await browser.evaluate(
      `${input(inspector)}.closest('[data-slot=slider]').getBoundingClientRect().height > 1`,
    ),
  ).toBe(true);
  await browser.click(play);
  await waitFor(
    `[${waveform(inspector)}, ${waveform(dock)}].every(element => element && !element.hidden && element.firstElementChild?.shadowRoot?.querySelector('canvas'))`,
  );
  await browser.click(pause);
  await waitFor(`document.querySelector(${JSON.stringify(play)})`);
  expect(
    await browser.evaluate(
      `[${input(inspector)}, ${input(dock)}].map(input => input.closest('[data-slot=slider]').getBoundingClientRect().height)`,
    ),
  ).toEqual([1, 1]);

  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ["keyDown", "keyUp"])
      await browser.cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
  };
  await browser.evaluate(`document.querySelector(${JSON.stringify(play)}).focus()`);
  await press("Tab", 9);
  expect(
    await browser.evaluate(
      `${input(inspector)} === document.activeElement && getComputedStyle(${waveform(inspector)}).boxShadow !== 'none'`,
    ),
  ).toBe(true);
  for (const [key, windowsVirtualKeyCode] of [
    ["Home", 36],
    ["ArrowRight", 39],
  ]) {
    await press(key, windowsVirtualKeyCode);
    const position = key === "Home" ? "0" : "0.01";
    await waitFor(
      `${input(inspector)}.value === '${position}' && ${input(dock)}.value === '${position}'`,
    );
  }
  await waitFor(`${cursors}.every(position => Math.abs(position - 1 / 36) < 0.001)`);

  const bounds = await browser.evaluate(`(() => {
    const rect = ${shadow(dock)}.querySelector('[part=wrapper]').getBoundingClientRect();
    return { left: rect.left, width: rect.width, y: Math.round(rect.top + rect.height / 2) };
  })()`);
  for (const [type, fraction, buttons] of [
    ["mouseMoved", 0.3, 0],
    ["mousePressed", 0.3, 1],
    ["mouseMoved", 0.5, 1],
    ["mouseMoved", 0.75, 1],
    ["mouseReleased", 0.75, 0],
  ]) {
    await browser.cdp("Input.dispatchMouseEvent", {
      type,
      x: Math.round(bounds.left + bounds.width * fraction),
      y: bounds.y,
      buttons,
      ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
    });
  }
  await waitFor(`${cursors}.every(position => Math.abs(position - 75) < 0.5)`);
});

test("the browser cancels a touch trim without committing the changed endpoint", async () => {
  await browser.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  try {
    const region = `${wave}?.querySelector('[part~=region]')`;
    const handle = `${wave}?.querySelector('[part~=region-handle-right]')`;
    await waitFor(handle);
    const point = await browser.evaluate(`(() => {
      ${wrapper}.addEventListener('pointerdown', () => window.fixtureTouchTime = performance.now(), {once:true});
      const bounds = ${handle}.getBoundingClientRect();
      return {x:Math.round(bounds.left + bounds.width / 2), y:Math.round(bounds.top + bounds.height / 2)};
    })()`);
    const send = (type, touchPoints) =>
      browser.cdp("Input.dispatchTouchEvent", { type, touchPoints });
    await send("touchStart", [point]);
    await waitFor("performance.now() - window.fixtureTouchTime > 120");
    await send("touchMove", [{ x: point.x + 35, y: point.y }]);
    await send("touchMove", [{ x: point.x + 70, y: point.y }]);
    await waitFor(`parseFloat(${region}.style.right) < 74`);
    await send("touchCancel", []);
    await waitFor(`parseFloat(${region}.style.right) === 75`);
    expect(await browser.evaluate("window.selectionCommits")).toBe(0);
    expect(await browser.evaluate("document.querySelector('output').textContent")).toBe("[1,2]");
  } finally {
    await browser.cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
});
