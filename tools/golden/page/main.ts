import { beginFrame, createStageRenderer, drawScene, finished, present } from "golden/side";
import * as THREE from "three";

import { GROUPS } from "./scenes";
import { settled } from "./settle";
import { type Draw, HEIGHT, type Scene, type Stage, WIDTH } from "./stage";

const STEADY_FRAMES = 12;
const FIELD_OF_VIEW = 34;
const BLANK_RANGE = 16;

type Job = { id: string; group: string } | { id: "" };

/** The same numbers on every run and on both sides. */
function seedRandom(seed: number) {
  let state = seed;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

async function newStage(): Promise<Stage> {
  const renderer = await createStageRenderer(document.createElement("canvas"), WIDTH, HEIGHT);
  renderer.setClearColor(0x1d1e22, 1);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, WIDTH / HEIGHT, 0.05, 1000);
  return { renderer, scene: new THREE.Scene(), camera, width: WIDTH, height: HEIGHT };
}

/** A picture of one colour proves nothing: a broken port could match it. */
function refuseBlank(pixels: Uint8ClampedArray) {
  const [low, high] = [[255, 255, 255], [0, 0, 0]];
  for (let i = 0; i < pixels.length; i++) {
    const channel = i % 4;
    if (channel === 3) continue;
    low[channel] = Math.min(low[channel]!, pixels[i]!);
    high[channel] = Math.max(high[channel]!, pixels[i]!);
  }
  if (Math.max(...high.map((most, i) => most - low[i]!)) < BLANK_RANGE) throw new Error(`the picture is blank: every pixel is about rgb(${high})`);
}

async function png(picture: ImageBitmap): Promise<Blob> {
  const sheet = new OffscreenCanvas(picture.width, picture.height);
  const pen = sheet.getContext("2d")!;
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, picture.width, picture.height);
  pen.drawImage(picture, 0, 0);
  refuseBlank(pen.getImageData(0, 0, picture.width, picture.height).data);
  return sheet.convertToBlob({ type: "image/png" });
}

/** A part that moves, drawn only as it starts, could be broken from its first step on. */
function refuseUnmoved(root: THREE.Object3D, { times, still }: Scene) {
  if (times || still) return;
  root.traverse((child) => {
    if (typeof child.userData.update === "function") throw new Error(`${child.name || child.type} moves (userData.update), but the scene has no times; give it some, or say in "still" why one moment is enough`);
  });
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;

async function run(id: string, group: string) {
  const scene = (await GROUPS[group]!()).scenes.find((one) => one.id === id);
  if (!scene) throw new Error(`the group ${group} has no scene ${id}`);
  const from = performance.now();
  const stage = await newStage();
  seedRandom(1);
  const made = await scene.build(stage);
  stage.camera.updateProjectionMatrix();
  stage.camera.updateMatrixWorld();
  await settled();
  refuseUnmoved(stage.scene, scene);
  const draw: Draw = made ?? (() => drawScene(stage.renderer, stage.scene, stage.camera));
  const frame = async (t: number) => {
    beginFrame(stage.renderer, t);
    return (await draw(t)) ?? present(stage.renderer);
  };
  const ready = performance.now() - from;

  const times = scene.times ?? [0];
  let first = 0;
  for (const [i, t] of times.entries()) {
    const start = performance.now();
    // No await between the two: a WebGPU canvas loses its picture when the task ends.
    const shown = await frame(t);
    const picture = createImageBitmap(shown);
    await finished(stage.renderer, shown);
    if (i === 0) first = performance.now() - start;
    const sent = await fetch(`/shot/${i}/${id}`, { method: "POST", body: await png(await picture) });
    if (!sent.ok) throw new Error(`the server refused shot ${i}: ${await sent.text()}`);
  }

  const steady: number[] = [];
  for (let i = 0; i < STEADY_FRAMES; i++) {
    const start = performance.now();
    await finished(stage.renderer, await frame(times.at(-1)!));
    steady.push(performance.now() - start);
  }
  return { ready_ms: ready, first_ms: first, steady_ms: median(steady) };
}

const problems: string[] = [];
const { error, warn } = console;
const noted = (kind: "error" | "warning", say: typeof error) => (...parts: unknown[]) => {
  problems.push(`${kind}: ${parts.map((part) => (part instanceof Error ? (part.stack ?? part.message) : String(part))).join(" ")}`.slice(0, 2000));
  say(...parts);
};
console.error = noted("error", error);
console.warn = noted("warning", warn);

/** three.js reports a shader or pipeline that does not compile only here, and goes on without the object. */
function refuseErrors() {
  const first = problems.find((one) => one.startsWith("error: "));
  if (first) throw new Error(`the console says ${first}`);
}

/** A picture that does not load rejects with the event of its <img>, which says nothing by itself. */
function told(cause: unknown): string {
  if (cause instanceof Event && cause.target instanceof HTMLImageElement) return `Error: the picture ${cause.target.src} did not load`;
  return cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
}

const { id, ...rest } = (await (await fetch("/next")).json()) as Job;
if (id) {
  let outcome: Record<string, unknown>;
  const failed = new Promise<never>((_, reject) => {
    window.addEventListener("error", (event: ErrorEvent) => reject(event.error ?? new Error(event.message)));
    window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => reject(event.reason));
  });
  try {
    outcome = { error: "", ...(await Promise.race([run(id, (rest as { group: string }).group), failed])) };
    refuseErrors();
  } catch (cause) {
    outcome = { error: told(cause), ready_ms: 0, first_ms: 0, steady_ms: 0 };
  }
  await fetch("/done", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...outcome, problems: problems.slice(0, 20) }) });
  location.reload();
}
