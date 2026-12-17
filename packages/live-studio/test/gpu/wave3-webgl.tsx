import { createRoot } from "react-dom/client";
import * as THREE from "three";

import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { OpenFilmPreview } from "../../app/openfilm/Preview";
import { buildFinal, disposeFinal, setFinal } from "../../app/picture/render";

type BuildHook = (
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  draft: boolean,
) => unknown;

declare global {
  interface Window {
    __wave3BuildScene?: BuildHook;
  }
}

const makeThreeDraw = (
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  spies?: { draw: number; composer: number; post: number; renderer: number; lookdev?: number },
) => {
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100);
  camera.position.z = 3;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: 0x33aa77 }),
  );
  scene.add(mesh);
  const origDispose = renderer.dispose.bind(renderer);
  renderer.dispose = () => {
    if (spies) spies.renderer++;
    origDispose();
  };
  const draw = Object.assign(
    () => {
      renderer.render(scene, camera);
    },
    {
      dispose: () => {
        if (spies) spies.draw++;
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      },
      tools: {
        scene,
        camera,
        renderer,
        composer: {
          dispose: () => {
            if (spies) spies.composer++;
          },
        },
        post: {
          dispose: () => {
            if (spies) spies.post++;
          },
        },
        lookdev: {
          dispose: () => {
            if (spies && typeof spies.lookdev === "number") spies.lookdev++;
          },
        },
        free: {
          on: false,
          fov: 50,
          p: new THREE.Vector3(),
          l: new THREE.Vector3(),
        },
      },
    },
  );
  return { draw, renderer, gl: renderer.getContext() };
};

const setupFinalHost = () => {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.hidden = true;
  canvas.className = "pointer-events-none absolute inset-0 block size-full";
  host.appendChild(canvas);
  document.body.appendChild(host);
  S.el = {
    ...S.el,
    final: canvas,
    shutter: document.createElement("canvas"),
    canvas: document.createElement("canvas"),
  } as typeof S.el;
  S.tools = {
    free: { on: false, fov: 50, p: new THREE.Vector3(), l: new THREE.Vector3() },
  } as unknown as typeof S.tools;
  set({ final: false, filmView: "m", loading: "" });
  return host;
};

