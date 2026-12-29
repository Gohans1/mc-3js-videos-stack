import * as THREE from "three/webgpu";

export interface PlanarReflectionOptions {
  size: number;
  samples?: number;
  clipBias?: number;
  mipmaps?: boolean;
}

export interface PlanarReflection {
  readonly texture: THREE.Texture;
  draw: (renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
}

type FilmCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

export function planarReflection(
  mirror: THREE.Object3D,
  { size, samples = 0, clipBias = 0, mipmaps = false }: PlanarReflectionOptions,
): PlanarReflection {
  const target = new THREE.RenderTarget(size, size, {
    type: THREE.HalfFloatType,
    samples,
    generateMipmaps: mipmaps,
    minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
  });
  const cameras = new WeakMap<THREE.Camera, FilmCamera>();
  const at = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const turn = new THREE.Matrix4();
  const plane = new THREE.Plane();
  const cut = new THREE.Vector4();
  const corner = new THREE.Vector4();

  const mirrored = (point: THREE.Vector3) => point.sub(at).reflect(normal).add(at);

  const mirrorCamera = (camera: THREE.Camera): FilmCamera => {
    const Camera = camera.constructor as new () => FilmCamera;
    const own = cameras.get(camera) ?? new Camera().copy(camera as never, false);
    cameras.set(camera, own);
    own.coordinateSystem = camera.coordinateSystem;
    turn.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(turn).add(eye);
    own.up.set(0, 1, 0).applyMatrix4(turn).reflect(normal);
    own.position.copy(mirrored(eye));
    own.lookAt(mirrored(look));
    own.near = (camera as FilmCamera).near;
    own.far = (camera as FilmCamera).far;
    own.updateMatrixWorld();
    return own;
  };

  const cutAtMirror = (own: FilmCamera, camera: THREE.Camera) => {
    const { elements } = own.projectionMatrix.copy(camera.projectionMatrix);
    elements[8]! *= -1;
    elements[12]! *= -1;
    plane.setFromNormalAndCoplanarPoint(normal, at).applyMatrix4(own.matrixWorldInverse);
    cut.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    corner.set(
      (Math.sign(cut.x) + elements[8]!) / elements[0]!,
      (Math.sign(cut.y) + elements[9]!) / elements[5]!,
      own instanceof THREE.OrthographicCamera ? -own.far : -1,
      own instanceof THREE.OrthographicCamera ? 1 : (1 + elements[10]!) / elements[14]!,
    );
    cut.multiplyScalar(1 / cut.dot(corner));
    elements[2] = cut.x;
    elements[6] = cut.y;
    elements[10] = cut.z - clipBias / 2;
    elements[14] = cut.w;
    own.projectionMatrixInverse.copy(own.projectionMatrix).invert();
  };

  return {
    texture: target.texture,
    draw(renderer, scene, camera) {
      at.setFromMatrixPosition(mirror.matrixWorld);
      eye.setFromMatrixPosition(camera.matrixWorld);
      normal.set(0, 0, 1).applyMatrix4(turn.extractRotation(mirror.matrixWorld));
      if (look.subVectors(at, eye).dot(normal) > 0) return;
      cutAtMirror(mirrorCamera(camera), camera);
      const state = THREE.RendererUtils.resetRendererState(renderer, {} as never);
      renderer.setClearColor(state.clearColor, state.clearAlpha);
      renderer.setRenderTarget(target);
      mirror.visible = false;
      try {
        renderer.render(scene, cameras.get(camera)!);
      } finally {
        mirror.visible = true;
        THREE.RendererUtils.restoreRendererState(renderer, state);
      }
    },
    dispose: () => target.dispose(),
  };
}
