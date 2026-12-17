import { createHash } from "node:crypto";

const MAX_BENCODE_DEPTH = 64;

function bdecode(buf) {
  let i = 0;
  let infoAt = null;
  const next = (depth) => {
    if (depth > MAX_BENCODE_DEPTH || i >= buf.length) throw new Error("not a .torrent file");
    const c = buf[i];
    if (c === 0x69) {
      const end = buf.indexOf(0x65, i + 1);
      if (end < 0) throw new Error("not a .torrent file");
      const raw = buf.toString("latin1", i + 1, end);
      if (!/^-?\d+$/.test(raw)) throw new Error("not a .torrent file");
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error("not a .torrent file");
      i = end + 1;
      return n;
    }
    if (c === 0x6c || c === 0x64) {
      i++;
      const list = c === 0x6c ? [] : null,
        dict = c === 0x64 ? {} : null;
      while (i < buf.length && buf[i] !== 0x65) {
        if (list) {
          list.push(next(depth + 1));
          continue;
        }
        const keyBuf = next(depth + 1);
        if (!Buffer.isBuffer(keyBuf)) throw new Error("not a .torrent file");
        const key = keyBuf.toString("utf8");
        const from = i;
        const val = next(depth + 1);
        Object.defineProperty(dict, key, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        if (depth === 0 && key === "info") infoAt = [from, i];
      }
      if (i >= buf.length || buf[i] !== 0x65) throw new Error("not a .torrent file");
      i++;
      return list ?? dict;
    }
    const colon = buf.indexOf(0x3a, i);
    if (colon < 0) throw new Error("not a .torrent file");
    const lenStr = buf.toString("latin1", i, colon);
    if (!/^\d+$/.test(lenStr)) throw new Error("not a .torrent file");
    const from = colon + 1,
      to = from + Number(lenStr);
    if (!Number.isSafeInteger(to) || to > buf.length) throw new Error("not a .torrent file");
    i = to;
    return buf.subarray(from, to);
  };
  const root = next(0);
  return { root, info: infoAt && buf.subarray(...infoAt) };
}

export function readTorrent(bytes) {
  const { root, info } = bdecode(Buffer.from(bytes));
  if (!root?.info || !info) throw new Error("not a .torrent file");
  const text = (b) => Buffer.from(b).toString("utf8");
  const files = root.info.files
    ? root.info.files.map((f) => ({
        path: (f["path.utf-8"] ?? f.path).map(text),
        length: f.length,
      }))
    : [{ path: [text(root.info["name.utf-8"] ?? root.info.name)], length: root.info.length }];
  return {
    btih: createHash("sha1").update(info).digest("hex"),
    name: text(root.info["name.utf-8"] ?? root.info.name),
    files,
  };
}

// Windows refuses these characters, a trailing space or dot, and the old device names; libtorrent maps names the same
// way (blog.libtorrent.org/2014/12/filenames)
const BAD = /[\p{Cc}<>:"/\\|?*]/gu;
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const DIR_MAX = 80;
const safe = (name) => {
  let s = name
    .replace(BAD, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (!s || s === "." || s === "..") s = "_";
  if (DEVICE.test(s)) s = `_${s}`;
  return s;
};
const cut = (name, max) => {
  if (name.length <= max) return name;
  const ext = name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? "";
  return name.slice(0, Math.max(1, max - ext.length)).replace(/[. ]+$/, "") + ext;
};

export function torrentPaths(torrent, budget) {
  const taken = new Set();
  return torrent.files.map((f, k) => {
    const dirs = f.path.slice(0, -1).map((d) => cut(safe(d), DIR_MAX));
    const prefix = dirs.length ? `${dirs.join("/")}/` : "";
    const base = cut(safe(f.path.at(-1) ?? ""), Math.max(24, budget - prefix.length));
    let path = prefix + base;
    for (let n = 2; taken.has(path.toLowerCase()); n++) {
      const ext = base.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? "";
      path = `${prefix}${cut(base.slice(0, base.length - ext.length), budget - prefix.length - ext.length - 4 - String(n).length)} (${n})${ext}`;
    }
    taken.add(path.toLowerCase());
    return { index: k + 1, path, length: f.length };
  });
}
