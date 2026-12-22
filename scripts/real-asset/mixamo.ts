import { BrowserBlocked, loginNeeded, type Tab } from "./browser";

export const MIXAMO = "https://www.mixamo.com";
export const MIXAMO_LICENSE =
  "Mixamo (Adobe): royalty free in films and games, raw files never redistributed";
export const MIXAMO_LICENSE_URL = "https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html";
export const MIXAMO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ClipLedger = Record<string, { id?: string; inplace?: boolean }>;

export const heldMixamo = (ledger: ClipLedger, id: string, inplace: boolean) =>
  Object.keys(ledger).find((f) => ledger[f]!.id === id && Boolean(ledger[f]!.inplace) === inplace);

export function mixamoFile(
  name: string,
  id: string,
  inplace: boolean,
  taken: (file: string) => boolean,
) {
  const plain = `${name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${id.slice(0, 8)}`;
  return taken(`${plain}.fbx`) ? `${plain}_${inplace ? "inplace" : "travel"}.fbx` : `${plain}.fbx`;
}

const API = `const h = {
    Authorization: "Bearer " + localStorage.access_token,
    "X-Api-Key": "mixamo2",
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const get = async (u) => {
    const r = await fetch(u, { headers: h });
    if (r.status === 401 || r.status === 403) throw new Error("LOGIN");
    if (!r.ok) throw new Error(u + " answered " + r.status);
    return r.json();
  };`;

const REFUSED = `async () => {
  ${API}
  try {
    await get("/api/v1/characters/primary");
  } catch (e) {
    return e.message === "LOGIN";
  }
  return false;
}`;

const SEARCH = `async (query, n) => {
  if (!localStorage.access_token) return { login: true };
  ${API}
  try {
    const j = await get("/api/v1/products?page=1&limit=" + n + "&order=&type=Motion&query=" + encodeURIComponent(query));
    const char = (await get("/api/v1/characters/primary")).primary_character_id;
    const rows = j.results.map(async (p) => {
      const d = await get("/api/v1/products/" + p.id + "?similar=0&character_id=" + char);
      return { id: p.id, name: p.name, description: p.description, inplace: !!d.details?.supports_inplace, thumb: p.thumbnail };
    });
    return { rows: await Promise.all(rows) };
  } catch (e) {
    return e.message === "LOGIN" ? { login: true } : { error: e.message };
  }
}`;

const EXPORT = `async (id, inplace) => {
  if (!localStorage.access_token) return { login: true };
  ${API}
  try {
    const char = (await get("/api/v1/characters/primary")).primary_character_id;
    const p = await get("/api/v1/products/" + id + "?similar=0&character_id=" + char);
    if (inplace && !p.details.supports_inplace) return { error: "has no in-place version; drop --in-place" };
    const g = p.details.gms_hash;
    const gms = { ...g, params: g.params.map((x) => x[1]).join(","), inplace: !!inplace, overdrive: 0 };
    const body = {
      character_id: char,
      gms_hash: [gms],
      preferences: { format: "fbx7_2019", skin: "false", fps: "30", reducekf: "0" },
      product_name: p.description || p.name,
      type: "Motion",
    };
    const ex = await fetch("/api/v1/animations/export", { method: "POST", headers: h, body: JSON.stringify(body) });
    if (!ex.ok) return { error: "export answered " + ex.status };
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const m = await get("/api/v1/characters/" + char + "/monitor");
      if (m.status === "completed") return { name: p.description || p.name, url: m.job_result, inplace: gms.inplace };
      if (m.status === "failed") return { error: "Mixamo failed the export" };
    }
    return { error: "the export took over 3 minutes" };
  } catch (e) {
    return e.message === "LOGIN" ? { login: true } : { error: e.message };
  }
}`;

export type MixamoRow = {
  id: string;
  name: string;
  description: string;
  inplace: boolean;
  thumb?: string;
};

const ADOBE_SIGN_IN = /^https:\/\/([a-z0-9-]+\.)*(services\.adobe\.com|adobelogin\.com)$/;

const signedIn = async (tab: Tab, waitMs: number) => {
  const deadline = Date.now() + waitMs;
  let origin = "no page";
  const midNavigation = (e: unknown) => {
    if (e instanceof BrowserBlocked) throw e;
    return undefined;
  };
  do {
    const page = await tab
      .evaluate<{ origin: string; token: boolean }>(
        `() => ({ origin: location.origin, token: location.origin === "${MIXAMO}" && Boolean(localStorage.access_token) })`,
      )
      .catch(midNavigation);
    if (page?.origin === MIXAMO && page.token) {
      const refused = await tab.evaluate<boolean>(REFUSED).catch(midNavigation);
      if (refused) throw loginNeeded("mixamo.com");
      if (refused === false) return;
    }
    origin = page?.origin ?? origin;
    await new Promise((r) => setTimeout(r, waitMs / 20));
  } while (Date.now() < deadline);
  if (origin === MIXAMO || ADOBE_SIGN_IN.test(origin)) throw loginNeeded("mixamo.com");
  throw new BrowserBlocked(
    `mixamo.com did not load (the tab was on ${origin}): check the connection and the window it opened, log in there if it asks, then rerun`,
    true,
  );
};

export async function onMixamo<T>(
  open: (fresh: boolean) => Promise<Tab>,
  run: (tab: Tab) => Promise<T>,
  waitMs = 8_000,
): Promise<T> {
  const ready = async (fresh: boolean) => {
    const tab = await open(fresh);
    await signedIn(tab, waitMs);
    return tab;
  };
  const tab = await ready(false).catch((e) => {
    if (!(e instanceof BrowserBlocked && e.keepOpen)) throw e;
    return ready(true);
  });
  return run(tab);
}

export async function searchMixamo(tab: Tab, query: string, n: number) {
  const got = await tab.evaluate<{
    rows?: MixamoRow[];
    login?: boolean;
    error?: string;
  }>(SEARCH, query, n);
  if (got.login) throw loginNeeded("mixamo.com");
  if (!got.rows) throw new Error(`Mixamo search: ${got.error}`);
  return got.rows;
}

export async function exportMixamo(tab: Tab, id: string, inplace: boolean) {
  const got = await tab.evaluate<{
    name?: string;
    url?: string;
    inplace?: boolean;
    login?: boolean;
    error?: string;
  }>(EXPORT, id, inplace);
  if (got.login) throw loginNeeded("mixamo.com");
  if (!got.url || !got.name) throw new Error(`Mixamo ${id}: ${got.error}`);
  return { name: got.name, url: got.url, inplace: Boolean(got.inplace) };
}