Object.assign(window, {
  async testFinalToggleAndMidBuildRace() {
    const host = setupFinalHost();
    try {
      const canvases: HTMLCanvasElement[] = [];
      const contexts: WebGLRenderingContextBase[] = [];
      window.__wave3BuildScene = (canvas, w, h) => {
        const built = makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64));
        canvases.push(canvas);
        contexts.push(built.gl);
        return built.draw;
      };

      await setFinal(true);
      const firstReady = S.finalRenderer.kind === "ready" && !contexts[0]!.isContextLost();
      await setFinal(false);
      const afterFirstDispose = {
        idle: S.finalRenderer.kind === "idle",
        oldContextLost: contexts[0]!.isContextLost(),
        canvasReplaced: S.el.final !== canvases[0],
        sameHost: S.el.final.parentElement === host,
        hidden: S.el.final.hidden,
      };

      await setFinal(true);
      const secondReady =
        S.finalRenderer.kind === "ready" &&
        canvases[1] !== canvases[0] &&
        !contexts[1]!.isContextLost();
      await setFinal(false);

      const staleSpies = { draw: 0, composer: 0, post: 0, renderer: 0 };
      let staleGl: WebGLRenderingContextBase | null = null;
      let resolveStaleEntered!: () => void;
      const staleEntered = new Promise<void>((res) => {
        resolveStaleEntered = res;
      });
      let resolveStale!: (value: unknown) => void;
      const staleGate = new Promise((res) => {
        resolveStale = res;
      });
      let buildCalls = 0;
      let freshGl: WebGLRenderingContextBase | null = null;
      let freshDrawRef: unknown = null;

      window.__wave3BuildScene = async (canvas, w, h) => {
        const call = ++buildCalls;
        if (call === 1) {
          resolveStaleEntered();
          await staleGate;
          const built = makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64), staleSpies);
          staleGl = built.gl;
          return built.draw;
        }
        const built = makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64));
        freshGl = built.gl;
        freshDrawRef = built.draw;
        return built.draw;
      };

      const staleCanvas = S.el.final;
      const p1 = buildFinal();
      await staleEntered;
      const wasBuilding = S.finalRenderer.kind === "building";
      disposeFinal();
      const afterCancelCanvasSwapped = S.el.final !== staleCanvas && S.finalRenderer.kind === "idle";

      const p2 = buildFinal();
      resolveStale(undefined);
      let p1Cancelled = false;
      try {
        await p1;
      } catch (err) {
        p1Cancelled = err instanceof Error && err.name === "AbortError";
      }
      const p2Draw = await p2;
      const raceResult = {
        wasBuilding,
        afterCancelCanvasSwapped,
        p1Cancelled,
        staleSpies: { ...staleSpies },
        staleContextLost: staleGl ? (staleGl as WebGLRenderingContextBase).isContextLost() : false,
        freshStored:
          S.finalRenderer.kind === "ready" &&
          S.finalRenderer.draw === freshDrawRef &&
          p2Draw === freshDrawRef,
        freshAlive: freshGl ? !(freshGl as WebGLRenderingContextBase).isContextLost() : false,
        loadingCleared: get().loading === "",
      };
      disposeFinal();
      return { firstReady, afterFirstDispose, secondReady, raceResult };
    } finally {
      disposeFinal();
      host.remove();
    }
  },

  async testSplitExitAndLookdevDispose() {
    const host = setupFinalHost();
    try {
      const spies = { draw: 0, composer: 0, post: 0, renderer: 0, lookdev: 0 };
      let splitGl: WebGLRenderingContextBase | null = null;
      window.__wave3BuildScene = (canvas, w, h) => {
        const built = makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64), spies);
        splitGl = built.gl;
        return built.draw;
      };

      set({ free: true, filmView: "split", final: false });
      const prevCanvas = S.el.final;
      await buildFinal();
      const readyBeforeExit =
        S.finalRenderer.kind === "ready" &&
        Boolean(splitGl && !(splitGl as WebGLRenderingContextBase).isContextLost());

      set({ free: false });
      const afterFreeExit = {
        idle: S.finalRenderer.kind === "idle",
        contextLost: Boolean(splitGl && (splitGl as WebGLRenderingContextBase).isContextLost()),
        canvasReplaced: S.el.final !== prevCanvas && S.el.final.hidden,
        lookdevDisposed: spies.lookdev,
        filmViewStillSplit: get().filmView === "split",
      };

      set({ free: true, filmView: "split", final: true });
      await buildFinal();
      set({ free: false });
      const keptWhenFinalEnabled = S.finalRenderer.kind === "ready";
      disposeFinal();

      const pendingSpies = { draw: 0, composer: 0, post: 0, renderer: 0, lookdev: 0 };
      let releaseGate!: () => void;
      const gate = new Promise<void>((res) => {
        releaseGate = res;
      });
      let entered!: () => void;
      const onEntered = new Promise<void>((res) => {
        entered = res;
      });
      window.__wave3BuildScene = async (canvas, w, h) => {
        entered();
        await gate;
        return makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64), pendingSpies).draw;
      };

      set({ free: true, filmView: "split", final: false });
      const pendingBuild = buildFinal();
      await onEntered;
      set({ free: false });
      releaseGate();
      let pendingCancelled = false;
      try {
        await pendingBuild;
      } catch (err) {
        pendingCancelled = err instanceof Error && err.name === "AbortError";
      }

      return {
        readyBeforeExit,
        afterFreeExit,
        keptWhenFinalEnabled,
        pendingCancelled,
        pendingLookdevDisposed: pendingSpies.lookdev,
      };
    } finally {
      disposeFinal();
      set({ free: false, filmView: "m", final: false, loading: "" });
      host.remove();
    }
  },

  async testOpenFilmPreviewContextLifecycle() {
    const mainCanvas = document.createElement("canvas");
    mainCanvas.width = 64;
    mainCanvas.height = 64;
    document.body.appendChild(mainCanvas);
    const mainRenderer = new THREE.WebGLRenderer({ canvas: mainCanvas, preserveDrawingBuffer: true });
    const mainScene = new THREE.Scene();
    const mainCam = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
    mainRenderer.render(mainScene, mainCam);
    const mainGl = mainRenderer.getContext();

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const recipe = {
      id: "shader/wave3-test",
      title: "Wave3 Shader",
      cat: "transition",
      group: "basic",
      about: "test",
      render: "shader",
      durationMs: 1000,
    };

    try {
      const root = createRoot(mount);
      root.render(<OpenFilmPreview recipe={recipe} props={{ intensity: 0.2 }} />);
      await new Promise((r) => setTimeout(r, 80));
      const initialCanvas = mount.querySelector("canvas") as HTMLCanvasElement | null;
      const initialGl = initialCanvas?.getContext("webgl2") ?? null;
      let sameCanvasAcrossProps = Boolean(initialCanvas && initialGl && !initialGl.isContextLost());
      for (let i = 0; i < 6; i++) {
        root.render(<OpenFilmPreview recipe={recipe} props={{ intensity: 0.2 + i * 0.1 }} />);
        await new Promise((r) => setTimeout(r, 25));
        const curCanvas = mount.querySelector("canvas") as HTMLCanvasElement | null;
        if (curCanvas !== initialCanvas || !initialGl || initialGl.isContextLost()) {
          sameCanvasAcrossProps = false;
        }
      }
      root.unmount();
      await new Promise((r) => setTimeout(r, 80));
      const releasedAfterUnmount = Boolean(initialGl?.isContextLost());

      let cyclesPassed = 0;
      for (let i = 0; i < 20; i++) {
        const cycleRoot = createRoot(mount);
        cycleRoot.render(
          <OpenFilmPreview
            recipe={{ ...recipe, id: `shader/wave3-cycle-${i}`, title: `Cycle ${i}` }}
            props={{ step: i }}
          />,
        );
        await new Promise((r) => setTimeout(r, 25));
        const c = mount.querySelector("canvas") as HTMLCanvasElement | null;
        const gl = c?.getContext("webgl2") ?? null;
        const alive = Boolean(gl && !gl.isContextLost());
        cycleRoot.unmount();
        await new Promise((r) => setTimeout(r, 25));
        const lost = Boolean(gl?.isContextLost());
        if (alive && lost) cyclesPassed++;
      }

      mainRenderer.render(mainScene, mainCam);
      return {
        sameCanvasAcrossProps,
        releasedAfterUnmount,
        cyclesPassed,
        mainViewportAlive: !mainGl.isContextLost(),
      };
    } finally {
      mainRenderer.dispose();
      mainRenderer.forceContextLoss();
      mainCanvas.remove();
      mount.remove();
    }
  },
});
