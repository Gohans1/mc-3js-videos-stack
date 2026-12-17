// @ts-nocheck
import * as THREE from "three";

export function printProps(font, { sheets, scrap, folders, pages, note }) {
  const INK = font.tinted("#262626"),
    GREY = font.tinted("#5d5d5d"),
    { lineW, print } = font;
  const createdTextures = [];
  const createdMaterials = [];
  const createdGeometries = [];
  const createdMeshes = [];
  const inkMaterial = (canvas) => {
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.magFilter = THREE.NearestFilter;
    map.anisotropy = 8;
    map.userData.owned = true;
    createdTextures.push(map);
    const mat = new THREE.MeshLambertMaterial({
      map,
      transparent: true,
      alphaTest: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    mat.userData.owned = true;
    createdMaterials.push(mat);
    return mat;
  };
  const pageInk = ({ title, lines }) => {
    const c = document.createElement("canvas");
    c.width = 152;
    c.height = 200;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    const sc = Math.max(1, Math.min(4, Math.floor(136 / lineW(title))));
    print(g, INK, title, (152 - lineW(title) * sc) / 2, 12, sc);
    g.fillStyle = "#4a4a4a";
    g.fillRect(12, 20 + 8 * sc, 128, 2);
    lines.forEach((l, i) => print(g, GREY, l, 14, 34 + 8 * sc + i * 22, 2));
    return inkMaterial(c);
  };
  const labelInk = (title, letters) => {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 72;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    g.fillStyle = "#e9e4d4";
    g.fillRect(8, 8, 80, 42);
    g.fillStyle = "#3b3b3b";
    g.fillRect(8, 8, 80, 1);
    g.fillRect(8, 49, 80, 1);
    const sc = lineW(title) * 2 <= 72 ? 2 : 1;
    print(g, INK, title, (96 - lineW(title) * sc) / 2, 12, sc);
    print(g, INK, letters, (96 - lineW(letters) * 2) / 2, 32, 2);
    return inkMaterial(c);
  };
  const pageMats = pages.map(pageInk);
  let disposed = false;
  Object.defineProperty(pageMats, "dispose", {
    value: () => {
      if (disposed) return;
      disposed = true;
      for (const m of createdMeshes) m.removeFromParent();
      for (const g of createdGeometries) g.dispose();
      for (const m of createdMaterials) m.dispose();
      for (const t of createdTextures) t.dispose();
    },
    enumerable: false,
    configurable: true,
  });
  if (!pages.length) return pageMats;
  if (sheets?.length) {
    const sb = new THREE.Box3().setFromObject(sheets[0]),
      ss = sb.getSize(new THREE.Vector3());
    sheets.forEach((h, i) => {
      const geo = new THREE.PlaneGeometry(ss.x * 0.94, ss.z * 0.94);
      geo.userData.owned = true;
      createdGeometries.push(geo);
      const ink = new THREE.Mesh(geo, pageMats[i % pageMats.length]);
      ink.userData.owned = true;
      createdMeshes.push(ink);
      ink.position.set((sb.min.x + sb.max.x) / 2, sb.max.y + 0.0006, (sb.min.z + sb.max.z) / 2);
      ink.rotation.x = -Math.PI / 2;
      h.add(ink);
      h.userData.ink = ink;
    });
  }
  if (scrap) {
    const nb = new THREE.Box3().setFromObject(scrap),
      ns = nb.getSize(new THREE.Vector3());
    const nc = document.createElement("canvas");
    nc.width = 240;
    nc.height = 306;
    const ng = nc.getContext("2d");
    ng.imageSmoothingEnabled = false;
    (note?.lines ?? []).forEach((l, i) => print(ng, INK, l, 12, 12 + i * 17, 2));
    const noteGeo = new THREE.PlaneGeometry(ns.x * 0.9, ns.z * 0.9);
    noteGeo.userData.owned = true;
    createdGeometries.push(noteGeo);
    const noteInk = new THREE.Mesh(noteGeo, inkMaterial(nc));
    noteInk.userData.owned = true;
    createdMeshes.push(noteInk);
    noteInk.position.set((nb.min.x + nb.max.x) / 2, nb.max.y + 0.0006, (nb.min.z + nb.max.z) / 2);
    noteInk.rotation.x = -Math.PI / 2;
    scrap.add(noteInk);
  }
  if (folders?.length) {
    const fb = new THREE.Box3().setFromObject(folders[0]),
      fs = fb.getSize(new THREE.Vector3());
    const az = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    folders.forEach((h, j) => {
      const mat = labelInk(
        pages[j % pages.length].title,
        `${az[2 * j]}-${az[Math.min(2 * j + 1, 25)]}`,
      );
      for (const side of [1, -1]) {
        const labelGeo = new THREE.PlaneGeometry(fs.x * 0.8, fs.x * 0.6);
        labelGeo.userData.owned = true;
        createdGeometries.push(labelGeo);
        const label = new THREE.Mesh(labelGeo, mat);
        label.userData.owned = true;
        createdMeshes.push(label);
        label.position.set(
          (fb.min.x + fb.max.x) / 2,
          fb.min.y + fs.y * 0.55,
          side > 0 ? fb.max.z + 0.0006 : fb.min.z - 0.0006,
        );
        if (side < 0) label.rotation.y = Math.PI;
        h.add(label);
      }
    });
  }
  return pageMats;
}
