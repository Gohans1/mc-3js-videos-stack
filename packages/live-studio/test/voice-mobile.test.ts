import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";
import { startVoiceMobile } from "../voice-mobile/server";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

test("the private mobile app keeps previous takes playable and lists newer takes first", async () => {
  const root = mkdtempSync(join(tmpdir(), "voice-mobile-"));
  const wav = wrapPcm16ToWav(Buffer.alloc(32000, 20), 16000);
  let submissions = 0;
  const submitted: { text: string; model_id: string; voice_settings: Record<string, number> }[] =
    [];
  const playground = openVoicePlayground({
    scope: "global",
    globalDir: root,
    env: { GENVOICE_API_KEY: "test-key" },
    configFile: join(root, "config.json"),
    secretsFile: join(root, "missing.env"),
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    pollIntervalMs: 1,
    fetchImpl: async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname.endsWith("/default-voices")) {
        return Response.json({ voices: [{ voice_id: "narrator", name: "Narrator" }] });
      }
      if (pathname.endsWith("/text-to-speech/narrator") && init?.method === "POST") {
        submissions++;
        if (typeof init.body !== "string") throw new Error("Expected a JSON request body");
        submitted.push(JSON.parse(init.body));
        return Response.json({ id: `mobile-take-${submissions}` }, { status: 202 });
      }
      if (/\/history\/mobile-take-\d+$/.test(pathname)) {
        return Response.json({
          status: "completed",
          result: { audio_url: "https://cdn.example.com/take.wav" },
        });
      }
      if (pathname === "/take.wav") return new Response(wav);
      return Response.json([]);
    },
  });
  const { server, url } = await startVoiceMobile({ port: 0, playground, accessKey: "test-access" });
  const runId = "mobile_0123456789abcdef0123456789abcdef";
  const nextRunId = "mobile_abcdef0123456789abcdef0123456789";
  const request = (path: string, init?: RequestInit) => fetch(new URL(path, url), init);
  const post = (voice: string, origin = url.origin, id = runId, text = "  Chào buổi sáng.  ") =>
    request("api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ runId: id, voice, text }),
    });
  try {
    expect((await request("/api/voices")).status).toBe(404);
    expect((await post("elevenlabs:narrator", "https://example.com")).status).toBe(403);
    expect((await request("api/voices")).status).toBe(200);
    expect((await post("elevenlabs:unknown")).status).toBe(400);
    expect((await post("elevenlabs:narrator")).status).toBe(202);
    expect((await post("elevenlabs:narrator")).status).toBe(202);
    await playground.waitForAllJobs();

    expect(submissions).toBe(1);
    expect(submitted[0].text).toBe("Chào buổi sáng.");
    expect(submitted[0].voice_settings).toEqual({});
    expect(playground.listItems()).toMatchObject([{ voiceId: "narrator", scope: "global" }]);
    expect(
      (await post("elevenlabs:narrator", url.origin, nextRunId, "[high energy] Chào buổi tối."))
        .status,
    ).toBe(202);
    await playground.waitForAllJobs();
    expect(submitted[1]).toMatchObject({
      text: "[high energy] Chào buổi tối.",
      model_id: "eleven_v4",
    });

    const history = await request("api/runs");
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      recordings: [
        { id: nextRunId, name: "Narrator", text: "[high energy] Chào buổi tối." },
        { id: runId, name: "Narrator", text: "Chào buổi sáng." },
      ],
    });
    const result = await request(`api/runs/${runId}`);
    expect(await result.json()).toMatchObject({ status: "completed", name: "Narrator" });
    const media = await request(`api/runs/${runId}/audio`, { headers: { Range: "bytes=0-3" } });
    expect(media.status).toBe(206);
    expect(media.headers.get("content-type")).toContain("audio/wav");
    expect(await media.text()).toBe("RIFF");
  } finally {
    await server.stop(true);
    await playground.waitForAllJobs();
    playground.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("audio tag templates can be created, edited, inserted at the caret and deleted after reload", async () => {
  const root = mkdtempSync(join(tmpdir(), "voice-mobile-tags-"));
  const playground = openVoicePlayground({
    scope: "global",
    globalDir: root,
    env: {},
    configFile: join(root, "missing.json"),
    secretsFile: join(root, "missing.env"),
  });
  const { server, url } = await startVoiceMobile({ port: 0, playground });
  const page = await createSwiftShaderWebView();
  const open = async () => {
    await page.navigate(url.href);
    await page.evaluate(`(async () => {
      const ready = customElements.whenDefined('ui-dialog');
      await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('Audio tag dialog did not load')), 4000))]);
      document.querySelector('#open-tag-templates').click();
    })()`);
  };
  try {
    await open();
    await page.evaluate(`(() => {
      document.querySelector('#tag-name').value = 'Tiếng cười';
      document.querySelector('#tag-snippet').value = '[laugh]';
      document.querySelector('#tag-form').requestSubmit();
    })()`);

    await open();
    const inserted = await page.evaluate(`(() => {
      const editor = document.querySelector('#script');
      editor.value = 'Hello there';
      editor.setSelectionRange(5, 5);
      document.querySelector('[aria-label="Sửa Tiếng cười"]').click();
      document.querySelector('#tag-snippet').value = '[laughs] [whispers]';
      document.querySelector('#tag-form').requestSubmit();
      document.querySelector('[aria-label="Chèn Tiếng cười"]').click();
      return editor.value;
    })()`);
    expect(inserted).toBe("Hello [laughs] [whispers] there");

    await open();
    expect(await page.evaluate(`document.querySelector('#tag-list code').textContent`)).toBe(
      "[laughs] [whispers]",
    );
    await page.evaluate(`document.querySelector('[aria-label="Xoá Tiếng cười"]').click()`);
    await open();
    expect(await page.evaluate(`document.querySelectorAll('#tag-list li').length`)).toBe(0);
  } finally {
    page.close();
    await server.stop(true);
    playground.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
