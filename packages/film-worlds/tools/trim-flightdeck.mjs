// Cuts the instruments out of the downloaded flight deck and writes them as three merged meshes in aircraft metres.
//   bun trim-flightdeck.mjs <cockpit.glb> <flightdeck.glb>
// The shell, seats, door and closets of the download are dropped: airport/things/flightdeck.ts builds those.
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, meshopt, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const [from, to] = process.argv.slice(2);
if (!to) throw new Error("usage: bun trim-flightdeck.mjs <cockpit.glb> <flightdeck.glb>");
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const source = await io.read(from);

const SCALE = 1.7; // the six display glasses come out 0.17 m square, as the real ones
const DOOR_Z = 3.92; // the download's door wall, z = 0.3; leaves the main panel at z = 1.95, inside the nose
const FLOOR = 1.5;
const place = ([x, y, z]) => [-(x - 0.008) * SCALE, (y - FLOOR) * SCALE, DOOR_Z - (z - 0.3) * SCALE];

const SHELL = /^(Body|cockpit_door|Cube\.(567|210_Material\.095|133|134|1088|489|488|1075|1083|1093|1060|1061)|Cylinder\.(817|738|739|740))/;
const WHITE = new Set(["Merged_materials"]);
const parts = { panel: [], letters: [], glass: [] };
for (const node of source.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh || SHELL.test(node.getName())) continue;
  const m = node.getWorldMatrix();
  for (const prim of mesh.listPrimitives()) {
    const p = prim.getAttribute("POSITION");
    const n = prim.getAttribute("NORMAL");
    const mirrored = determinant(m) < 0;
    const colour = prim.getMaterial().getBaseColorFactor().slice(0, 3);
    const out = { name: node.getName(), position: [], normal: [], colour, index: [...prim.getIndices().getArray()] };
    const v = [];
    for (let i = 0; i < p.getCount(); i++) {
      p.getElement(i, v);
      out.position.push(...place([0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k])));
      n.getElement(i, v);
      const w = [0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2]);
      const l = Math.hypot(...w) || 1;
      out.normal.push(-w[0] / l, w[1] / l, -w[2] / l);
    }
    const middle = [0, 1, 2].map((k) => {
      const all = out.position.filter((_, i) => i % 3 === k);
      return (all.reduce((a, b) => Math.min(a, b)) + all.reduce((a, b) => Math.max(a, b))) / 2;
    });
    // Closets behind the seats and the side consoles are ours; the pedestal and the overhead panel stay.
    // The checklists on the yokes are misspelt; the area prints its own.
    const checklist = /^Text/.test(node.getName()) && Math.abs(Math.abs(middle[0]) - 0.473) < 0.075 && middle[1] > 0.66 && middle[1] < 0.95 && middle[2] > 2.24;
    if (checklist || Math.abs(middle[0]) > 0.86 || (Math.abs(middle[0]) > 0.74 && middle[2] > 2.1) || (middle[2] > 3.12 && !(middle[1] > 1.3 && Math.abs(middle[0]) < 0.4)) || middle[1] < -0.1) continue;
    if (mirrored) for (let i = 0; i < out.index.length; i += 3) [out.index[i], out.index[i + 1]] = [out.index[i + 1], out.index[i]];
    // Lettering is extruded; only its front can be seen.
    if (/^Text/.test(node.getName())) {
      const l = Math.hypot(m[8], m[9], m[10]);
      const front = [-m[8] / l, m[9] / l, -m[10] / l];
      const kept = [];
      for (let i = 0; i < out.index.length; i += 3) {
        const j = out.index[i] * 3;
        if (out.normal[j] * front[0] + out.normal[j + 1] * front[1] + out.normal[j + 2] * front[2] > 0.7) kept.push(out.index[i], out.index[i + 1], out.index[i + 2]);
      }
      out.index = kept;
    }
    const black = Math.max(...colour) < 0.004;
    parts[WHITE.has(prim.getMaterial().getName()) || (/^Text/.test(node.getName()) && Math.min(...colour) > 0.4) ? "letters" : black ? "glass" : "panel"].push(out);
  }
}
function determinant(m) {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
}

const doc = new Document();
doc.createExtension(EXTMeshoptCompression).setRequired(true);
const buffer = doc.createBuffer();
const scene = doc.createScene();
for (const [name, list] of Object.entries(parts)) {
  const count = list.reduce((s, x) => s + x.position.length / 3, 0);
  const [position, normal, colour] = [new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 3)];
  const index = [];
  let at = 0;
  for (const x of list) {
    position.set(x.position, at * 3);
    normal.set(x.normal, at * 3);
    for (let i = 0; i < x.position.length; i++) colour[at * 3 + i] = x.colour[i % 3];
    for (const i of x.index) index.push(i + at);
    at += x.position.length / 3;
  }
  const attribute = (array) => doc.createAccessor().setType("VEC3").setArray(array).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute("POSITION", attribute(position)).setAttribute("NORMAL", attribute(normal)).setAttribute("COLOR_0", attribute(colour))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(index)).setBuffer(buffer)).setMaterial(doc.createMaterial(name));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  console.log(name, index.length / 3, "triangles before");
}
await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.3, error: 0.00006 }), dedup(), meshopt({ encoder: MeshoptEncoder, level: "high", quantizePosition: 16, quantizeNormal: 10 }));
for (const mesh of doc.getRoot().listMeshes()) console.log(mesh.getName(), mesh.listPrimitives()[0].getIndices().getCount() / 3, "after");
await io.write(to, doc);
