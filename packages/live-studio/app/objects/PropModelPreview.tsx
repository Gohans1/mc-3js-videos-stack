import { useEffect, useRef, useState } from "react";
import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  Line,
  LoadingManager,
  type Material,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Points,
  Scene,
  Sphere,
  Texture,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";

function disposeModel(model: Object3D) {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  model.traverse((node) => {
    if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material))
        if (value instanceof Texture) textures.add(value);
    }
  });
  for (const material of materials) material.dispose();
  for (const texture of textures) {
    if (texture.image instanceof ImageBitmap) texture.image.close();
    texture.dispose();
  }
}

export default function PropModelPreview({ url }: { url: string }) {
  const host = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loadState, setLoadState] = useState<{
    url: string;
    status: "loading" | "ready" | "error";
    errorMessage?: string;
  }>({ url, status: "loading" });
  const status = loadState.url === url ? loadState.status : "loading";
  const errorMessage = loadState.url === url ? loadState.errorMessage : undefined;

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const element = document.createElement("canvas");
    element.setAttribute("aria-label", "3D preview. Use arrow keys to rotate.");
    element.tabIndex = -1;
    element.className =
      "bg-background focus-visible:ring-ring block size-full rounded-md focus-visible:ring-2";
    container.replaceChildren(element);
    canvasRef.current = element;
    const abort = new AbortController();
    let renderer: WebGLRenderer | undefined;
    let ktx2: KTX2Loader | undefined;
    const scene = new Scene();
    const camera = new PerspectiveCamera(40);
    const controls = new OrbitControls(camera, element);
    controls.enablePan = false;
    scene.add(new HemisphereLight(0xffffff, 0x68615a, 2));
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(3, 5, 4);
    scene.add(key);
    let model: Object3D | undefined;
    let glReleased = false;
    let unmounted = false;
    const releaseGl = (options?: { contextAlreadyLost?: boolean }) => {
      if (glReleased) return;
      glReleased = true;
      const activeModel = model;
      const activeKtx2 = ktx2;
      const activeRenderer = renderer;
      model = undefined;
      ktx2 = undefined;
      renderer = undefined;
      if (activeModel) {
        scene.remove(activeModel);
        try {
          disposeModel(activeModel);
        } catch {}
      }
      try {
        activeKtx2?.dispose();
      } catch {}
      if (activeRenderer) {
        let alreadyLost = options?.contextAlreadyLost === true;
        if (!alreadyLost) {
          try {
            alreadyLost = Boolean(activeRenderer.getContext?.()?.isContextLost?.());
          } catch {}
        }
        try {
          activeRenderer.dispose();
        } catch {}
        if (!alreadyLost) {
          try {
            activeRenderer.forceContextLoss();
          } catch {}
        }
      }
    };
    const draw = () => {
      if (model && !abort.signal.aborted) renderer?.render(scene, camera);
    };
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!renderer || !width || !height) return;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    controls.addEventListener("change", draw);
    const keydown = (event: KeyboardEvent) => {
      const step = Math.PI / 12;
      if (event.key === "ArrowLeft") controls.rotateLeft(step);
      else if (event.key === "ArrowRight") controls.rotateLeft(-step);
      else if (event.key === "ArrowUp") controls.rotateUp(step);
      else if (event.key === "ArrowDown") controls.rotateUp(-step);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    element.addEventListener("keydown", keydown);
    const onContextLost = (event: Event) => {
      if (unmounted || glReleased) return;
      event.preventDefault();
      abort.abort();
      releaseGl({ contextAlreadyLost: true });
      setLoadState({
        url,
        status: "error",
        errorMessage: "3D preview lost its graphics context.",
      });
    };
    element.addEventListener("webglcontextlost", onContextLost);

    const load = async () => {
      const response = await fetch(url, { signal: abort.signal, redirect: "error" });
      if (!response.ok) throw new Error("Model unavailable");
      const bytes = await response.arrayBuffer();
      if (abort.signal.aborted) return;
      renderer = new WebGLRenderer({ canvas: element, alpha: true, antialias: true });
      const manager = new LoadingManager().setURLModifier((uri) =>
        uri.startsWith("blob:") || uri.startsWith("data:") || uri.startsWith("/__basis/")
          ? uri
          : "data:,",
      );
      const loader = new GLTFLoader(manager);
      loader.setMeshoptDecoder(MeshoptDecoder);
      ktx2 = new KTX2Loader(manager).setTranscoderPath("/__basis/").detectSupport(renderer);
      loader.setKTX2Loader(ktx2);
      const { scene: loaded } = await loader.parseAsync(bytes, "");
      if (abort.signal.aborted) {
        disposeModel(loaded);
        return;
      }
      model = loaded;
      const bounds = new Box3().setFromObject(model);
      if (bounds.isEmpty()) throw new Error("Model is empty");
      const { center, radius } = bounds.getBoundingSphere(new Sphere());
      const size = Math.max(radius, 0.001);
      const aspect = element.clientWidth / Math.max(element.clientHeight, 1);
      const distance = (size * 3.5) / Math.min(aspect || 1, 1);
      camera.near = size / 100;
      camera.far = Math.max(size * 50, distance * 2);
      camera.position.copy(center).addScaledVector(key.position.clone().normalize(), distance);
      controls.target.copy(center);
      controls.minDistance = size * 1.1;
      controls.maxDistance = Math.max(size * 12, distance);
      scene.add(model);
      controls.update();
      resize();
      setLoadState({ url, status: "ready" });
    };
    void load().catch(() => {
      releaseGl();
      if (!unmounted && !abort.signal.aborted) setLoadState({ url, status: "error" });
    });
    return () => {
      unmounted = true;
      abort.abort();
      element.removeEventListener("keydown", keydown);
      element.removeEventListener("webglcontextlost", onContextLost);
      controls.removeEventListener("change", draw);
      controls.dispose();
      observer.disconnect();
      releaseGl();
      element.remove();
      if (canvasRef.current === element) canvasRef.current = null;
    };
  }, [url]);

  useEffect(() => {
    if (canvasRef.current) canvasRef.current.tabIndex = status === "ready" ? 0 : -1;
  }, [status, url]);

  return (
    <div className="relative">
      <div ref={host} className="bg-background aspect-[4/3] max-h-[65dvh] w-full rounded-md" />
      {status !== "ready" && (
        <p
          role="status"
          className="text-muted-foreground pointer-events-none absolute inset-0 grid place-items-center px-4 text-center"
        >
          {status === "loading"
            ? "Loading 3D preview…"
            : (errorMessage ?? "Could not open this 3D preview.")}
        </p>
      )}
    </div>
  );
}
