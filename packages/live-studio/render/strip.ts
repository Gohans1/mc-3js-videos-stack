export interface Strip {
  /** The heard time, mm:ss.sss. */
  time: string;
  /** The view, the shot and what it shows. */
  about: string;
  /** Lines of the short side of the render, as people name a video's size: 720 is 720p. */
  lines: number;
}

type Pen = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "fillRect"
  | "fillText"
  | "measureText"
  | "roundRect"
  | "beginPath"
  | "fill"
  | "font"
  | "fillStyle"
  | "globalAlpha"
  | "textAlign"
  | "textBaseline"
>;

const FAMILY = "Consolas, monospace";
/** What a draft clip has. A sharper picture gets a light badge. */
const DRAFT_LINES = 720;

/** Writes the strip under a draft's picture. The time and the size always fit; the words between them give way. */
export const drawStrip = (
  pen: Pen,
  { time, about, lines }: Strip,
  { top, width, height }: { top: number; width: number; height: number },
) => {
  const size = `${lines}p`;
  const fonts = (big: number) => ({
    time: `bold ${big}px ${FAMILY}`,
    about: `${Math.round(big * 0.64)}px ${FAMILY}`,
    size: `bold ${Math.round(big * 0.64)}px ${FAMILY}`,
  });
  const wide = (font: string, text: string) => {
    pen.font = font;
    return pen.measureText(text).width;
  };
  const measure = (big: number) => {
    const font = fonts(big),
      gap = Math.round(big * 0.45),
      badge = wide(font.size, size) + 2 * Math.round(big * 0.24),
      left = Math.round(big * 0.31),
      after = left + wide(font.time, time) + gap;
    return { big, font, gap, badge, left, after, least: after + badge + left };
  };
  pen.save();
  let m = measure(Math.round(height * 0.62));
  if (m.least > width) m = measure(Math.max(1, Math.floor((m.big * width) / m.least) - 1));

  const y = top + height / 2,
    badgeX = width - m.left - m.badge,
    badgeH = Math.round(m.big * 0.96),
    isSharp = lines > DRAFT_LINES;
  pen.globalAlpha = 1;
  pen.textBaseline = "middle";
  pen.textAlign = "left";
  pen.fillStyle = "#000";
  pen.fillRect(0, top, width, height);
  pen.font = m.font.time;
  pen.fillStyle = "#fff";
  pen.fillText(time, m.left, y);

  pen.fillStyle = isSharp ? "#f2f2f2" : "#3a3a3a";
  pen.beginPath();
  pen.roundRect(badgeX, y - badgeH / 2, m.badge, badgeH, Math.round(m.big * 0.16));
  pen.fill();
  pen.font = m.font.size;
  pen.fillStyle = isSharp ? "#000" : "#fff";
  pen.fillText(size, badgeX + Math.round(m.big * 0.24), y);

  const room = badgeX - m.gap - m.after;
  let words = about;
  // Whole words only: half of "shot 10" would name another shot.
  for (const parts = about.split(" "); words && wide(m.font.about, words) > room; ) {
    parts.pop();
    while (parts.at(-1) === "·") parts.pop();
    words = parts.length ? `${parts.join(" ")}…` : "";
  }
  if (words) {
    pen.font = m.font.about;
    pen.fillStyle = "#b8b6ad";
    pen.fillText(words, m.after, y);
  }
  pen.restore();
};
