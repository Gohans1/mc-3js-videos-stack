export function isAllowedOrigin(
  url: URL,
  origin: string | null,
  tailnetOrigin?: URL,
): boolean {
  const local =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1" || url.hostname === "[::1]";
  if (local) {
    if (!origin) return true;
    return origin === url.origin || Boolean(tailnetOrigin && origin === tailnetOrigin.origin);
  }
  if (!tailnetOrigin || tailnetOrigin.host !== url.host) return false;
  return !origin || origin === tailnetOrigin.origin;
}
