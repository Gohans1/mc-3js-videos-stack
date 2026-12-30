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
