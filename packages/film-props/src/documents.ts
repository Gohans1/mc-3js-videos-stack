import * as THREE from "three";
import {
  createCanvas,
  createCanvasTexture,
  createPaperSheet,
  drawPaperGrain,
  drawStamp,
  drawTextLines,
  drawWrappedText,
  type CanvasDraw,
} from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";

import { borrowPbrDetailMaps, pbrLeather, pbrMetal, pbrPaintedMetal, pbrPaper } from "./materials";
import { createPaperStack } from "./office";
import { cachedCanvasTexture, createRng, disposeObject3D, shadowed } from "./shared";

export interface DocumentStampOptions {
  text: string;
  color?: string;
  shape?: "circle" | "rect";
}

export interface DocumentSheetOptions {
  width?: number;
  height?: number;
  header?: string;
  headerColor?: string;
  title?: string;
  bodyLines?: readonly string[];
  stamp?: DocumentStampOptions;
  curl?: number;
  seed?: number;
  font?: string;
}

export interface TurnLeafOptions {
  width?: number;
  height?: number;
  widthSegments?: number;
  heightSegments?: number;
  curl?: number;
  tilt?: number;
  flipNormals?: boolean;
  normalOffset?: number;
}

export interface OpenBookOptions {
  pageWidth?: number;
  pageHeight?: number;
  coverColor?: THREE.ColorRepresentation;
  leftText?: string;
  rightText?: string;
  turnFrontText?: string;
  turnBackText?: string;
  turnProgress?: number;
  highlightPhrase?: string;
  writeText?: string;
  font?: string;
  seed?: number;
}

export interface OpenBookHandle {
  group: THREE.Group;
  setHighlight: (k: number) => void;
  setWrite: (k: number) => THREE.Vector3;
  setTurn: (progress: number) => void;
  nibLocal: () => THREE.Vector3;
  dispose: () => void;
}

export interface PosterOptions {
  width?: number;
  height?: number;
  header?: string;
  headerColor?: string;
  title?: string;
  subtitle?: string;
  photo?: THREE.Texture;
  torn?: boolean;
  tornFrom?: number;
  seed?: number;
}

export interface WarningSignOptions {
  shape?: "triangle" | "rect";
  width?: number;
  height?: number;
  title?: string;
  symbol?: "hazard" | "voltage" | "skull" | "stop";
  bgColor?: string;
  accentColor?: string;
}

export interface MoneyStackOptions {
  count?: number;
  billWidth?: number;
  billHeight?: number;
  color?: string;
  bandColor?: string;
  denomination?: string;
  seed?: number;
}

export function createDocumentSheet(opts: DocumentSheetOptions = {}): THREE.Mesh {
  const width = opts.width ?? 0.21;
  const height = opts.height ?? 0.297;
  const seed = opts.seed ?? 1;
  const font = opts.font ?? "sans-serif";

  const draw: CanvasDraw = (ctx, w, h) => {
    drawPaperGrain(ctx, w, h, { base: "#d6d1c5", amplitude: 12, seed });
    let cursorY = h * 0.08;

    if (opts.header) {
      ctx.fillStyle = opts.headerColor ?? "#1d3566";
      ctx.fillRect(0, 0, w, h * 0.11);
      ctx.fillStyle = "#ecebe6";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.round(h * 0.048)}px ${font}`;
      ctx.fillText(opts.header, w * 0.5, h * 0.055);
      cursorY = h * 0.17;
    }

    if (opts.title) {
      ctx.fillStyle = "#1d2026";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.round(h * 0.052)}px ${font}`;
      ctx.fillText(opts.title, w * 0.5, cursorY);
      ctx.strokeStyle = "rgba(32,34,38,0.22)";
      ctx.lineWidth = Math.max(1, h * 0.004);
      ctx.beginPath();
      ctx.moveTo(w * 0.14, cursorY + h * 0.036);
      ctx.lineTo(w * 0.86, cursorY + h * 0.036);
      ctx.stroke();
      cursorY += h * 0.085;
    }

    if (opts.bodyLines && opts.bodyLines.length > 0) {
      ctx.fillStyle = "#22252b";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const lineH = h * 0.036;
      ctx.font = `${Math.round(h * 0.024)}px ${font}`;
      for (const line of opts.bodyLines) {
        cursorY = drawWrappedText(ctx, line, w * 0.1, cursorY, w * 0.8, lineH);
        cursorY += lineH * 0.25;
      }
    } else {
      drawTextLines(ctx, w * 0.1, cursorY, w * 0.8, 9, h * 0.052, {
        color: "#383b42",
        seed,
      });
    }

    if (opts.stamp) {
      drawStamp(ctx, opts.stamp.text, w * 0.72, h * 0.82, {
        shape: opts.stamp.shape ?? "circle",
        color: opts.stamp.color ?? "#b82828",
        radius: w * 0.1,
        width: w * 0.28,
        height: h * 0.08,
        font: `bold ${Math.round(h * 0.032)}px ${font}`,
      });
    }
  };

  const paperRef = pbrPaper({ color: "#d4cfc4", roughness: 0.88, resolution: 256, seed: 1 });
  const sheet = createPaperSheet(width, height, draw, {
    roughness: 0.88,
    curl: opts.curl ?? 0,
    pxPerM: 1400,
    maxPx: 1400,
  });
  const mat = sheet.material as THREE.MeshStandardMaterial;
  mat.bumpMap = paperRef.bumpMap;
  mat.bumpScale = 0.004;
  mat.roughnessMap = paperRef.roughnessMap;
  if (mat.map) mat.map.userData.owned = true;
  paperRef.dispose();
  sheet.name = "DocumentSheet";
  return sheet;
}

export function turnLeaf(
  geometry: THREE.BufferGeometry,
  progress: number,
  opts: TurnLeafOptions = {},
): THREE.BufferGeometry {
  const params = (geometry as THREE.PlaneGeometry).parameters as
    | { width?: number; height?: number; widthSegments?: number; heightSegments?: number }
    | undefined;
  const width = opts.width ?? params?.width ?? 0.3;
  const height = opts.height ?? params?.height ?? 0.4;
  const nx = Math.max(1, Math.round(opts.widthSegments ?? params?.widthSegments ?? 40));
  const ny = Math.max(1, Math.round(opts.heightSegments ?? params?.heightSegments ?? 1));
  const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
  const t = THREE.MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  const curl = (opts.curl ?? 0.82) * Math.sin(Math.PI * t);
  const tilt = opts.tilt ?? 0;
  const baseAngle = THREE.MathUtils.lerp(tilt, Math.PI - tilt, t);
  const ds = width / nx;

  let x = 0;
  let z = 0;
  for (let i = 0; i <= nx; i++) {
    if (i > 0) {
      const u = (i - 0.5) / nx;
      const angle = baseAngle + curl * (0.5 - u);
      x += Math.cos(angle) * ds;
      z += Math.sin(angle) * ds;
    }
    for (let row = 0; row <= ny; row++) {
      pos.setXYZ(row * (nx + 1) + i, x, height * (0.5 - row / ny), z);
    }
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();

  const normalAttr = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const normalOffset = opts.normalOffset ?? 0;
  if (normalAttr) {
    if (opts.flipNormals) {
      for (let i = 0; i < normalAttr.count; i++) {
        normalAttr.setXYZ(i, -normalAttr.getX(i), -normalAttr.getY(i), -normalAttr.getZ(i));
      }
      normalAttr.needsUpdate = true;
    }
    if (normalOffset !== 0) {
      for (let i = 0; i < pos.count; i++) {
        pos.setXYZ(
          i,
          pos.getX(i) + normalAttr.getX(i) * normalOffset,
          pos.getY(i) + normalAttr.getY(i) * normalOffset,
          pos.getZ(i) + normalAttr.getZ(i) * normalOffset,
        );
      }
      pos.needsUpdate = true;
    }
  }

  geometry.computeBoundingSphere();
  return geometry;
}

function buildReversedLeafGeometry(width: number, height: number, nx: number, ny: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(width, height, nx, ny);
  const uvAttr = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setX(i, 1 - uvAttr.getX(i));
  }
  uvAttr.needsUpdate = true;
  const index = geo.getIndex();
  if (index) {
    const arr = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1]!;
      arr[i + 1] = arr[i + 2]!;
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
  }
  return geo;
}

