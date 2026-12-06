import { expect, test } from "bun:test";

import { extractDialogueSpeakerEntries, isSafeAudioUrl } from "../app/sound/voice-playground-view";

test("client view helpers reject unsafe audio URLs and sanitize corrupt or __proto__ speakers", () => {
  expect(isSafeAudioUrl("https://cdn.example/a.mp3")).toBe(true);
  expect(isSafeAudioUrl("/api/voice/playground/audio/a.mp3")).toBe(true);
  expect(isSafeAudioUrl("//evil.example/a.mp3")).toBe(false);
  expect(isSafeAudioUrl("javascript:alert(1)")).toBe(false);

  expect(extractDialogueSpeakerEntries("bad")).toEqual([]);
  expect(extractDialogueSpeakerEntries([1, 2])).toEqual([]);
  const safeSpeakers = extractDialogueSpeakerEntries({
    __proto__: { voice_id: "evil" },
    BadNull: null,
    NoVoice: { voice_name: "Missing" },
    Alex: { voice_id: "v_alex", voice_name: "Alex", voice_settings: { stability: 0.4 } },
  });
  expect(safeSpeakers).toHaveLength(1);
  expect(safeSpeakers[0]?.name).toBe("Alex");
});
