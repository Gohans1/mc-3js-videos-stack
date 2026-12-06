import { aiScoreColor, formatNoteScore, reviewNoteScorePrefix } from "./ai-score";
import type { ResolvedNoteMedia } from "./note-card-meta";
import type { ActiveFrameNote, StageReviewClock } from "./pinfade";
import { PROOF_HOVER_DELAY } from "./proof-hover-model";

export const focusNoteCard = (id: string, onMissing?: () => void) => {
  const find = (retries: number) => {
    const card = [
      ...document.querySelectorAll<HTMLElement>(
        `[aria-label="Notes"] [data-note="${CSS.escape(id)}"]`,
      ),
    ].find((item) => item.getClientRects().length > 0);
    if (!card) {
      if (retries > 0) requestAnimationFrame(() => find(retries - 1));
      else onMissing?.();
      return;
    }
    card.scrollIntoView({ block: "nearest", inline: "nearest" });
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
  };
  requestAnimationFrame(() => find(4));
};

export function setStageNoteLabel(label: HTMLElement, note: ActiveFrameNote) {
  if (note.review?.self === undefined) {
    label.textContent = note.text;
    return;
  }
  const score = document.createElement("span");
  score.textContent = formatNoteScore(note.review.self);
  score.style.color = aiScoreColor(note.review.self);
  label.replaceChildren(reviewNoteScorePrefix(note.review.initial), score);
}

export const createNoteReviewDot = (
  className: string,
  text: string,
  layer: HTMLElement,
  media: () => ResolvedNoteMedia | undefined,
  open: (button: HTMLButtonElement) => void,
  timing: { id: string; clock: StageReviewClock; now: () => number },
) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.setAttribute("aria-label", `Review note. ${text}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let popup: HTMLSpanElement | undefined;
  const hide = () => {
    clearTimeout(timer);
    popup?.remove();
    popup = undefined;
  };
  const show = () => {
    clearTimeout(timer);
    if (popup) return;
    timer = setTimeout(() => {
      if (!button.isConnected) return;
      const proof = media();
      if (!proof) return;
      const images = [
        ["Before", proof.thumb ?? proof.crop],
        ["After", proof.after],
      ] as const;
      if (!images.some(([, src]) => src)) return;
      const bounds = layer.getBoundingClientRect();
      const dot = button.getBoundingClientRect();
      const width = Math.min(440, bounds.width - 16);
      if (width < 72) return;
      const preview = document.createElement("span");
      preview.className = "note-review-proof";
      preview.setAttribute("aria-hidden", "true");
      preview.style.width = `${width}px`;
      for (const [label, src] of images) {
        if (!src) continue;
        const panel = document.createElement("span");
        const caption = document.createElement("span");
        caption.textContent = label;
        const image = document.createElement("img");
        image.alt = "";
        image.decoding = "async";
        image.src = src;
        panel.append(caption, image);
        preview.append(panel);
      }
      button.append(preview);
      const left = Math.min(
        bounds.right - width - 8,
        Math.max(bounds.left + 8, dot.left - width / 2),
      );
      const height = preview.offsetHeight;
      const top =
        dot.bottom + height + 8 < bounds.bottom
          ? dot.bottom + 8
          : Math.max(bounds.top + 8, dot.top - height - 8);
      preview.style.left = `${left - dot.left}px`;
      preview.style.top = `${top - dot.top}px`;
      popup = preview;
    }, PROOF_HOVER_DELAY);
  };
  button.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    timing.clock.hold(timing.id, timing.now(), () => button.isConnected);
    show();
  });
  button.addEventListener("pointerleave", () => {
    timing.clock.release(timing.id, timing.now());
    hide();
  });
  button.addEventListener("focus", show);
  button.addEventListener("blur", hide);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    hide();
    open(button);
  });
  return button;
};