export function createOpenBook(opts: OpenBookOptions = {}): OpenBookHandle {
  const pw = opts.pageWidth ?? 0.3;
  const ph = opts.pageHeight ?? 0.4;
  const font = opts.font ?? "serif";
  const seed = opts.seed ?? 1;
  const tilt = 0.12;

  const leftText =
    opts.leftText ??
    "ARTICLE 8. Every officer shall maintain orderly quarters and log all arrivals before watch change.\n\nARTICLE 9. Unauthorized entry into restricted compartments is strictly prohibited without written orders.";
  const rightText =
    opts.rightText ??
    "SECTION 11. Personnel access is restricted and special authorisation required before boarding or signing the duty register.";
  const turnFrontText = opts.turnFrontText ?? rightText;
  const turnBackText = opts.turnBackText ?? leftText;
  const highlightPhrase = opts.highlightPhrase ?? "authorisation required";
  const writeText = opts.writeText ?? "Approved — Signed";

  const pxW = 600;
  const pxH = 800;

  const makePageSurface = (gutterSide: "left" | "right") => {
    const canvas = createCanvas(pxW, pxH);
    const ctx = canvas.getContext("2d");
    const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.userData.owned = true;
    const clearAndGrain = () => {
      if (!ctx) return;
      drawPaperGrain(ctx, pxW, pxH, { base: "#d5c39e", amplitude: 16, seed });
      const grad =
        gutterSide === "right"
          ? ctx.createLinearGradient(pxW * 0.86, 0, pxW, 0)
          : ctx.createLinearGradient(0, 0, pxW * 0.14, 0);
      if (gutterSide === "right") {
        grad.addColorStop(0, "rgba(48,34,20,0)");
        grad.addColorStop(1, "rgba(48,34,20,0.22)");
      } else {
        grad.addColorStop(0, "rgba(48,34,20,0.22)");
        grad.addColorStop(1, "rgba(48,34,20,0)");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, pxW, pxH);
    };
    return { ctx, tex, clearAndGrain };
  };

  const paintStaticPage = (
    page: ReturnType<typeof makePageSurface>,
    text: string,
  ): void => {
    page.clearAndGrain();
    if (page.ctx) {
      page.ctx.fillStyle = "#261e16";
      page.ctx.font = `24px ${font}`;
      page.ctx.textAlign = "left";
      page.ctx.textBaseline = "alphabetic";
      drawWrappedText(page.ctx, text, 54, 100, pxW - 108, 34);
    }
    page.tex.needsUpdate = true;
  };

  const leftPage = makePageSurface("right");
  const rightPage = makePageSurface("left");
  const leafFrontPage = makePageSurface("left");
  const leafBackPage = makePageSurface("right");

  paintStaticPage(leftPage, leftText);
  paintStaticPage(leafFrontPage, turnFrontText);
  paintStaticPage(leafBackPage, turnBackText);

  let highlightK = 0;
  let writeK = 0;
  let nibU = 0.12;
  let nibV = 0.82;

  const paintRight = (): void => {
    rightPage.clearAndGrain();
    const ctx = rightPage.ctx;
    if (ctx) {
      ctx.fillStyle = "#36281c";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold 22px ${font}`;
      ctx.fillText("OFFICIAL REGISTER", pxW * 0.5, 58);

      ctx.strokeStyle = "rgba(54,40,28,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pxW * 0.2, 82);
      ctx.lineTo(pxW * 0.8, 82);
      ctx.stroke();

      ctx.fillStyle = "#241b13";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const bodyFont = `25px ${font}`;
      ctx.font = bodyFont;
      const bodyEndY = drawWrappedText(ctx, rightText, 54, 130, pxW - 108, 36);

      if (highlightK > 0 && highlightPhrase.length > 0) {
        const hlY = Math.min(bodyEndY + 28, pxH * 0.56);
        const hlX = 54;
        ctx.font = `bold 28px ${font}`;
        const fullW = Math.min(pxW - 108, Math.max(20, ctx.measureText(highlightPhrase).width));
        ctx.fillStyle = "#241b13";
        ctx.fillText(highlightPhrase, hlX, hlY);
        ctx.save();
        ctx.beginPath();
        ctx.rect(hlX, hlY - 34, fullW * highlightK, 48);
        ctx.clip();
        ctx.fillStyle = "#c83228";
        ctx.fillText(highlightPhrase, hlX, hlY);
        ctx.restore();
      }

      const writeY = pxH * 0.82;
      const writeX = pxW * 0.12;
      ctx.strokeStyle = "rgba(60,45,30,0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(writeX, writeY + 10);
      ctx.lineTo(pxW * 0.88, writeY + 10);
      ctx.stroke();

      ctx.font = `italic 30px ${font}`;
      const writeW = Math.min(pxW * 0.76, Math.max(40, ctx.measureText(writeText).width));
      if (writeK > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(writeX, writeY - 36, writeW * writeK, 52);
        ctx.clip();
        ctx.fillStyle = "#1f2433";
        ctx.fillText(writeText, writeX, writeY);
        ctx.restore();
      }
      nibU = (writeX + writeW * writeK) / pxW;
      nibV = writeY / pxH;
    } else {
      nibU = 0.12 + 0.76 * writeK;
      nibV = 0.82;
    }
    rightPage.tex.needsUpdate = true;
  };

  paintRight();

  const group = new THREE.Group();
  group.name = "OpenBook";

  const paperRef = pbrPaper({ color: "#d4c3a0", roughness: 0.88, resolution: 256, seed: 1 });
  const pageMat = (map: THREE.Texture) =>
    new THREE.MeshStandardMaterial({
      map,
      bumpMap: paperRef.bumpMap,
      bumpScale: 0.005,
      roughnessMap: paperRef.roughnessMap,
      color: "#d6ccb8",
      roughness: 0.9,
    });

  const leftGeo = new THREE.PlaneGeometry(pw, ph);
  leftGeo.translate(-pw * 0.5, 0, 0);
  const leftMesh = new THREE.Mesh(leftGeo, pageMat(leftPage.tex));
  leftMesh.rotation.y = tilt;
  leftMesh.position.z = 0.012;

  const rightGeo = new THREE.PlaneGeometry(pw, ph);
  rightGeo.translate(pw * 0.5, 0, 0);
  const rightMesh = new THREE.Mesh(rightGeo, pageMat(rightPage.tex));
  rightMesh.rotation.y = -tilt;
  rightMesh.position.z = 0.012;

  const leafFrontGeo = new THREE.PlaneGeometry(pw, ph, 40, 1);
  const leafBackGeo = buildReversedLeafGeometry(pw, ph, 40, 1);
  const leafFrontMat = pageMat(leafFrontPage.tex);
  leafFrontMat.side = THREE.FrontSide;
  const leafBackMat = pageMat(leafBackPage.tex);
  leafBackMat.side = THREE.FrontSide;
  const leafFrontMesh = new THREE.Mesh(leafFrontGeo, leafFrontMat);
  leafFrontMesh.name = "OpenBookTurnLeafFront";
  const leafBackMesh = new THREE.Mesh(leafBackGeo, leafBackMat);
  leafBackMesh.name = "OpenBookTurnLeafBack";
  const leafGroup = new THREE.Group();
  leafGroup.name = "OpenBookTurnLeaf";
  leafGroup.position.z = 0.0125;
  leafGroup.add(leafFrontMesh, leafBackMesh);

  const coverMat = pbrLeather({ color: opts.coverColor ?? "#3a251c", roughness: 0.52, resolution: 256 });
  const coverLGeo = new THREE.BoxGeometry(pw + 0.02, ph + 0.02, 0.012);
  coverLGeo.translate(-(pw + 0.02) * 0.5, 0, 0);
  const coverL = new THREE.Mesh(coverLGeo, coverMat);
  coverL.rotation.y = tilt;

  const coverRGeo = new THREE.BoxGeometry(pw + 0.02, ph + 0.02, 0.012);
  coverRGeo.translate((pw + 0.02) * 0.5, 0, 0);
  const coverR = new THREE.Mesh(coverRGeo, coverMat);
  coverR.rotation.y = -tilt;

  const blockMat = pbrPaper({ color: "#c9b998", roughness: 0.9, resolution: 256, seed: 1 });
  paperRef.dispose();
  const blockLGeo = new THREE.BoxGeometry(pw, ph, 0.005);
  blockLGeo.translate(-pw * 0.5, 0, 0);
  const blockL = new THREE.Mesh(blockLGeo, blockMat);
  blockL.rotation.y = tilt;
  blockL.position.z = 0.009;

  const blockRGeo = new THREE.BoxGeometry(pw, ph, 0.005);
  blockRGeo.translate(pw * 0.5, 0, 0);
  const blockR = new THREE.Mesh(blockRGeo, blockMat);
  blockR.rotation.y = -tilt;
  blockR.position.z = 0.009;

  const spineMat = pbrLeather({ color: "#322018", roughness: 0.54, resolution: 256 });
  const spineGeo = new THREE.BoxGeometry(0.024, ph + 0.018, 0.02);
  const spine = new THREE.Mesh(spineGeo, spineMat);
  spine.position.z = 0.004;

  const goldMat = pbrMetal({ color: "#c29b48", roughness: 0.24, metalness: 0.92, resolution: 128 });
  const bandGeo = new THREE.BoxGeometry(0.026, 0.006, 0.021);
  const bands: THREE.Mesh[] = [];
  for (const fy of [-0.38, -0.32, 0.32, 0.38]) {
    const band = new THREE.Mesh(bandGeo, goldMat);
    band.position.set(0, ph * fy, 0.004);
    bands.push(band);
  }

  group.add(coverL, coverR, spine, ...bands, blockL, blockR, leftMesh, rightMesh, leafGroup);
  shadowed(group);

  const setTurn = (progress: number): void => {
    const t = THREE.MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
    const scaleL = 0.85 + 0.15 * t;
    const scaleR = 1 - 0.15 * t;
    blockL.scale.z = scaleL;
    blockR.scale.z = scaleR;
    blockL.position.z = 0.0065 + 0.0025 * scaleL;
    blockR.position.z = 0.0065 + 0.0025 * scaleR;
    leftMesh.position.z = 0.0095 + 0.0025 * scaleL;
    rightMesh.position.z = 0.0095 + 0.0025 * scaleR;

    if (t <= 1e-4) {
      leafGroup.visible = false;
      return;
    }
    leafGroup.visible = true;
    turnLeaf(leafFrontGeo, t, { width: pw, height: ph, widthSegments: 40, heightSegments: 1, tilt, normalOffset: 0.0002 });
    turnLeaf(leafBackGeo, t, {
      width: pw,
      height: ph,
      widthSegments: 40,
      heightSegments: 1,
      tilt,
      normalOffset: 0.0002,
    });
  };

  setTurn(opts.turnProgress ?? 0);

  const nibLocal = (): THREE.Vector3 => {
    const uMetres = nibU * pw;
    return new THREE.Vector3(
      uMetres * Math.cos(tilt),
      (0.5 - nibV) * ph,
      rightMesh.position.z + uMetres * Math.sin(tilt) + 0.002,
    );
  };

  let lastHighlight = 0;
  let lastWrite = 0;

  const setHighlight = (k: number): void => {
    const q = Math.round(Math.max(0, Math.min(1, k)) * 60) / 60;
    if (q === lastHighlight) return;
    lastHighlight = q;
    highlightK = q;
    paintRight();
  };

  const setWrite = (k: number): THREE.Vector3 => {
    const clamped = Math.max(0, Math.min(1, k));
    const q = Math.round(clamped * 120) / 120;
    if (q !== lastWrite) {
      lastWrite = q;
      writeK = q;
      paintRight();
    }
    return nibLocal();
  };

  const dispose = (): void => {
    leftPage.tex.dispose();
    rightPage.tex.dispose();
    leafFrontPage.tex.dispose();
    leafBackPage.tex.dispose();
    leftGeo.dispose();
    rightGeo.dispose();
    leafFrontGeo.dispose();
    leafBackGeo.dispose();
    coverLGeo.dispose();
    coverRGeo.dispose();
    blockLGeo.dispose();
    blockRGeo.dispose();
    spineGeo.dispose();
    bandGeo.dispose();
    coverMat.dispose();
    blockMat.dispose();
    spineMat.dispose();
    goldMat.dispose();
    (leftMesh.material as THREE.Material).dispose();
    (rightMesh.material as THREE.Material).dispose();
    leafFrontMat.dispose();
    leafBackMat.dispose();
  };

  return { group, setHighlight, setWrite, setTurn, nibLocal, dispose };
}

export function createPoster(opts: PosterOptions = {}): THREE.Mesh {
  const width = opts.width ?? 0.3;
  const height = opts.height ?? 0.42;
  const seed = opts.seed ?? 1;
  const header = opts.header ?? "PUBLIC NOTICE";
  const headerColor = opts.headerColor ?? "#a82222";
  const title = opts.title ?? "INFORMATION WANTED";
  const subtitle = opts.subtitle ?? "CONTACT LOCAL AUTHORITIES";
  const torn = opts.torn ?? false;
  const tornFrom = opts.tornFrom ?? 0.72;
  const rand = createRng(seed);

  const draw: CanvasDraw = (ctx, w, h) => {
    drawPaperGrain(ctx, w, h, { base: "#d5d1c7", amplitude: 12, seed });
    ctx.fillStyle = headerColor;
    ctx.fillRect(0, 0, w, h * 0.17);
    ctx.fillStyle = "#ecece6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${Math.round(h * 0.085)}px sans-serif`;
    ctx.fillText(header, w * 0.5, h * 0.085);

    ctx.fillStyle = "#b4b2ac";
    ctx.fillRect(w * 0.2, h * 0.21, w * 0.6, h * 0.36);
    if (!opts.photo) {
      ctx.fillStyle = "#62656b";
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.34, w * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(w * 0.31, h * 0.44, w * 0.38, h * 0.13);
    }

    ctx.fillStyle = "#1f2226";
    ctx.font = `bold ${Math.round(h * 0.052)}px sans-serif`;
    ctx.fillText(title, w * 0.5, h * 0.64);
    ctx.fillStyle = headerColor;
    ctx.font = `bold ${Math.round(h * 0.036)}px sans-serif`;
    ctx.fillText(subtitle, w * 0.5, h * 0.71);
    drawTextLines(ctx, w * 0.1, h * 0.77, w * 0.8, 4, h * 0.045, {
      color: "#3a3d42",
      seed,
    });

    if (torn) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= 14; i++) {
        const y = h * (tornFrom + (rand() - 0.5) * 0.14);
        ctx.lineTo((w * i) / 14, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
  };

  const paperRef = pbrPaper({ color: "#d4d0c6", roughness: 0.86, resolution: 256, seed: 1 });
  const poster = createPaperSheet(width, height, draw, {
    roughness: 0.86,
    pxPerM: 1000,
    maxPx: 1024,
  });
  const mat = poster.material as THREE.MeshStandardMaterial;
  mat.bumpMap = paperRef.bumpMap;
  mat.bumpScale = 0.004;
  if (mat.map) mat.map.userData.owned = true;
  paperRef.dispose();
  poster.name = "Poster";
  if (torn) {
    mat.alphaTest = 0.5;
  }

  if (opts.photo) {
    const slot = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 0.6, height * 0.36),
      new THREE.MeshStandardMaterial({ map: opts.photo, roughness: 0.75 }),
    );
    slot.position.set(0, height * (0.5 - 0.39), 0.001);
    poster.add(slot);
  }
  return poster;
}

