
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { HorizontalBlurShader } from "three/addons/shaders/HorizontalBlurShader.js";
import { VerticalBlurShader } from "three/addons/shaders/VerticalBlurShader.js";

const BLUR = 3.2;
const POOL_SIZE = 64;

function radialFalloff() {
  const data = new Uint8Array(POOL_SIZE * POOL_SIZE * 4);
  for (let y = 0; y < POOL_SIZE; y++)
    for (let x = 0; x < POOL_SIZE; x++) {
      const r = Math.hypot(x + 0.5 - POOL_SIZE / 2, y + 0.5 - POOL_SIZE / 2) / (POOL_SIZE / 2);
      data.fill((1 - THREE.MathUtils.smoothstep(r, 0, 1)) * 255, (y * POOL_SIZE + x) * 4, (y * POOL_SIZE + x) * 4 + 4);
    }
  const texture = new THREE.DataTexture(data, POOL_SIZE, POOL_SIZE);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function shapedByShader(scene: THREE.Scene): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  scene.traverseVisible((object) => {
    if (((object as THREE.Mesh).geometry as THREE.InstancedBufferGeometry | undefined)?.isInstancedBufferGeometry) found.push(object);
  });
  return found;
}

export class ContactShadow {
  readonly group = new THREE.Group();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly scratch: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
  private readonly depth = new THREE.MeshDepthMaterial();
  private readonly horizontal = new THREE.ShaderMaterial({ ...HorizontalBlurShader, depthTest: false });
  private readonly vertical = new THREE.ShaderMaterial({ ...VerticalBlurShader, depthTest: false });
  private readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly blurQuad = new FullScreenQuad();
  private readonly pool: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly clear = new THREE.Color();

  constructor(resolution: number) {
    this.target = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: true });
    this.scratch = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: false });
    this.target.texture.generateMipmaps = false;
    this.scratch.texture.generateMipmaps = false;
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2);
    this.plane = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ map: this.target.texture, transparent: true, opacity: 0.62, depthWrite: false }),
    );
    this.plane.scale.y = -1;
    this.plane.renderOrder = -1;
    this.pool = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        alphaMap: radialFalloff(),
        transparent: true,
        opacity: 0.09,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.pool.renderOrder = -2;
    this.camera.rotation.x = Math.PI / 2;
    this.depth.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );",
        "gl_FragColor = vec4( vec3( 0.0 ), 1.0 - fragCoordZ );",
      );
    };
    this.depth.depthTest = false;
    this.depth.depthWrite = false;
    this.group.add(this.pool, this.plane, this.camera);
  }

  setTheme(theme: "light" | "dark") {
    this.pool.material.visible = theme === "dark";
  }

  place(box: THREE.Box3) {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.z, size.y * 0.35) * 1.7 || 1;
    const height = Math.max(size.y * 0.22, span * 0.06);
    this.group.position.set(center.x, box.min.y - span * 0.0005, center.z);
    this.plane.scale.set(span, -1, span);
    this.pool.scale.set(span, 1, span);
    this.pool.position.y = -span * 0.0005;
    this.camera.left = this.camera.bottom = -span / 2;
    this.camera.right = this.camera.top = span / 2;
    this.camera.far = height;
    this.camera.updateProjectionMatrix();
    this.group.updateMatrixWorld(true);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const background = scene.background;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    scene.background = null;
    const strands = shapedByShader(scene);
    for (const strand of strands) strand.visible = false;
    scene.overrideMaterial = this.depth;
    this.plane.visible = this.pool.visible = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.camera);
    scene.overrideMaterial = null;
    for (const strand of strands) strand.visible = true;
    this.blur(renderer, BLUR);
    this.blur(renderer, BLUR * 0.4);
    this.plane.visible = this.pool.visible = true;
    scene.background = background;
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, alpha);
  }

  private blur(renderer: THREE.WebGLRenderer, amount: number) {
    this.blurQuad.material = this.horizontal;
    this.horizontal.uniforms.tDiffuse!.value = this.target.texture;
    this.horizontal.uniforms.h!.value = amount / 256;
    renderer.setRenderTarget(this.scratch);
    this.blurQuad.render(renderer);
    this.blurQuad.material = this.vertical;
    this.vertical.uniforms.tDiffuse!.value = this.scratch.texture;
    this.vertical.uniforms.v!.value = amount / 256;
    renderer.setRenderTarget(this.target);
    this.blurQuad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.scratch.dispose();
    this.depth.dispose();
    this.horizontal.dispose();
    this.vertical.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.pool.geometry.dispose();
    this.pool.material.alphaMap?.dispose();
    this.pool.material.dispose();
    this.blurQuad.dispose();
  }
}
