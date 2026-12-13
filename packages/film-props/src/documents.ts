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

import { pbrLeather, pbrMetal, pbrPaintedMetal, pbrPaper } from "./materials";
import { createRng, shadowed } from "./shared";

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

export interface OpenBookOptions {
  pageWidth?: number;
  pageHeight?: number;
  coverColor?: THREE.ColorRepresentation;
  leftText?: string;
  rightText?: string;
  highlightPhrase?: string;
  writeText?: string;
  font?: string;
  seed?: number;
}

export interface OpenBookHandle {
  group: THREE.Group;
  setHighlight: (k: number) => void;
  setWrite: (k: number) => THREE.Vector3;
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

  const paperRef = pbrPaper({ color: "#d4cfc4", roughness: 0.88, resolution: 256, seed });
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
  sheet.name = "DocumentSheet";
  return sheet;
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

  const leftPage = makePageSurface("right");
  const rightPage = makePageSurface("left");

  leftPage.clearAndGrain();
  if (leftPage.ctx) {
    leftPage.ctx.fillStyle = "#261e16";
    leftPage.ctx.font = `24px ${font}`;
    leftPage.ctx.textAlign = "left";
    leftPage.ctx.textBaseline = "alphabetic";
    drawWrappedText(leftPage.ctx, leftText, 54, 100, pxW - 108, 34);
  }
  leftPage.tex.needsUpdate = true;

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

  const paperRef = pbrPaper({ color: "#d4c3a0", roughness: 0.88, resolution: 256 });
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

  const coverMat = pbrLeather({ color: opts.coverColor ?? "#3a251c", roughness: 0.52, resolution: 256 });
  const coverLGeo = new THREE.BoxGeometry(pw + 0.02, ph + 0.02, 0.012);
  coverLGeo.translate(-(pw + 0.02) * 0.5, 0, 0);
  const coverL = new THREE.Mesh(coverLGeo, coverMat);
  coverL.rotation.y = tilt;

  const coverRGeo = new THREE.BoxGeometry(pw + 0.02, ph + 0.02, 0.012);
  coverRGeo.translate((pw + 0.02) * 0.5, 0, 0);
  const coverR = new THREE.Mesh(coverRGeo, coverMat);
  coverR.rotation.y = -tilt;

  const blockMat = pbrPaper({ color: "#c9b998", roughness: 0.9, resolution: 256 });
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

  group.add(coverL, coverR, spine, ...bands, blockL, blockR, leftMesh, rightMesh);
  shadowed(group);

  const nibLocal = (): THREE.Vector3 => {
    const uMetres = nibU * pw;
    return new THREE.Vector3(
      uMetres * Math.cos(tilt),
      (0.5 - nibV) * ph,
      0.012 + uMetres * Math.sin(tilt) + 0.002,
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
    leftGeo.dispose();
    rightGeo.dispose();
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
  };

  return { group, setHighlight, setWrite, nibLocal, dispose };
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

  const paperRef = pbrPaper({ color: "#d4d0c6", roughness: 0.86, resolution: 256, seed });
  const poster = createPaperSheet(width, height, draw, {
    roughness: 0.86,
    pxPerM: 1000,
    maxPx: 1024,
  });
  const mat = poster.material as THREE.MeshStandardMaterial;
  mat.bumpMap = paperRef.bumpMap;
  mat.bumpScale = 0.004;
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

  const faceTex = createCanvasTexture(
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
    bumpMap: plateMat.bumpMap,
    bumpScale: 0.003,
    roughness: 0.44,
    metalness: 0.1,
    ...(shape === "triangle" ? { alphaTest: 0.45 } : {}),
  });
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

  const sideTex = createCanvasTexture(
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
  );

  const topTex = createCanvasTexture(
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
  );

  const paperRef = pbrPaper({ color: tint, roughness: 0.86, resolution: 256, seed });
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