function drawWarningSymbol(
  ctx: CanvasRenderingContext2D,
  symbol: "hazard" | "voltage" | "skull" | "stop",
  cx: number,
  cy: number,
  size: number,
  accent: string,
): void {
  ctx.fillStyle = accent;
  ctx.strokeStyle = accent;
  if (symbol === "voltage") {
    ctx.beginPath();
    ctx.moveTo(cx + size * 0.12, cy - size * 0.45);
    ctx.lineTo(cx - size * 0.25, cy + size * 0.05);
    ctx.lineTo(cx + size * 0.02, cy + size * 0.05);
    ctx.lineTo(cx - size * 0.12, cy + size * 0.45);
    ctx.lineTo(cx + size * 0.28, cy - size * 0.05);
    ctx.lineTo(cx, cy - size * 0.05);
    ctx.closePath();
    ctx.fill();
    return;
  }
  if (symbol === "skull") {
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.08, size * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - size * 0.14, cy + size * 0.12, size * 0.28, size * 0.2);
    return;
  }
  if (symbol === "stop") {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = cx + Math.cos(a) * size * 0.38;
      const py = cy + Math.sin(a) * size * 0.38;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    return;
  }
  ctx.fillRect(cx - size * 0.06, cy - size * 0.36, size * 0.12, size * 0.44);
  ctx.beginPath();
  ctx.arc(cx, cy + size * 0.24, size * 0.075, 0, Math.PI * 2);
  ctx.fill();
}

export function createWarningSign(opts: WarningSignOptions = {}): THREE.Group {
  const shape = opts.shape ?? "rect";
  const width = opts.width ?? 0.36;
  const height = opts.height ?? (shape === "triangle" ? 0.32 : 0.26);
  const symbol = opts.symbol ?? "hazard";
  const title = opts.title ?? "CAUTION";
  const bgColor = opts.bgColor ?? "#cfa828";
  const accentColor = opts.accentColor ?? "#282828";

  const group = new THREE.Group();
  group.name = "WarningSign";
  const thick = 0.006;

  const faceTex = cachedCanvasTexture(
    `doc:warning:${width}:${height}:${shape}:${symbol}:${title}:${bgColor}:${accentColor}`,
    () =>
      createCanvasTexture(
        width,
        height,
        (ctx, w, h) => {
          if (shape === "triangle") {
            ctx.clearRect(0, 0, w, h);
            ctx.fillStyle = bgColor;
            ctx.beginPath();
            ctx.moveTo(w * 0.5, h * 0.04);
            ctx.lineTo(w * 0.96, h * 0.94);
            ctx.lineTo(w * 0.04, h * 0.94);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = accentColor;
            ctx.lineWidth = Math.max(3, w * 0.035);
            ctx.stroke();
            drawWarningSymbol(ctx, symbol, w * 0.5, h * 0.54, h * 0.44, accentColor);
            ctx.fillStyle = accentColor;
            ctx.font = `bold ${Math.round(h * 0.12)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(title, w * 0.5, h * 0.84);
          } else {
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = accentColor;
            ctx.lineWidth = Math.max(3, h * 0.04);
            ctx.strokeRect(h * 0.04, h * 0.04, w - h * 0.08, h - h * 0.08);
            drawWarningSymbol(ctx, symbol, w * 0.5, h * 0.42, h * 0.48, accentColor);
            ctx.fillStyle = accentColor;
            ctx.font = `bold ${Math.round(h * 0.16)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(title, w * 0.5, h * 0.8);
          }
        },
        { pxPerM: 900, maxPx: 1024 },
      ),
  );

  const plateMat = pbrPaintedMetal({ color: "#686e75", roughness: 0.44, metalness: 0.55, resolution: 256 });
  const rivetMat = pbrMetal({ color: "#b4bac2", roughness: 0.24, metalness: 0.92, resolution: 128 });
  const rivetGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.0025, 10).rotateX(Math.PI * 0.5);

  if (shape === "triangle") {
    const triShape = new THREE.Shape();
    triShape.moveTo(0, height);
    triShape.lineTo(width * 0.5, 0);
    triShape.lineTo(-width * 0.5, 0);
    triShape.closePath();
    const plate = new THREE.Mesh(
      new THREE.ExtrudeGeometry(triShape, { depth: thick, bevelEnabled: false }),
      plateMat,
    );
    group.add(plate);
    for (const [rx, ry] of [
      [0, height * 0.84],
      [-width * 0.36, height * 0.1],
      [width * 0.36, height * 0.1],
    ] as const) {
      const rivet = new THREE.Mesh(rivetGeo, rivetMat);
      rivet.position.set(rx, ry, thick + 0.0015);
      group.add(rivet);
    }
  } else {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(width, height, thick), plateMat);
    plate.position.set(0, height * 0.5, thick * 0.5);
    group.add(plate);
    for (const rx of [-width * 0.43, width * 0.43]) {
      for (const ry of [height * 0.12, height * 0.88]) {
        const rivet = new THREE.Mesh(rivetGeo, rivetMat);
        rivet.position.set(rx, ry, thick + 0.0015);
        group.add(rivet);
      }
    }
  }

  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    roughness: 0.44,
    metalness: 0.1,
    ...(shape === "triangle" ? { alphaTest: 0.45 } : {}),
  });
  borrowPbrDetailMaps(faceMat, plateMat, { bumpScale: 0.003 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), faceMat);
  face.position.set(0, height * 0.5, thick + 0.001);
  group.add(face);
  return shadowed(group);
}

