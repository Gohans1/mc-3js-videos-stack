import * as THREE from "three";

export interface PictureTools {
  renderer?: unknown;
  scene: THREE.Scene;
  camera: THREE.Camera;
}

type Drawn = THREE.Object3D & { material: THREE.Material | THREE.Material[] };

const isDrawn = (o: THREE.Object3D): o is Drawn =>
  "isMesh" in o || "isSprite" in o || "isPoints" in o || "isLine" in o;

export const pictureTest = (tools: PictureTools) => {
  const renderer = tools.renderer as THREE.WebGLRenderer | undefined;
  if (typeof renderer?.readRenderTargetPixels !== "function") return null;
  const gone = new THREE.MeshBasicMaterial({ visible: false });
  const size = new THREE.Vector2();
  let target: THREE.WebGLRenderTarget | null = null;

  const shoot = (into: THREE.WebGLRenderTarget) => {
    const pixels = new Uint16Array(into.width * into.height * 4);
    renderer.clear();
    renderer.render(tools.scene, tools.camera);
    renderer.readRenderTargetPixels(into, 0, 0, into.width, into.height, pixels);
    return pixels;
  };

  const inPicture = (objects: THREE.Object3D[]) => {
    const drawn: Drawn[] = [];
    for (const object of objects)
      object.traverse((o) => {
        if (isDrawn(o)) drawn.push(o);
      });
    if (!drawn.length) return true;
    renderer.getDrawingBufferSize(size);
    if (target?.width !== size.x || target.height !== size.y) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    }
    const materials = drawn.map((o) => o.material);
    const before = {
      target: renderer.getRenderTarget(),
      cubeFace: renderer.getActiveCubeFace(),
      mipLevel: renderer.getActiveMipmapLevel(),
      autoClear: renderer.autoClear,
      scissorTest: renderer.getScissorTest(),
    };
    try {
      renderer.autoClear = true;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(target);
      const withIt = shoot(target);
      for (const o of drawn) o.material = gone;
      const without = shoot(target);
      return withIt.some((value, i) => value !== without[i]);
    } finally {
      drawn.forEach((o, i) => (o.material = materials[i]!));
      renderer.autoClear = before.autoClear;
      renderer.setScissorTest(before.scissorTest);
      renderer.setRenderTarget(before.target, before.cubeFace, before.mipLevel);
    }
  };

  return Object.assign(inPicture, {
    dispose: () => {
      target?.dispose();
      gone.dispose();
    },
  });
};
