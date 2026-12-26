import type { Tab } from "./browser";

const CLAIM_AND_LINK = `async (uid, offerId, fileUid) => {
  const csrf = document.cookie.match(/fab_csrftoken=([^;]+)/)?.[1];
  const state = await fetch("/i/users/me/listings-states?listing_ids=" + uid);
  if (!csrf || state.status === 401 || state.status === 403) return { login: true };
  const [s] = await state.json();
  if (!s.acquired) {
    if (!offerId) return { error: "is not free on Fab and not in the library; buy it in the browser if it is worth it" };
    const body = new FormData();
    body.append("offer_id", offerId);
    const r = await fetch("/i/listings/" + uid + "/add-to-library", {
      method: "POST",
      body,
      headers: { "X-CsrfToken": csrf, "X-Requested-With": "XMLHttpRequest" },
    });
    if (r.status !== 204) return { error: "claim answered " + r.status };
  }
  const d = await fetch("/i/listings/" + uid + "/asset-formats/gltf/files/" + fileUid + "/download-info", {
    headers: { "X-CsrfToken": csrf },
  });
  if (!d.ok) return { error: "download-info answered " + d.status };
  return { url: (await d.json()).downloadInfo[0].downloadUrl };
}`;

export const claimAndLink = (tab: Tab, uid: string, offer: string | null, file: string) =>
  tab.evaluate<{ url?: string; login?: boolean; error?: string }>(CLAIM_AND_LINK, uid, offer, file);