export function createMoneyStack(opts: MoneyStackOptions = {}): THREE.Group {
  const count = Math.max(1, opts.count ?? 100);
  const billW = opts.billWidth ?? 0.156;
  const billD = opts.billHeight ?? 0.066;
  const stackH = Math.max(0.012, count * 0.00014);
  const tint = opts.color ?? "#c0c9a8";
  const bandColor = opts.bandColor ?? "#d2cbb8";
  const denomination = opts.denomination ?? "100";
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "MoneyStack";

  const sideTex = cachedCanvasTexture(
    `doc:money-side:${billW}:${stackH}:${tint}:${count}:${seed}`,
    () =>
      createCanvasTexture(
        billW,
        stackH,
        (ctx, w, h) => {
          drawPaperGrain(ctx, w, h, { base: tint, amplitude: 10, seed });
          ctx.fillStyle = "#5c6d4c";
          const rows = Math.max(6, Math.min(40, Math.round(count / 4)));
          for (let i = 0; i < rows; i++) {
            ctx.fillRect(0, ((i + 0.5) * h) / rows, w, Math.max(1, h / (rows * 3)));
          }
        },
        { pxPerM: 1200, maxPx: 512 },
      ),
  );

  const topTex = cachedCanvasTexture(
    `doc:money-top:${billW}:${billD}:${tint}:${denomination}:${seed}`,
    () =>
      createCanvasTexture(
        billW,
        billD,
        (ctx, w, h) => {
          drawPaperGrain(ctx, w, h, { base: tint, amplitude: 12, seed });
          ctx.strokeStyle = "#3f5034";
          ctx.lineWidth = Math.max(2, h * 0.045);
          ctx.strokeRect(w * 0.04, h * 0.08, w * 0.92, h * 0.84);
          ctx.strokeStyle = "#566848";
          ctx.lineWidth = Math.max(1, h * 0.018);
          ctx.strokeRect(w * 0.065, h * 0.13, w * 0.87, h * 0.74);
          ctx.fillStyle = "#526344";
          ctx.beginPath();
          ctx.ellipse(w * 0.5, h * 0.5, w * 0.12, h * 0.28, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#2b3624";
          ctx.font = `bold ${Math.round(h * 0.34)}px serif`;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(denomination, w * 0.09, h * 0.28);
          ctx.textAlign = "right";
          ctx.fillText(denomination, w * 0.91, h * 0.72);
        },
        { pxPerM: 1600, maxPx: 512 },
      ),
  );

  const paperRef = pbrPaper({ color: tint, roughness: 0.86, resolution: 256, seed: 1 });
  const sideMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    bumpMap: paperRef.bumpMap,
    bumpScale: 0.004,
    roughness: 0.86,
  });
  const topMat = new THREE.MeshStandardMaterial({
    map: topTex,
    bumpMap: paperRef.bumpMap,
    bumpScale: 0.004,
    roughness: 0.82,
  });
  paperRef.dispose();
  const body = new THREE.Mesh(new THREE.BoxGeometry(billW, stackH, billD), [
    sideMat,
    sideMat,
    topMat,
    sideMat,
    sideMat,
    sideMat,
  ]);
  body.position.y = stackH * 0.5;
  group.add(body);

  const strap = new THREE.Mesh(
    new THREE.BoxGeometry(billW * 0.16, stackH + 0.001, billD + 0.001),
    pbrPaper({ color: bandColor, roughness: 0.82, resolution: 128 }),
  );
  strap.position.y = stackH * 0.5;
  group.add(strap);

  return shadowed(group);
}


export interface MemoStackOptions {
  height?: number;
  layers?: number;
  seed?: number;
  organization?: string;
  heading?: string;
  to?: string;
  from?: string;
  subject?: string;
  signature?: string;
}

export interface MemoStackHandle {
  group: THREE.Group;
  dispose: () => void;
}

