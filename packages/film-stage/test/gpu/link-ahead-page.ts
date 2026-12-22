import * as THREE from "three";

import { createFilmRenderer, createPostPipeline } from "../../src/post";

const events: string[] = [];
const named = new WeakMap<WebGLShader, string>();
const programs = new WeakMap<WebGLProgram, string>();
const GL = WebGL2RenderingContext.prototype;

const { shaderSource, attachShader, linkProgram, getProgramInfoLog } = GL;
GL.shaderSource = function (shader, source) {
  const name = source.match(/#define SHADER_NAME (link-ahead-\S+)/)?.[1];
  if (name) named.set(shader, name);
  shaderSource.call(this, shader, source);
};
GL.attachShader = function (program, shader) {
  const name = named.get(shader);
  if (name) programs.set(program, name);
  attachShader.call(this, program, shader);
};
GL.linkProgram = function (program) {
  const name = programs.get(program);
  if (name) events.push(`link ${name}`);
  linkProgram.call(this, program);
};
GL.getProgramInfoLog = function (program) {
  const name = programs.get(program);
  if (name) events.push(`wait ${name}`);
  return getProgramInfoLog.call(this, program);
};

function lit(name: string, material: THREE.Material, x: number): THREE.Mesh {
  material.name = name;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.position.x = x;
  return mesh;
}

Object.assign(globalThis, {
  renderThroughChanges() {
    const canvas = document.createElement("canvas");
    const renderer = createFilmRenderer(canvas, 64, 64, { pixelRatio: 1 });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
    camera.position.set(0, 0, 5);
    scene.add(
      new THREE.DirectionalLight(0xffffff, 2),
      lit("link-ahead-a", new THREE.MeshStandardMaterial(), -1),
      lit("link-ahead-b", new THREE.MeshPhysicalMaterial(), 1),
    );
    const lamp = new THREE.PointLight(0xffaa55, 4);
    lamp.position.set(0, 1, 2);
    lamp.visible = false;
    scene.add(lamp);
    const later = lit("link-ahead-later", new THREE.MeshStandardMaterial({ flatShading: true }), 0);
    later.visible = false;
    const elsewhere = lit("link-ahead-elsewhere", new THREE.MeshPhongMaterial(), 0);
    elsewhere.layers.set(1);
    scene.add(later, elsewhere);
    const post = createPostPipeline(renderer, scene, camera, { draft: true });
    const frame = () => {
      events.length = 0;
      post.render(camera);
      return [...events];
    };
    const first = frame();
    const same = frame();
    lamp.visible = true;
    const relit = frame();
    later.visible = true;
    const shown = frame();
    const settled = frame();
    post.dispose();
    renderer.dispose();
    return { first, same, relit, shown, settled };
  },
});
