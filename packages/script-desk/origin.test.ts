import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isAllowedOrigin } from "./origin";
import { openDesk } from "./store";

describe("WS-2 script-desk Tailscale origin and snapshot isolation", () => {
  test("allows Tailscale Serve proxy requests with localhost Host and ts.net Origin", () => {
    const tailnet = new URL("https://my-box.tail1234.ts.net");
    const localUrl = new URL("http://127.0.0.1:4360/api/scripts");
    expect(isAllowedOrigin(localUrl, "https://my-box.tail1234.ts.net", tailnet)).toBe(true);
    expect(isAllowedOrigin(localUrl, "http://127.0.0.1:4360", tailnet)).toBe(true);
    expect(isAllowedOrigin(localUrl, null, tailnet)).toBe(true);
    expect(isAllowedOrigin(localUrl, "https://evil.example.com", tailnet)).toBe(false);
    expect(isAllowedOrigin(localUrl, "https://my-box.tail1234.ts.net", undefined)).toBe(false);
  });

  test("snapshots deep-clone beats, drafts, and notes so later mutations do not alias them", () => {
    const dir = mkdtempSync(join(tmpdir(), "script-desk-snap-"));
    const desk = openDesk(join(dir, "desk.sqlite"));
    try {
      const created = desk.create("Demo", "Beat one\n\nBeat two");
      const snapped = desk.change(created.id, { type: "snapshot", name: "v1" }, created.revision);
      const originalText = snapped.snapshots[0]!.beats[0]!.text;
      snapped.beats[0]!.text = "mutated locally";
      expect(snapped.snapshots[0]!.beats[0]!.text).toBe(originalText);
    } finally {
      desk[Symbol.dispose]();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
