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

type Span = LensFault & { from: number; to: number };
export type LensReport = {
  from: number;
  to: number;
  findings: Span[];
  switched: Switched[];
  notJudged: Partial<Record<Unjudged, string[]>>;
};

const lensPass = (render, cuts: number[], windows: [number, number][], send: typeof post, sofar?: LensReport) => {
  const draw = render.renderFrame?.bind(render) ?? render;
  const { scene, objects = [] } = render.tools;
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
  const pose = (f: number) => draw(f / FPS, POSE_ONLY);
  const watch = switchWatch(scene, options.labels, () => render.tools.camera, (t) => draw(t, POSE_ONLY), {
    cuts,
    windows,
    fps: FPS,
  });
  let spans: Span[] = [];
  const open = new Map<string, Span>();
  let before: THREE.Vector3 | undefined;
  let posed = Number.NaN;
  let kept = sofar;

  const judge = async (f: number) => {
    const t = f / FPS;
    const follows = f === posed + 1;
    posed = f;
    const camera = render.tools.camera;
    const cut = cuts.some((c) => c > (f - 1) / FPS + 1e-6 && c <= t + 1e-6);
    const faults = lensFaults(scene, camera, follows && !cut ? before : undefined, options);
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
  };

  const forget = () => {
    spans = [];
    open.clear();
    watch.found.length = 0;
  };

  const report = async (first: number, last: number) => {
    const notJudged = Object.fromEntries([...unjudged].map(([why, meshes]) => [why, [...new Set(meshes.values())]]));
    const found = { findings: spans, switched: [...watch.found], notJudged };
    forget();
    kept = {
      from: Math.min(kept?.from ?? Infinity, first / FPS),
      to: Math.max(kept?.to ?? 0, last / FPS),
      findings: [...(kept?.findings ?? []), ...found.findings],
      switched: [...(kept?.switched ?? []), ...found.switched],
      notJudged: { ...kept?.notJudged, ...notJudged },
    };
    await send(
      "/still/lens.json",
      JSON.stringify({ status: kept.findings.length ? "fail" : "pass", margin: LENS_MARGIN, ...kept }, null, 2),
    );
    const head = `lens ${(first / FPS).toFixed(2)}-${(last / FPS).toFixed(2)} s at ${FPS} fps, surfaces within camera.near + ${LENS_MARGIN} m`;
    const skipped = [
      ...Object.entries(notJudged).map(([why, names]) => `${why} ${listed(names)}`),
      "inside any prop built from open meshes",
      "where a shader patch the check cannot read moves them",
    ].join("; ");
    const limits = [`  not judged: ${skipped}`];
    const switched = [
      ...found.switched
        .slice(0, SHOWN)
        .map((s) => `WARN ${s.kind} off a cut: "${s.name}" at ${s.at.toFixed(2)} s, ${where(s)}`),
      ...(found.switched.length > SHOWN
        ? [`WARN ${found.switched.length - SHOWN} more switched in view in renders/lens.json`]
        : []),
    ];
    if (!found.findings.length) return [`${head}: PASS`, ...limits, ...switched];
    return [
      `${head}:`,
      ...limits,
      ...switched,
      ...found.findings.slice(0, SHOWN).map((s) => {
        const at = s.to > s.from ? `${s.from.toFixed(2)}-${s.to.toFixed(2)}` : s.from.toFixed(2);
        return `  ${at} s ${SAYS[s.kind]} ${s.name}`;
      }),
      ...(found.findings.length > SHOWN ? [`  ${found.findings.length - SHOWN} more in renders/lens.json`] : []),
      `ERROR lens: ${found.findings.length} finding(s) (renders/lens.json); mesh.userData.skipClearance = true drops a surface that is meant to be there`,
    ];
  };

  return { pose, judge, forget, report, posed: () => posed };
};

export const lensCheck =
  (render, cuts: number[], lastFrame: number, checkHealth = () => {}, send = post, windows: [number, number][] = []) =>
  async (_target: string, from: number, to: number) => {
    if (!render.tools?.scene || !render.tools.camera)
      return ["ERROR --check lens requires draw.tools.scene and draw.tools.camera on the film"];
    const pass = lensPass(render, cuts, windows, send);
    const { first, last } = spanOf([from, to], FPS, lastFrame);
    let sent: Promise<unknown> | undefined;
    const heartbeat = createProgressHeartbeat({
      minIntervalMs: 2000,
      send: () => (sent = send("/alive", "").catch(() => {})),
    });
    for (let f = first; f <= last; f++) {
      checkHealth();
      await pass.pose(f);
      if (heartbeat()) await sent;
      await pass.judge(f);
    }
    return pass.report(first, last);
  };

export function draftLens(render, cuts: number[], windows: [number, number][], send = post, sofar?: LensReport) {
  let pass: ReturnType<typeof lensPass> | undefined;
  let first = 0;
  let last = 0;
  let spent = 0;
  let took = 0;
  let broken = "";
  const safely = async (run: () => Promise<unknown>) => {
    if (broken) return;
    const started = performance.now();
    try {
      pass ??= lensPass(render, cuts, windows, send, sofar);
      await run();
    } catch (error) {
      broken = (error as Error).message;
    }
    const ms = performance.now() - started;
    took += ms;
    spent += ms;
  };
  return {
    begin: (f: number) =>
      safely(async () => {
        if (f > 0 && pass!.posed() !== f - 1) {
          await pass!.pose(f - 1);
          await pass!.judge(f - 1);
        }
        pass!.forget();
        first = last = f;
      }),
    frame: (f: number) =>
      safely(() => {
        last = f;
        return pass!.judge(f);
      }),
    took: () => {
      const ms = took;
      took = 0;
      return ms;
    },
    async end(): Promise<string[]> {
      let lines: string[] = [];
      await safely(async () => (lines = await pass!.report(first, last)));
      if (broken) return [`WARN lens skipped: ${broken}`];
      const seconds = (spent / 1000).toFixed(1);
      spent = 0;
      return [...lines.map((line) => line.replace(/^ERROR /, "WARN ")), `lens added ${seconds}s to these frames (--no-lens skips it)`];
    },
  };
}
