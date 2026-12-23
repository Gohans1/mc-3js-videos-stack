import * as THREE from "three";

import { type Switched, switchWatch } from "../checks/appear";
import { LENS_MARGIN, type LensFault, lensFaults, type Unjudged } from "../checks/lens";
import { spanOf } from "../src/frame";
import { createProgressHeartbeat } from "../src/render-health.mjs";
import { post } from "./lab";
import { pairOf } from "./target";

const FPS = 30;
const SHOWN = 30;
const NAMED = 4;
const DRAFT_BUDGET_MS = 60_000;
const POSE_ONLY = Object.freeze({
  pictureVisible: false,
  layersVisible: false,
  adjustmentsVisible: false,
});
const SAYS = {
  near: "the lens touches",
  inside: "the lens is inside",
  crossed: "the lens passes through",
};
const where = ({ x, y }: Switched) =>
  `${["top", "middle", "bottom"][Math.min(2, Math.floor(y * 3))]} ${["left", "centre", "right"][Math.min(2, Math.floor(x * 3))]} of the frame (${x.toFixed(2)}, ${y.toFixed(2)})`;
const listed = (names: string[]) =>
  names
    .slice(0, NAMED)
    .map((name) => `"${name}"`)
    .join(", ") + (names.length > NAMED ? ` +${names.length - NAMED} more` : "");

export const lensCheck =
  (render, cuts: number[], lastFrame: number, checkHealth = () => {}, send = post, windows: [number, number][] = []) =>
  async (_target: string, from: number, to: number, budgetMs = Infinity) => {
    const draw = render.renderFrame?.bind(render) ?? render;
    const { scene, objects = [] } = render.tools ?? {};
    if (!scene || !render.tools.camera)
      return ["ERROR --check lens requires draw.tools.scene and draw.tools.camera on the film"];
    const unjudged = new Map<Unjudged, Map<THREE.Object3D, string>>();
    const options = {
      bvhs: new WeakMap(),
      versions: new WeakMap(),
      rows: new WeakMap(),
      labels: new Map(objects.map((e) => pairOf(e))),
      worlds: new Map(),
      shaders: new WeakMap(),
      unjudged,
    };
    const watch = switchWatch(scene, options.labels, () => render.tools.camera, (t) => draw(t, POSE_ONLY), {
      cuts,
      windows,
      fps: FPS,
    });
    const { first, last } = spanOf([from, to], FPS, lastFrame);
    const started = performance.now();
    let seen = first;
    const spans: (LensFault & { from: number; to: number })[] = [];
    const open = new Map<string, (typeof spans)[number]>();
    let before: THREE.Vector3 | undefined;
    let sent: Promise<unknown> | undefined;
    const heartbeat = createProgressHeartbeat({
      minIntervalMs: 2000,
      send: () => (sent = send("/alive", "").catch(() => {})),
    });

    for (let f = first; f <= last && (f === first || performance.now() - started < budgetMs); f++) {
      seen = f;
      checkHealth();
      const t = f / FPS;
      await draw(t, POSE_ONLY);
      if (heartbeat()) await sent;
      const camera = render.tools.camera;
      const cut = cuts.some((c) => c > (f - 1) / FPS + 1e-6 && c <= t + 1e-6);
      const faults = lensFaults(scene, camera, cut ? undefined : before, options);
      before = camera.getWorldPosition(before ?? new THREE.Vector3());
      await watch.frame(f);
      for (const fault of faults) {
        const key = `${fault.kind} ${fault.name}`;
        const span = open.get(key);
        if (span && t - span.to < 1.5 / FPS) span.to = t;
        else {
          const opened = { ...fault, from: t, to: t };
          open.set(key, opened);
          spans.push(opened);
        }
      }
    }

    const notJudged = Object.fromEntries([...unjudged].map(([why, meshes]) => [why, [...new Set(meshes.values())]]));
    await send(
      "/still/lens.json",
      JSON.stringify(
        {
          status: spans.length ? "fail" : seen < last ? "partial" : "pass",
          margin: LENS_MARGIN,
          from: first / FPS,
          to: seen / FPS,
          findings: spans,
          switched: watch.found,
          notJudged,
        },
        null,
        2,
      ),
    );
    const head = `lens ${(first / FPS).toFixed(2)}-${(seen / FPS).toFixed(2)} s at ${FPS} fps, surfaces within camera.near + ${LENS_MARGIN} m`;
    const skipped = [
      ...Object.entries(notJudged).map(([why, names]) => `${why} ${listed(names)}`),
      "inside any prop built from open meshes",
      "where a shader patch the check cannot read moves them",
    ].join("; ");
    const rest = [(seen + 1) / FPS, (last + 1) / FPS].map((s) => s.toFixed(2));
    const limits = [
      `  not judged: ${skipped}`,
      ...(seen < last
        ? [`WARN lens stopped at its ${budgetMs / 1000} s budget, ${rest.join("-")} s not checked: bun run render stills --check lens:${rest.join(",")}`]
        : []),
    ];
    const switched = [
      ...watch.found
        .slice(0, SHOWN)
        .map((s) => `WARN ${s.kind} off a cut: "${s.name}" at ${s.at.toFixed(2)} s, ${where(s)}`),
      ...(watch.found.length > SHOWN ? [`WARN ${watch.found.length - SHOWN} more switched in view in renders/lens.json`] : []),
    ];
    if (!spans.length) return [`${head}: PASS`, ...limits, ...switched];
    return [
      `${head}:`,
      ...limits,
      ...switched,
      ...spans.slice(0, SHOWN).map((s) => {
        const at = s.to > s.from ? `${s.from.toFixed(2)}-${s.to.toFixed(2)}` : s.from.toFixed(2);
        return `  ${at} s ${SAYS[s.kind]} ${s.name}`;
      }),
      ...(spans.length > SHOWN ? [`  ${spans.length - SHOWN} more in renders/lens.json`] : []),
      `ERROR lens: ${spans.length} finding(s) (renders/lens.json); mesh.userData.skipClearance = true drops a surface that is meant to be there`,
    ];
  };

export async function draftLens(
  run,
  clip,
  ranges: [number, number][],
  fps: number,
  markDone: () => unknown = () => {},
): Promise<string[]> {
  const drawn: [number, number][] = clip.span
    ? [clip.span]
    : (clip.only ?? ranges.map((_, i) => i))
        .filter((i) => ranges[i] && !clip.unchanged?.includes(i))
        .map((i) => ranges[i]!);
  if (!drawn.length) return [];
  await markDone();
  try {
    const lines: string[] = await run(
      "",
      Math.min(...drawn.map(([first]) => first)) / fps,
      (Math.max(...drawn.map(([, last]) => last)) + 1) / fps,
      DRAFT_BUDGET_MS,
    );
    return lines.map((line) => line.replace(/^ERROR /, "WARN "));
  } catch (error) {
    return [`WARN lens skipped: ${(error as Error).message}`];
  }
}
