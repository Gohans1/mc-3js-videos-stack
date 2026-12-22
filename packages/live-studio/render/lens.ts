import * as THREE from "three";

import { LENS_MARGIN, type LensFault, lensFaults } from "../checks/lens";
import { spanOf } from "../src/frame";
import { createProgressHeartbeat } from "../src/render-health.mjs";
import { post } from "./lab";
import { pairOf } from "./target";

const FPS = 30;
const SHOWN = 30;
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

export const lensCheck =
  (render, cuts: number[], lastFrame: number, checkHealth = () => {}, send = post) =>
  async (_target: string, from: number, to: number) => {
    const draw = render.renderFrame?.bind(render) ?? render;
    const { scene, objects = [] } = render.tools ?? {};
    if (!scene || !render.tools.camera)
      return ["ERROR --check lens requires draw.tools.scene and draw.tools.camera on the film"];
    const options = {
      bvhs: new WeakMap(),
      rows: new WeakMap(),
      labels: new Map(objects.map((e) => pairOf(e))),
    };
    const { first, last } = spanOf([from, to], FPS, lastFrame);
    const spans: (LensFault & { from: number; to: number })[] = [];
    const open = new Map<string, (typeof spans)[number]>();
    let before: THREE.Vector3 | undefined;
    let sent: Promise<unknown> | undefined;
    const heartbeat = createProgressHeartbeat({
      minIntervalMs: 2000,
      send: () => (sent = send("/alive", "").catch(() => {})),
    });

    for (let f = first; f <= last; f++) {
      checkHealth();
      const t = f / FPS;
      await draw(t, POSE_ONLY);
      if (heartbeat()) await sent;
      const camera = render.tools.camera;
      const cut = cuts.some((c) => c > (f - 1) / FPS + 1e-6 && c <= t + 1e-6);
      const faults = lensFaults(scene, camera, cut ? undefined : before, options);
      before = camera.getWorldPosition(before ?? new THREE.Vector3());
      for (const fault of faults) {
        const key = `${fault.kind} ${fault.name}`;
        const span = open.get(key);
        if (span && t - span.to < 1.5 / FPS) span.to = t;
        else {
          const started = { ...fault, from: t, to: t };
          open.set(key, started);
          spans.push(started);
        }
      }
    }

    await send(
      "/still/lens.json",
      JSON.stringify(
        {
          status: spans.length ? "fail" : "pass",
          margin: LENS_MARGIN,
          from: first / FPS,
          to: last / FPS,
          findings: spans,
        },
        null,
        2,
      ),
    );
    const head = `lens ${(first / FPS).toFixed(2)}-${(last / FPS).toFixed(2)} s at ${FPS} fps, surfaces within camera.near + ${LENS_MARGIN} m`;
    if (!spans.length) return [`${head}: PASS`];
    return [
      `${head}:`,
      ...spans.slice(0, SHOWN).map((s) => {
        const at = s.to > s.from ? `${s.from.toFixed(2)}-${s.to.toFixed(2)}` : s.from.toFixed(2);
        return `  ${at} s ${SAYS[s.kind]} ${s.name}`;
      }),
      ...(spans.length > SHOWN ? [`  ${spans.length - SHOWN} more in renders/lens.json`] : []),
      `ERROR lens: ${spans.length} finding(s) (renders/lens.json); mesh.userData.skipClearance = true drops a surface that is meant to be there`,
    ];
  };
