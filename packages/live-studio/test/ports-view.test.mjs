import { describe, expect, test } from "bun:test";

import { safeHttpUrl } from "../app/ports/ports.ts";

describe("safeHttpUrl", () => {
  test("accepts http/https and rejects unsafe or malformed URLs", () => {
    expect(safeHttpUrl("  HTTPS://anphat.taild3d41b.ts.net:8447  ")).toBe(
      "https://anphat.taild3d41b.ts.net:8447",
    );
    expect(safeHttpUrl("HTTP://127.0.0.1:4583/studio")).toBe("http://127.0.0.1:4583/studio");
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///C:/Windows/System32",
      "//evil.com/path",
      "/api/ports",
      "",
      "http://",
      "http://localhost:4325\nhttp://evil.com",
      "https://localhost:4325\x00",
      null,
      undefined,
    ]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });
});