function wrapCopyLines(
  c: CanvasRenderingContext2D,
  copy: string,
  w: number,
  y: number,
  size: number,
): number {
  c.font = `400 ${size}px serif`;
  let line = "";
  for (const word of copy.split(" ")) {
    if (line && c.measureText(`${line} ${word}`).width > w * 0.76) {
      c.fillText(line, w * 0.12, y);
      y += size * 1.45;
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  c.fillText(line, w * 0.12, y);
  return y + size * 2.3;
}

export function createMemoStack(opts: MemoStackOptions = {}): MemoStackHandle {
  const wM = 0.21;
  const hM = 0.297;
  const org = opts.organization ?? "Northgate Systems";
  const heading = opts.heading ?? "Memorandum";
  const to = opts.to ?? "All department heads";
  const from = opts.from ?? "Office of the Director";
  const subject = opts.subject ?? "Budget review and year-end close";
  const signature = opts.signature ?? "R. Whitlock";

  const stack = createPaperStack({
    width: wM,
    depth: hM,
    height: opts.height ?? 0.032,
    layers: opts.layers ?? 6,
    seed: opts.seed ?? 1,
  });
  stack.name = "MemoStack";

  const tex = cachedCanvasTexture(
    `doc:memo:${org}:${heading}:${to}:${from}:${subject}:${signature}`,
    () =>
      createCanvasTexture(
        wM,
        hM,
        (c, w, h) => {
          c.fillStyle = "#d3d0c8";
          c.fillRect(0, 0, w, h);
          c.fillStyle = "#27425f";
          c.fillRect(w * 0.12, h * 0.065, w * 0.035, w * 0.035);
          c.font = `700 ${Math.round(h * 0.022)}px sans-serif`;
          c.fillText(org, w * 0.172, h * 0.084);
          c.fillStyle = "#7b8087";
          c.font = `400 ${Math.round(h * 0.0105)}px sans-serif`;
          c.fillText("400 Harbour Street, 18th floor", w * 0.62, h * 0.082);
          c.fillStyle = "#34383e";
          c.font = `700 ${Math.round(h * 0.026)}px serif`;
          c.fillText(heading, w * 0.12, h * 0.152);
          const size = Math.round(h * 0.0155);
          [
            ["To", to],
            ["From", from],
            ["Date", "14 November"],
            ["Subject", subject],
          ].forEach(([k, v], i) => {
            const y = h * (0.187 + i * 0.021);
            c.font = `700 ${size}px serif`;
            c.fillText(`${k}:`, w * 0.12, y);
            c.font = `400 ${size}px serif`;
            c.fillText(v!, w * 0.24, y);
          });
          c.fillRect(w * 0.12, h * 0.268, w * 0.76, Math.max(1, h * 0.0009));
          let y = h * 0.303;
          for (const copy of [
            "Please send your final figures to the finance team by the end of next week. Every open purchase order should carry a project number and the name of the person who approved it.",
            "The review will look at travel, outside contractors and software licences first. Teams that finish under budget may carry a tenth of the remainder into the new year.",
            "Meeting rooms on the eighteenth floor are held for the review from Monday. Bring one printed copy of your summary; the detail can stay in the shared folder.",
          ]) {
            y = wrapCopyLines(c, copy, w, y, size);
          }
          c.font = `italic 400 ${Math.round(h * 0.026)}px serif`;
          c.fillStyle = "#1d3c74";
          c.fillText(signature, w * 0.12, y + h * 0.03);
          c.fillStyle = "#8a8e94";
          c.font = `400 ${Math.round(h * 0.01)}px sans-serif`;
          c.fillText("Page 1 of 2", w * 0.45, h * 0.955);
        },
        { pxPerM: 2400, maxPx: 1024 },
      ),
  );

  const owned = new Set<THREE.Texture>();
  const topMesh = stack.children.at(-1) as THREE.Mesh;
  const oldTopMat = topMesh.material;
  if (oldTopMat instanceof THREE.Material) {
    const oldMap = (oldTopMat as unknown as { map?: unknown }).map;
    if (oldMap instanceof THREE.Texture) oldMap.dispose();
    oldTopMat.dispose();
  }
  topMesh.material = new THREE.MeshStandardMaterial({
    name: "PrintedMemo",
    map: tex,
    roughness: 0.92,
  });

  return {
    group: stack,
    dispose: () => disposeObject3D(stack, owned),
  };
}

export interface ReportPageOptions {
  width?: number;
  height?: number;
  title?: string;
  bars?: readonly number[];
}

export interface ReportPageHandle {
  mesh: THREE.Mesh;
  dispose: () => void;
}

export function createReportPage(opts: ReportPageOptions = {}): ReportPageHandle {
  const wM = opts.width ?? 0.21;
  const hM = opts.height ?? 0.297;
  const title = opts.title ?? "Q4 Product Review";
  const bars = opts.bars ?? [0.45, 0.62, 0.5, 0.74, 0.83, 0.95];

  const tex = createCanvasTexture(
    wM,
    hM,
    (c, w, h) => {
      c.fillStyle = "#d3d0c8";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#1f3a5c";
      c.fillRect(w * 0.12, h * 0.07, w * 0.12, h * 0.008);
      c.font = `700 ${Math.round(h * 0.034)}px sans-serif`;
      c.fillText(title, w * 0.12, h * 0.125);
      c.fillStyle = "#34383e";
      const size = Math.round(h * 0.0155);
      wrapCopyLines(
        c,
        "The release moved to January after the second round of tests. Support tickets fell by a fifth and renewals held steady across all three regions.",
        w,
        h * 0.17,
        size,
      );
      bars.forEach((v, i) => {
        const clamped = THREE.MathUtils.clamp(v, 0.05, 1);
        c.fillStyle = i === bars.length - 1 ? "#c2703a" : "#5b7fa8";
        c.fillRect(w * (0.16 + i * 0.12), h * (0.5 - 0.17 * clamped), w * 0.08, h * 0.17 * clamped);
        c.fillStyle = "#34383e";
        c.font = `400 ${Math.round(h * 0.011)}px sans-serif`;
        c.fillText(`M${i + 1}`, w * (0.18 + i * 0.12), h * 0.52);
      });
      const next = wrapCopyLines(
        c,
        "Month six came in ahead of plan for the first time this year. Most of the gain is from existing customers adding seats.",
        w,
        h * 0.57,
        size,
      );
      wrapCopyLines(
        c,
        "Three risks remain open: supplier change in the second region, billing age, and December leave.",
        w,
        next,
        size,
      );
    },
    { pxPerM: 2400, maxPx: 1024 },
  );
  tex.userData.owned = true;

  const mat = new THREE.MeshStandardMaterial({
    name: "PrintedReport",
    map: tex,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const geo = new THREE.PlaneGeometry(wM, hM).rotateX(-Math.PI / 2).translate(0, 0.0004, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "ReportPage";
  mesh.receiveShadow = true;

  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

export interface BanknoteOptions {
  width?: number;
  height?: number;
  value?: string;
  tint?: string;
  serial?: string;
  curl?: number;
  locale?: "en" | "ja";
}

export interface BanknoteHandle {
  mesh: THREE.Mesh;
  dispose: () => void;
}

function drawEngravedNote(
  value: string,
  tint: string,
  serial: string,
  locale: "en" | "ja" = "en",
): CanvasDraw {
  return (g, w, h) => {
    g.fillStyle = tint;
    g.fillRect(0, 0, w, h);
    const wash = g.createLinearGradient(0, 0, w, 0);
    wash.addColorStop(0, "rgba(176,132,92,0.45)");
    wash.addColorStop(0.35, "rgba(214,190,150,0.15)");
    wash.addColorStop(0.6, "rgba(150,150,120,0.3)");
    wash.addColorStop(1, "rgba(170,120,90,0.45)");
    g.fillStyle = wash;
    g.fillRect(0, 0, w, h);
    const ink = "#4a3022";
    g.lineWidth = Math.max(0.6, h * 0.0035);
    g.strokeStyle = "rgba(120,82,56,0.4)";
    for (let k = 0; k < 28; k++) {
      g.beginPath();
      for (let x = 0; x <= w; x += Math.max(2, w / 120)) {
        const y = (h * (k + 0.5)) / 28 + h * 0.035 * Math.sin((x / w) * 26 + k * 0.55) * Math.sin((x / w) * 5 + k * 0.2);
        if (x) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
    const rosette = (cx: number, cy: number, r: number, petals: number, color: string) => {
      g.strokeStyle = color;
      for (let ring = 0; ring < 4; ring++) {
        g.beginPath();
        for (let i = 0; i <= 180; i++) {
          const a = (i / 180) * Math.PI * 2;
          const d = r * (0.5 + 0.12 * ring + 0.16 * Math.cos(petals * a + ring * 0.7));
          if (i) g.lineTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
          else g.moveTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
        }
        g.stroke();
      }
    };
    rosette(w * 0.4, h * 0.52, h * 0.36, 12, "rgba(140,62,48,0.55)");
    rosette(w * 0.4, h * 0.52, h * 0.22, 8, "rgba(62,88,74,0.6)");
    rosette(w * 0.14, h * 0.74, h * 0.2, 9, "rgba(120,72,44,0.55)");

    const px = w * 0.71;
    const py = h * 0.5;
    g.fillStyle = "rgba(218,200,170,0.9)";
    g.beginPath();
    g.ellipse(px, py, h * 0.3, h * 0.42, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#4d362a";
    g.beginPath();
    g.ellipse(px, py + h * 0.22, h * 0.18, h * 0.14, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#d4ba94";
    g.beginPath();
    g.ellipse(px, py - h * 0.04, h * 0.11, h * 0.16, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = ink;
    g.lineWidth = Math.max(1, h * 0.008);
    g.beginPath();
    g.ellipse(px, py, h * 0.3, h * 0.42, 0, 0, Math.PI * 2);
    g.stroke();

    const foil = g.createLinearGradient(0, 0, 0, h);
    for (let k = 0; k <= 8; k++) foil.addColorStop(k / 8, k % 2 ? "#d0d4d4" : "#9ba6a2");
    g.fillStyle = foil;
    g.fillRect(w * 0.035, 0, w * 0.035, h);

    g.fillStyle = ink;
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.font = `bold ${Math.round(h * 0.26)}px serif`;
    g.fillText(value, w * 0.09, h * 0.2);
    g.font = `bold ${Math.round(h * 0.15)}px serif`;
    g.fillText(locale === "ja" ? "壱万円" : "RESERVE NOTE", w * 0.31, h * 0.5);
    g.font = `${Math.round(h * 0.075)}px monospace`;
    g.fillStyle = "#2c2a3c";
    g.fillText(serial, w * 0.09, h * 0.92);
    g.textAlign = "right";
    g.fillText(serial, w * 0.97, h * 0.09);
    g.fillStyle = ink;
    g.font = `bold ${Math.round(h * 0.14)}px serif`;
    g.fillText(value, w * 0.975, h * 0.9);
    g.strokeStyle = g.fillStyle = "#b3261c";
    g.lineWidth = Math.max(1, h * 0.012);
    g.beginPath();
    g.arc(w * 0.46, h * 0.82, h * 0.055, 0, Math.PI * 2);
    g.stroke();
    g.textAlign = "center";
    g.font = `bold ${Math.round(h * 0.06)}px serif`;
    g.fillText(locale === "ja" ? "印" : "A", w * 0.46, h * 0.825);
  };
}

export function createBanknote(opts: BanknoteOptions = {}): BanknoteHandle {
  const w = opts.width ?? 0.16;
  const h = opts.height ?? 0.076;
  const value = opts.value ?? "10000";
  const tint = opts.tint ?? "#cbb892";
  const serial = opts.serial ?? "AK482915T";
  const curl = opts.curl ?? 0.002;
  const locale = opts.locale ?? "en";

  const mesh = createPaperSheet(w, h, drawEngravedNote(value, tint, serial, locale), {
    roughness: 0.86,
    pxPerM: 3200,
    maxPx: 1024,
    curl,
    curlSegments: 12,
  });
  mesh.geometry.rotateX(-Math.PI / 2);
  mesh.geometry.translate(0, 0.0005, 0);
  mesh.name = "Banknote";
  mesh.userData.locale = locale;
  const mat = mesh.material as THREE.MeshStandardMaterial;
  const tex = mat.map;
  if (tex) tex.userData.owned = true;

  return {
    mesh,
    dispose: () => {
      mesh.geometry.dispose();
      mat.dispose();
      tex?.dispose();
    },
  };
}

export interface CashBrickOptions {
  bundles?: number;
  value?: string;
  bandText?: string;
  tint?: string;
  locale?: "en" | "ja";
}

export interface CashBrickHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createCashBrick(opts: CashBrickOptions = {}): CashBrickHandle {
  const bundles = Math.max(1, Math.round(opts.bundles ?? 4));
  const long = 0.16;
  const wide = 0.076;
  const thick = 0.011;
  const locale = opts.locale ?? "en";
  const value = opts.value ?? "10000";
  const bandText = opts.bandText ?? (locale === "ja" ? "壱百万円" : "100 NOTES");
  const tint = opts.tint ?? "#cbb892";
  const ownedTextures = new Set<THREE.Texture>();

  const art = drawEngravedNote(value, tint, "AK482915T", locale);
  const faceTex = createCanvasTexture(
    wide,
    long,
    (g, w, h) => {
      g.translate(w, 0);
      g.rotate(Math.PI / 2);
      art(g, h, w);
    },
    { pxPerM: 2800, maxPx: 512 },
  );
  faceTex.userData.owned = true;
  ownedTextures.add(faceTex);

  const layers =
    (acrossU: boolean): CanvasDraw =>
    (g, w, h) => {
      const n = acrossU ? w : h;
      for (let i = 0; i < n; i++) {
        const shade = Math.round(168 + 46 * Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1));
        g.fillStyle = `rgb(${shade},${Math.round(shade * 0.94)},${Math.round(shade * 0.82)})`;
        if (acrossU) g.fillRect(i, 0, 1, h);
        else g.fillRect(0, i, w, 1);
      }
    };
  const longEdgeTex = createCanvasTexture(thick, 0.02, layers(true), { pxPerM: 3200, maxPx: 256 });
  const shortEdgeTex = createCanvasTexture(0.02, thick, layers(false), { pxPerM: 3200, maxPx: 256 });
  longEdgeTex.userData.owned = true;
  shortEdgeTex.userData.owned = true;
  ownedTextures.add(longEdgeTex);
  ownedTextures.add(shortEdgeTex);

  const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.85 });
  const longEdgeMat = new THREE.MeshStandardMaterial({ map: longEdgeTex, roughness: 0.85 });
  const shortEdgeMat = new THREE.MeshStandardMaterial({ map: shortEdgeTex, roughness: 0.85 });

  const bandTex = createCanvasTexture(
    wide,
    0.036,
    (g, w, h) => {
      g.fillStyle = "#d4d0c5";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#1f3f86";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold ${Math.round(h * 0.42)}px sans-serif`;
      g.fillText(bandText, w / 2, h / 2);
      g.fillRect(0, h * 0.08, w, h * 0.05);
      g.fillRect(0, h * 0.87, w, h * 0.05);
    },
    { pxPerM: 2800, maxPx: 512 },
  );
  bandTex.userData.owned = true;
  ownedTextures.add(bandTex);
  const bandPaperMat = pbrPaper({ color: "#d4d0c5", roughness: 0.82, resolution: 64 });
  const bandFaceMat = new THREE.MeshStandardMaterial({ map: bandTex, roughness: 0.8 });

  const stockGeo = new THREE.BoxGeometry(long, thick - 0.0004, wide);
  const wrapGeo = new THREE.BoxGeometry(0.036, thick + 0.0002, wide + 0.0012);

  const brick = new THREE.Group();
  brick.name = "CashBrick";
  brick.userData.locale = locale;
  for (let i = 0; i < bundles; i++) {
    const bundle = new THREE.Group();
    const notes = new THREE.Mesh(stockGeo, [
      shortEdgeMat,
      shortEdgeMat,
      faceMat,
      faceMat,
      longEdgeMat,
      longEdgeMat,
    ]);
    const band = new THREE.Mesh(wrapGeo, [
      bandPaperMat,
      bandPaperMat,
      bandFaceMat,
      bandFaceMat,
      bandPaperMat,
      bandPaperMat,
    ]);
    bundle.add(notes, band);
    bundle.position.set(
      0.0022 * Math.sin(i * 2.4),
      (i + 0.5) * thick,
      0.003 * Math.sin(i * 4.1 + 1),
    );
    bundle.rotation.y = 0.02 * Math.sin(i * 3.7 + 0.5);
    brick.add(bundle);
  }
  shadowed(brick);

  return {
    group: brick,
    dispose: () => disposeObject3D(brick, ownedTextures),
  };
}

export type PoleBillKind = "loan" | "cat" | "rent" | "festival" | "noBills";

export interface PoleBillOptions {
  kind?: PoleBillKind;
  locale?: "en" | "ja";
  title?: string;
  lines?: readonly string[];
  aged?: number;
  torn?: boolean | number;
  width?: number;
  height?: number;
  wrapRadius?: number;
  seed?: number;
}

export interface PoleBillHandle {
  mesh: THREE.Mesh;
  dispose: () => void;
}

export function createPoleBill(opts: PoleBillOptions = {}): PoleBillHandle {
  const kind = opts.kind ?? "loan";
  const locale = opts.locale ?? "en";
  const aged = THREE.MathUtils.clamp(opts.aged ?? 0, 0, 1);
  const wM = opts.width ?? 0.18;
  const hM = opts.height ?? 0.26;
  const seed = opts.seed ?? kind.length * 17 + Math.round(aged * 10);
  const tornCut =
    opts.torn === true
      ? 0.65
      : typeof opts.torn === "number"
        ? THREE.MathUtils.clamp(opts.torn, 0.15, 0.92)
        : undefined;

  const tex = createCanvasTexture(
    wM,
    hM,
    (g, w, h) => {
      drawPaperGrain(g, w, h, { base: aged > 0.5 ? "#c8bfa0" : "#d3d0c8", amplitude: 10, seed });
      g.textAlign = "center";
      g.textBaseline = "middle";
      const head = (bg: string, fg: string, text: string, size = 0.13) => {
        g.fillStyle = bg;
        g.fillRect(0, 0, w, h * 0.2);
        g.fillStyle = fg;
        g.font = `bold ${Math.round(h * size)}px sans-serif`;
        g.fillText(text, w / 2, h * 0.1, w * 0.92);
      };
      const en = locale === "en";
      if (opts.title || opts.lines) {
        head("#2b3e5e", "#d6d4cc", opts.title ?? "NOTICE", 0.11);
        const body = opts.lines ?? [];
        g.fillStyle = "#282a2e";
        g.font = `bold ${Math.round(h * 0.068)}px sans-serif`;
        body.slice(0, 4).forEach((line, idx) => {
          g.fillText(line, w / 2, h * (0.34 + idx * 0.12), w * 0.86);
        });
        if (body.length < 2) {
          drawTextLines(g, w * 0.1, h * 0.56, w * 0.8, 5, h * 0.06, { color: "#333333", seed });
        }
      } else if (kind === "loan") {
        head("#d8be28", "#c4120c", en ? "FAST CASH" : "即日融資");
        g.fillStyle = "#c4120c";
        g.font = `bold ${Math.round(h * 0.12)}px sans-serif`;
        g.fillText(en ? "QUICK LOANS" : "お金貸します", w / 2, h * 0.34, w * 0.9);
        g.fillStyle = "#282a2e";
        g.font = `bold ${Math.round(h * 0.09)}px sans-serif`;
        g.fillText(en ? "555-0148" : "090-48xx-xxxx", w / 2, h * 0.52, w * 0.9);
        drawTextLines(g, w * 0.1, h * 0.65, w * 0.8, 5, h * 0.06, { color: "#333333", seed });
      } else if (kind === "cat") {
        head("#2b2d30", "#d8d6d0", en ? "LOST CAT" : "迷い猫");
        g.fillStyle = "#a48a6a";
        g.beginPath();
        g.ellipse(w / 2, h * 0.42, w * 0.22, h * 0.14, 0, 0, Math.PI * 2);
        g.fill();
        drawTextLines(g, w * 0.12, h * 0.64, w * 0.76, 5, h * 0.06, { color: "#333333", seed });
      } else if (kind === "rent") {
        head("#1d4f9c", "#d8d6d0", en ? "FOR RENT" : "入居者募集");
        g.fillStyle = "#1d4f9c";
        g.font = `bold ${Math.round(h * 0.1)}px sans-serif`;
        g.fillText(en ? "STUDIO UNIT" : "1K 3.2万円", w / 2, h * 0.33, w * 0.9);
        g.strokeStyle = "#555555";
        g.lineWidth = Math.max(2, w * 0.008);
        g.strokeRect(w * 0.2, h * 0.42, w * 0.6, h * 0.24);
        drawTextLines(g, w * 0.1, h * 0.72, w * 0.8, 4, h * 0.06, { color: "#333333", seed });
      } else if (kind === "festival") {
        g.fillStyle = "#cf621a";
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#d8ceba";
        g.font = `bold ${Math.round(h * 0.14)}px sans-serif`;
        g.fillText(en ? "FESTIVAL" : "夏祭り", w / 2, h * 0.22, w * 0.9);
        g.fillStyle = "#7a1d0c";
        g.beginPath();
        g.arc(w / 2, h * 0.52, w * 0.2, 0, Math.PI * 2);
        g.fill();
        drawTextLines(g, w * 0.12, h * 0.78, w * 0.76, 3, h * 0.06, { color: "#d8ceba", seed });
      } else {
        g.fillStyle = "#d4d2cc";
        g.fillRect(0, 0, w, h);
        g.strokeStyle = "#c4120c";
        g.lineWidth = Math.max(2, w * 0.05);
        g.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
        g.fillStyle = "#c4120c";
        g.font = `bold ${Math.round(h * (en ? 0.15 : 0.22))}px sans-serif`;
        g.fillText(en ? "NO POSTING" : "貼り紙禁止", w / 2, h / 2, w * 0.8);
      }
      if (aged > 0) {
        g.fillStyle = `rgba(170,150,95,${0.35 * aged})`;
        g.fillRect(0, 0, w, h);
      }
      if (tornCut !== undefined) {
        g.globalCompositeOperation = "destination-out";
        g.beginPath();
        g.moveTo(0, h);
        for (let i = 0; i <= 12; i++) {
          const tearY = h * (tornCut + 0.07 * Math.sin(i * 2.3 + seed) + 0.04 * ((i * 7 + seed) % 3));
          g.lineTo((w * i) / 12, Math.min(h, Math.max(0, tearY)));
        }
        g.lineTo(w, h);
        g.closePath();
        g.fill();
        g.globalCompositeOperation = "source-over";
      }
    },
    { pxPerM: 1800, maxPx: 512 },
  );
  tex.userData.owned = true;

  const geo = new THREE.PlaneGeometry(wM, hM, 12, 6);
  if (opts.wrapRadius && opts.wrapRadius > 0.05) {
    const rad = opts.wrapRadius;
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i) / rad;
      p.setXYZ(i, Math.sin(a) * rad, p.getY(i), Math.cos(a) * rad);
    }
    geo.computeVertexNormals();
  }
  const mat = new THREE.MeshStandardMaterial({
    name: `PoleBill-${kind}`,
    map: tex,
    roughness: 0.9,
    side: THREE.DoubleSide,
    ...(tornCut !== undefined ? { alphaTest: 0.5 } : {}),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `PoleBill-${kind}`;
  mesh.userData.locale = locale;
  mesh.castShadow = mesh.receiveShadow = true;

  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

export interface SilverGelatinPrintOptions {
  width?: number;
  height?: number;
  rim?: number;
  curl?: number;
  map?: THREE.Texture;
  draw?: CanvasDraw;
  zoom?: number;
  sweep?: number;
  seed?: number;
}

export interface SilverGelatinPrintHandle {
  mesh: THREE.Mesh;
  setReveal: (opts: { zoom?: number; sweep?: number }) => void;
  dispose: () => void;
}

export function createSilverGelatinPrint(opts: SilverGelatinPrintOptions = {}): SilverGelatinPrintHandle {
  const wM = opts.width ?? 0.236;
  const hM = opts.height ?? 0.36;
  const rim = Math.min(wM * 0.15, hM * 0.15, opts.rim ?? 0.0105);
  const curl = opts.curl ?? 0.006;
  const seed = opts.seed ?? 1;
  const ownedTextures = new Set<THREE.Texture>();

  let photoMap = opts.map;
  if (!photoMap) {
    if (opts.draw) {
      const tex = createCanvasTexture(wM, hM, opts.draw, { pxPerM: 1600, maxPx: 1024 });
      tex.userData.owned = true;
      ownedTextures.add(tex);
      photoMap = tex;
    } else {
      photoMap = cachedCanvasTexture(`doc:silver:${wM}:${hM}`, () =>
        createCanvasTexture(
          wM,
          hM,
          (g, w, h) => {
            const grad = g.createLinearGradient(0, 0, 0, h);
            grad.addColorStop(0, "#b8b4aa");
            grad.addColorStop(0.55, "#8a857b");
            grad.addColorStop(1, "#46423c");
            g.fillStyle = grad;
            g.fillRect(0, 0, w, h);
            g.fillStyle = "#2b2926";
            g.fillRect(w * 0.18, h * 0.34, w * 0.64, h * 0.18);
            g.fillStyle = "#3a3834";
            g.fillRect(w * 0.44, h * 0.62, w * 0.12, h * 0.18);
          },
          { pxPerM: 1600, maxPx: 1024 },
        ),
      );
    }
  }

  const uZoom = { value: THREE.MathUtils.clamp(opts.zoom ?? 0, 0, 1) };
  const uSweep = { value: opts.sweep ?? -1 };
  const mat = new THREE.MeshPhysicalMaterial({
    name: "SilverGelatinPrint",
    map: photoMap,
    color: "#d4d0c8",
    roughness: 0.34,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.35,
  });

  const uRim = { value: new THREE.Vector2(rim / wM, rim / hM) };
  addMaterialHook(mat, {
    id: `silver-gelatin-${seed}`,
    key: "silver-gelatin-print",
    uniforms: { uZoom, uSweep, uRim },
    onBeforeCompile: (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <map_pars_fragment>",
          `#include <map_pars_fragment>\nuniform float uZoom;\nuniform float uSweep;\nuniform vec2 uRim;`,
        )
        .replace(
          "#include <map_fragment>",
          `vec2 inner = (vMapUv - uRim) / (1.0 - 2.0 * uRim);
float zoomScale = mix(1.0, 0.55, clamp(uZoom, 0.0, 1.0));
vec2 q = vec2(0.5) * (1.0 - zoomScale) + inner * zoomScale;
vec3 shot = texture2D(map, clamp(q, 0.0, 1.0)).rgb;
float inside = step(0.0, min(min(inner.x, inner.y), min(1.0 - inner.x, 1.0 - inner.y)));
diffuseColor.rgb *= mix(vec3(1.0, 0.94, 0.82), shot, inside);
float band = exp(-pow((vMapUv.x + 0.32 * vMapUv.y - uSweep) / 0.085, 2.0)) * 0.16;
diffuseColor.rgb += band * inside;`,
        );
    },
  });

  const geo = new THREE.PlaneGeometry(wM, hM, 20, 28).rotateX(-Math.PI / 2);
  const p = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / wM;
    const v = p.getZ(i) / hM;
    const corner = Math.max(0, Math.abs(u) + Math.abs(v) - 0.72) ** 2;
    p.setY(i, curl * (corner * 4 + 0.08 * Math.sin(u * 5 + seed) * Math.cos(v * 4 + seed * 2)) + 0.0004);
  }
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "SilverGelatinPrint";
  mesh.castShadow = mesh.receiveShadow = true;

  return {
    mesh,
    setReveal: (next) => {
      if (next.zoom !== undefined) uZoom.value = THREE.MathUtils.clamp(next.zoom, 0, 1);
      if (next.sweep !== undefined) uSweep.value = next.sweep;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}

export interface WaxSealOptions {
  press?: (u: number, v: number) => number;
  colorMap?: THREE.Texture;
  rimColor?: THREE.ColorRepresentation;
  faceColor?: THREE.ColorRepresentation;
  scale?: number;
  absorbRate?: readonly [number, number, number];
  sunDirection?: THREE.Vector3 | readonly [number, number, number];
  sunVisibility?: number;
  segments?: readonly [number, number];
}

export interface WaxSealHandle {
  group: THREE.Group;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  setPose: (seconds: number, reducedMotion?: boolean) => void;
  setSunDirection: (dir: THREE.Vector3 | readonly [number, number, number]) => void;
  setSunVisibility: (visibility: number) => void;
  dispose: () => void;
}

function defaultWaxPress(u: number, v: number): number {
  const dx = u - 0.5;
  const dy = v - 0.5;
  const r = Math.hypot(dx * 1.0, dy * 1.12);
  const ring = Math.exp(-Math.pow((r - 0.25) / 0.028, 2));
  const inner = Math.exp(-Math.pow((r - 0.12) / 0.026, 2));
  const bar =
    Math.abs(dx) < 0.032 && Math.abs(dy) < 0.16
      ? Math.exp(-Math.pow(dx / 0.022, 2)) * (1 - THREE.MathUtils.smoothstep(Math.abs(dy), 0.11, 0.16))
      : 0;
  return THREE.MathUtils.clamp(Math.max(ring, inner, bar), 0, 1);
}

function createWaxColorTexture(press: (u: number, v: number) => number, size = 128): THREE.CanvasTexture {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = 1 - (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const p = THREE.MathUtils.clamp(press(u, v), 0, 1);
      const r = Math.round(THREE.MathUtils.lerp(173, 218, p));
      const g = Math.round(THREE.MathUtils.lerp(40, 206, p));
      const b = Math.round(THREE.MathUtils.lerp(26, 184, p));
      const idx = (y * size + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }
  if (ctx) {
    const img = ctx.createImageData(size, size);
    img.data.set(pixels);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.owned = true;
  tex.needsUpdate = true;
  return tex;
}

function buildWaxSealGeometry(
  press: (u: number, v: number) => number,
  nx: number,
  ny: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  const flow: number[] = [];
  const pool: number[] = [];
  const smooth = THREE.MathUtils.smoothstep;

  const point = (u: number, v: number, scale: number, depth: number, face: boolean): number => {
    const sx = 2 * u - 1;
    const sy = 2 * v - 1;
    const cx = THREE.MathUtils.clamp(sx, -0.81, 0.81);
    const cy = THREE.MathUtils.clamp(sy, -0.81, 0.81);
    const dx = sx - cx;
    const dy = sy - cy;
    const len = Math.hypot(dx, dy);
    const arc = len ? Math.max(Math.abs(dx), Math.abs(dy)) / len : 0;
    const angle = Math.atan2(sy, sx);
    const radius = Math.max(Math.abs(sx), Math.abs(sy));
    const rim = smooth(radius, 0.65, 1);
    const ripple =
      0.009 * Math.sin(3 * angle + 0.5) +
      0.01 * Math.sin(7 * angle + 1.7) +
      0.0035 * Math.sin(13 * angle);
    const x = (cx + dx * arc) * 0.5 * scale * (1 + rim * ripple);
    const y = (cy + dy * arc) * 0.56 * scale * (1 + rim * ripple);
    const soft = 0.006 * Math.sin(3.2 * sx + 1.2) * Math.cos(3.7 * sy);
    const lip = 0.014 * Math.exp(-Math.pow((radius - 0.91) / 0.065, 2));
    const z = depth + soft + rim * 0.006 * Math.sin(5 * angle) + (face ? lip - 0.013 * press(u, v) : 0);

    pos.push(x, y, z);
    uv.push(u, v);

    const drift = 0.014 * rim * Math.sin(angle * 3 + 0.6);
    flow.push(
      x + drift * Math.cos(angle),
      y + drift * Math.sin(angle),
      z + 0.014 * rim * Math.sin(2 * angle + 0.5),
    );
    const sag = 0.015 * rim * smooth(-sy, -0.45, 0.96);
    pool.push(
      x + 0.01 * rim * Math.sin(2 * angle - 0.6),
      y - sag,
      z + 0.01 * Math.cos(2.8 * sx - 2.3 * sy),
    );
    return pos.length / 3 - 1;
  };

  const grid = (x: number, y: number) => y * (nx + 1) + x;
  for (let y = 0; y <= ny; y++) {
    for (let x = 0; x <= nx; x++) {
      point(x / nx, y / ny, 0.932, 0.055, true);
    }
  }
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const a = grid(x, y);
      const b = a + 1;
      const d = grid(x, y + 1);
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  const faceCount = indices.length;

  let ring: number[] = [];
  for (let x = 0; x < nx; x++) ring.push(grid(x, 0));
  for (let y = 0; y < ny; y++) ring.push(grid(nx, y));
  for (let x = nx; x > 0; x--) ring.push(grid(x, ny));
  for (let y = ny; y > 0; y--) ring.push(grid(0, y));
  const boundary = ring.slice();

  const rings: readonly (readonly [number, number])[] = [
    [0.963, 0.066],
    [0.992, 0.054],
    [1.005, 0.029],
    [1, 0],
    [0.985, -0.035],
    [0.95, -0.052],
    [0.9, -0.058],
  ];
  for (const [scale, depth] of rings) {
    const next = boundary.map((id) => point(uv[2 * id]!, uv[2 * id + 1]!, scale, depth, false));
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      indices.push(ring[i]!, next[i]!, next[j]!, ring[i]!, next[j]!, ring[j]!);
    }
    ring = next;
  }

  const back = point(0.5, 0.5, 1, -0.058, false);
  for (let i = 0; i < ring.length; i++) {
    indices.push(ring[i]!, back, ring[(i + 1) % ring.length]!);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.addGroup(0, faceCount, 0);
  geometry.addGroup(faceCount, indices.length - faceCount, 1);
  geometry.computeVertexNormals();

  const poses = [flow, pool].map((data) => new THREE.Float32BufferAttribute(data, 3));
  const basePos = geometry.getAttribute("position");
  const baseNormal = geometry.getAttribute("normal");
  geometry.morphAttributes.normal = poses.map((poseAttr) => {
    geometry.setAttribute("position", poseAttr);
    geometry.deleteAttribute("normal");
    geometry.computeVertexNormals();
    return geometry.getAttribute("normal");
  });
  geometry.setAttribute("position", basePos);
  geometry.setAttribute("normal", baseNormal);
  geometry.morphAttributes.position = poses;
  return geometry;
}

function attachWaxSssHook(
  material: THREE.MeshPhysicalMaterial,
  id: string,
  uniforms: {
    uWaxLocalSunDir: THREE.IUniform<THREE.Vector3>;
    uWaxWorldSunDir: THREE.IUniform<THREE.Vector3>;
    uWaxAbsorb: THREE.IUniform<THREE.Vector3>;
    uWaxSunVis: THREE.IUniform<number>;
    uWaxInkMaskStrength: THREE.IUniform<number>;
  },
): void {
  addMaterialHook(material, {
    id,
    key: "wax-seal-sss",
    uniforms,
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWaxLocalPos;")
        .replace(
          "#include <project_vertex>",
          "vWaxLocalPos = transformed;\n#include <project_vertex>",
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec3 vWaxLocalPos;
uniform vec3 uWaxLocalSunDir;
uniform vec3 uWaxWorldSunDir;
uniform vec3 uWaxAbsorb;
uniform float uWaxSunVis;
uniform float uWaxInkMaskStrength;`,
        )
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
{
  vec3 waxD = normalize(uWaxLocalSunDir);
  float waxR = max(abs(vWaxLocalPos.x) / 0.50, abs(vWaxLocalPos.y) / 0.56);
  float waxHz = mix(0.058, 0.014, smoothstep(0.65, 1.0, waxR));
  float waxTx = abs(waxD.x) < 1e-4 ? 1e4 : ((waxD.x > 0.0 ? 0.50 : -0.50) - vWaxLocalPos.x) / waxD.x;
  float waxTy = abs(waxD.y) < 1e-4 ? 1e4 : ((waxD.y > 0.0 ? 0.56 : -0.56) - vWaxLocalPos.y) / waxD.y;
  float waxTz = abs(waxD.z) < 1e-4 ? 1e4 : ((waxD.z > 0.0 ? waxHz : -waxHz) - vWaxLocalPos.z) / waxD.z;
  float waxThick = max(0.002, min(waxTx, min(waxTy, waxTz)));
  vec3 waxSunView = normalize((viewMatrix * vec4(uWaxWorldSunDir, 0.0)).xyz);
  float waxBack = pow(max(0.0, dot(geometryViewDir, -waxSunView)), 2.0) * 0.65 + pow(max(0.0, -dot(geometryNormal, waxSunView)), 1.4) * 0.35;
  float waxLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float waxInkMask = 1.0 - smoothstep(0.32, 0.75, waxLuma) * uWaxInkMaskStrength;
  vec3 waxTrans = exp(-waxThick * uWaxAbsorb) * waxBack * clamp(uWaxSunVis, 0.0, 1.0) * waxInkMask;
  totalEmissiveRadiance += waxTrans * 0.9;
}`,
        );
    },
  });
}

function normalizeOrFallbackSun(v: THREE.Vector3): THREE.Vector3 {
  if (v.lengthSq() > 1e-12) return v.normalize();
  return v.set(0, 0, -1);
}

export function createWaxSeal(opts: WaxSealOptions = {}): WaxSealHandle {
  const nx = Math.max(8, Math.round(opts.segments?.[0] ?? 80));
  const ny = Math.max(8, Math.round(opts.segments?.[1] ?? 88));
  const press = opts.press ?? defaultWaxPress;
  const scale = Math.max(1e-4, opts.scale ?? 1);
  const geometry = buildWaxSealGeometry(press, nx, ny);

  const ownedColorMap = opts.colorMap ? null : createWaxColorTexture(press);
  if (ownedColorMap) ownedColorMap.colorSpace = THREE.SRGBColorSpace;
  const colorMap = opts.colorMap ?? ownedColorMap!;

  const rimMat = new THREE.MeshPhysicalMaterial({
    color: opts.rimColor ?? 0xad281a,
    metalness: 0,
    roughness: 0.28,
    clearcoat: 0.67,
    clearcoatRoughness: 0.19,
    ior: 1.47,
  });

  const faceMat = new THREE.MeshPhysicalMaterial({
    color: opts.faceColor ?? 0xffffff,
    map: colorMap,
    metalness: 0,
    roughness: 0.39,
    clearcoat: 0.42,
    clearcoatRoughness: 0.19,
    ior: 1.47,
  });

  const rawSun = opts.sunDirection ?? [0.4, 0.35, -0.85];
  const worldSunDir = normalizeOrFallbackSun(
    Array.isArray(rawSun)
      ? new THREE.Vector3(rawSun[0], rawSun[1], rawSun[2])
      : (rawSun as THREE.Vector3).clone(),
  );
  const absorb = opts.absorbRate ?? [12, 25, 51];

  const sharedLocalSun = { value: worldSunDir.clone() };
  const sharedWorldSun = { value: worldSunDir.clone() };
  const sharedAbsorb = { value: new THREE.Vector3(absorb[0], absorb[1], absorb[2]) };
  const sharedSunVis = { value: opts.sunVisibility ?? 1 };

  attachWaxSssHook(faceMat, "wax-seal-sss-face", {
    uWaxLocalSunDir: sharedLocalSun,
    uWaxWorldSunDir: sharedWorldSun,
    uWaxAbsorb: sharedAbsorb,
    uWaxSunVis: sharedSunVis,
    uWaxInkMaskStrength: { value: 1 },
  });
  attachWaxSssHook(rimMat, "wax-seal-sss-rim", {
    uWaxLocalSunDir: sharedLocalSun,
    uWaxWorldSunDir: sharedWorldSun,
    uWaxAbsorb: sharedAbsorb,
    uWaxSunVis: sharedSunVis,
    uWaxInkMaskStrength: { value: 0 },
  });

  const mesh = new THREE.Mesh(geometry, [faceMat, rimMat]);
  mesh.name = "WaxSealMesh";
  mesh.scale.setScalar(scale);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.updateMorphTargets();

  const invMat4 = new THREE.Matrix4();
  const invMat3 = new THREE.Matrix3();
  const syncLocalSun = (): void => {
    const det = mesh.matrixWorld.determinant();
    if (Math.abs(det) <= 1e-12) {
      sharedLocalSun.value.copy(worldSunDir);
      return;
    }
    invMat4.copy(mesh.matrixWorld).invert();
    invMat3.setFromMatrix4(invMat4);
    normalizeOrFallbackSun(sharedLocalSun.value.copy(worldSunDir).applyMatrix3(invMat3));
  };

  mesh.onBeforeRender = () => {
    syncLocalSun();
  };

  const group = new THREE.Group();
  group.name = "WaxSeal";
  group.add(mesh);

  const setPose = (seconds: number, reducedMotion = false): void => {
    const t = Number.isFinite(seconds) ? seconds : 0;
    const influences = mesh.morphTargetInfluences;
    if (!influences || influences.length < 2) return;
    if (reducedMotion) {
      influences[0] = 0.48;
      influences[1] = 0.4;
      return;
    }
    influences[0] = 0.48 + 0.45 * Math.sin(0.85 * t + 0.3);
    influences[1] = 0.4 + 0.36 * Math.sin(0.63 * t - 1.4);
  };

  const setSunDirection = (dir: THREE.Vector3 | readonly [number, number, number]): void => {
    if (Array.isArray(dir)) {
      worldSunDir.set(dir[0], dir[1], dir[2]);
    } else {
      worldSunDir.copy(dir as THREE.Vector3);
    }
    normalizeOrFallbackSun(worldSunDir);
    sharedWorldSun.value.copy(worldSunDir);
    syncLocalSun();
  };

  const setSunVisibility = (visibility: number): void => {
    sharedSunVis.value = THREE.MathUtils.clamp(Number.isFinite(visibility) ? visibility : 1, 0, 1);
  };

  setPose(0, false);

  return {
    group,
    mesh,
    geometry,
    setPose,
    setSunDirection,
    setSunVisibility,
    dispose: () => {
      geometry.dispose();
      faceMat.dispose();
      rimMat.dispose();
      ownedColorMap?.dispose();
    },
  };
}
