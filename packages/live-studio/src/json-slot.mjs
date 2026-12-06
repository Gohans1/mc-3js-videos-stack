import { promisify } from "node:util";
import { brotliCompress, brotliDecompress, constants as zlibConsts } from "node:zlib";

const toBr = promisify(brotliCompress);
const fromBr = promisify(brotliDecompress);

export const pickEncoding = (raw) => {
  let hasGzip = false;
  for (const part of String(raw ?? "")
    .toLowerCase()
    .split(",")) {
    const [nameRaw, ...params] = part.trim().split(";");
    const name = nameRaw?.trim();
    if (name !== "br" && name !== "gzip") continue;
    if (params.some((p) => /^q\s*=\s*0+(?:\.0*)?$/.test(p.trim()))) continue;
    if (name === "br") return "br";
    hasGzip = true;
  }
  return hasGzip ? "gzip" : "";
};

export const createBrotliJsonSlot = ({ noStore = false } = {}) => {
  let entry = null;

  const respondSyncOrAsync = (c, current, rawHint) => {
    if (current.headers) {
      for (const [k, v] of Object.entries(current.headers)) c.header(k, v);
    }
    const rawTag = current.etag.slice(1, -1);
    c.header("vary", "accept-encoding");
    if (!noStore && c.req.query("v") === rawTag) {
      c.header("cache-control", "public, max-age=31536000, immutable");
    } else {
      c.header("etag", current.etag);
      c.header("cache-control", noStore ? "no-store" : "no-cache");
      if (c.req.header("if-none-match") === current.etag) return c.body(null, 304);
    }
    c.header("content-type", "application/json");
    const how = pickEncoding(c.req.header("accept-encoding"));
    if (how === "br" && current.br) {
      if (current.br.length < current.rawBytes * 0.9) {
        c.header("content-encoding", "br");
        return c.body(current.br);
      }
      if (current.rawSmall) return c.body(current.rawSmall);
    }
    if (how === "gzip" && current.gz !== null) {
      if (current.gz) {
        c.header("content-encoding", "gzip");
        return c.body(current.gz);
      }
      if (current.rawSmall) return c.body(current.rawSmall);
    }
    if (!how && current.rawSmall) return c.body(current.rawSmall);

    return (async () => {
      const br = current.br ?? (await current.brPromise);
      if (how === "br" && br.length < current.rawBytes * 0.9) {
        c.header("content-encoding", "br");
        return c.body(br);
      }
      if (how === "gzip") {
        if (current.gz === null) {
          const raw = rawHint ?? current.rawSmall ?? (await fromBr(br));
          const gz = Bun.gzipSync(raw, { level: 1 });
          current.gz = gz.length < raw.length * 0.9 ? gz : false;
        }
        if (current.gz) {
          c.header("content-encoding", "gzip");
          return c.body(current.gz);
        }
      }
      const raw = rawHint ?? current.rawSmall ?? (await fromBr(br));
      return c.body(raw);
    })();
  };

  return (c, matches, buildRaw, stamp, headers = null) => {
    let rawHint = null;
    if (!entry || !matches(entry)) {
      const raw = buildRaw();
      rawHint = raw;
      const etag = `"${Bun.hash(raw).toString(16)}"`;
      const brQuality = raw.length <= 1_048_576 ? 11 : 5;
      const next = {
        ...stamp,
        etag,
        headers,
        rawBytes: raw.length,
        rawSmall: raw.length <= 65_536 ? raw : null,
        gz: null,
        br: null,
        brPromise: null,
      };
      next.brPromise = toBr(raw, {
        params: { [zlibConsts.BROTLI_PARAM_QUALITY]: brQuality },
      }).then(
        (br) => {
          next.br = br;
          next.brPromise = null;
          return br;
        },
        (err) => {
          if (entry === next) entry = null;
          throw err;
        },
      );
      next.brPromise.catch(() => {});
      entry = next;
    }
    return respondSyncOrAsync(c, entry, rawHint);
  };
};
