import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

import { classifyTitleOpener, countTitleWords, extractTrailingEmoji } from "./catalog-metrics.ts";
import { buildTranscriptFetcherPyCode, resolveEffectiveTranscriptLanguages } from "./collect.ts";
import { resolveThumbnailCandidates, shouldAttachThumbnail } from "./mine.ts";
import type { RawCatalogVideo } from "./types.ts";

function runPythonTranscriptSelection(
  tracksByVideo: Record<string, Array<{ lang: string; generated: boolean; text: string }>>,
  langs: string[],
  allowFallback: boolean,
): Record<
  string,
  {
    isGenerated: boolean;
    segments: Array<{ start: number; duration: number; text: string }>;
  } | null
> {
  const pyCode = buildTranscriptFetcherPyCode();
  const harness = [
    "import json, sys, types",
    "fixtures = json.loads(sys.argv[4])",
    "class _Seg:",
    "  def __init__(self, start, duration, text):",
    "    self.start, self.duration, self.text = start, duration, text",
    "class _Fetched(list):",
    "  def __init__(self, items, is_generated):",
    "    super().__init__(items)",
    "    self.is_generated = is_generated",
    "class _Track:",
    "  def __init__(self, lang, generated, text):",
    "    self.language_code, self.is_generated, self._text = lang, generated, text",
    "  def fetch(self):",
    "    return _Fetched([_Seg(0.0, 1.5, self._text)], self.is_generated)",
    "class _Api:",
    "  def list(self, vid):",
    "    return [_Track(t['lang'], t['generated'], t['text']) for t in fixtures.get(vid, [])]",
    "mod = types.ModuleType('youtube_transcript_api')",
    "mod.YouTubeTranscriptApi = _Api",
    "errs = types.ModuleType('youtube_transcript_api._errors')",
    "errs.NoTranscriptFound = type('NoTranscriptFound', (Exception,), {})",
    "errs.TranscriptsDisabled = type('TranscriptsDisabled', (Exception,), {})",
    "errs.VideoUnavailable = type('VideoUnavailable', (Exception,), {})",
    "sys.modules['youtube_transcript_api'] = mod",
    "sys.modules['youtube_transcript_api._errors'] = errs",
    "code = sys.argv[5]",
    "sys.argv = ['fetcher.py', sys.argv[1], sys.argv[2], sys.argv[3]]",
    "exec(compile(code, '<collect>', 'exec'), {'__name__': '__main__'})",
  ].join("\n");
  const ids = Object.keys(tracksByVideo);
  const res = spawnSync(
    "uv",
    [
      "run",
      "--no-project",
      "python",
      "-I",
      "-c",
      harness,
      JSON.stringify(ids),
      JSON.stringify(langs),
      allowFallback ? "1" : "0",
      JSON.stringify(tracksByVideo),
      pyCode,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  expect(res.status, res.stderr).toBe(0);
  return JSON.parse(res.stdout.trim());
}

function makeRawVideo(id: string, detectedLanguage: string): RawCatalogVideo {
  return {
    id,
    title: "Sample Title",
    url: `https://youtube.com/watch?v=${id}`,
    playlistIndex: 0,
    views: 100_000,
    likes: 3_000,
    durationSec: 40,
    uploadDate: "20260701",
    detectedLanguage,
  };
}

describe("catalog and collect regressions", () => {
  test("title decoration regexes stay linear-time on adversarial repeated hashtags", () => {
    const leadingAdversarial = `${"#a".repeat(40)} X`;
    const midAdversarial = `Title ${"#a".repeat(40)} X`;
    const t0 = performance.now();
    expect(extractTrailingEmoji(leadingAdversarial)).toBe("NONE");
    expect(countTitleWords(leadingAdversarial)).toBe(1);
    expect(classifyTitleOpener(leadingAdversarial)).toBe("Other");
    expect(extractTrailingEmoji(midAdversarial)).toBe("NONE");
    expect(countTitleWords(midAdversarial)).toBe(42);
    expect(performance.now() - t0).toBeLessThan(50);

    expect(extractTrailingEmoji("Why Bridges Snap 😱 #shorts #viral")).toBe("😱");
    expect(countTitleWords("[NEW] Why Bridges Snap 😱 #shorts#viral")).toBe(3);
    expect(classifyTitleOpener("#shorts#viral Why Bridges Snap")).toBe("Why ...");
  });

  test("buildTranscriptFetcherPyCode groups by base language so regional variants beat English fallback", () => {
    const out = runPythonTranscriptSelection(
      {
        zhRegional: [
          { lang: "en", generated: false, text: "english-fallback" },
          { lang: "zh-Hans", generated: false, text: "chinese-hans" },
        ],
        zhExactWins: [
          { lang: "zh-Hans", generated: false, text: "chinese-hans" },
          { lang: "zh-TW", generated: false, text: "chinese-tw" },
          { lang: "en", generated: false, text: "english-fallback" },
        ],
        manualBeatsAuto: [
          { lang: "zh-Hans", generated: true, text: "auto-hans" },
          { lang: "zh-Hans", generated: false, text: "manual-hans" },
        ],
      },
      ["zh-CN", "zh-TW", "zh", "en", "en-US", "en-GB"],
      true,
    );

    expect(out.zhRegional?.segments[0]?.text).toBe("chinese-hans");
    expect(out.zhExactWins?.segments[0]?.text).toBe("chinese-tw");
    expect(out.manualBeatsAuto?.segments[0]?.text).toBe("manual-hans");
    expect(out.manualBeatsAuto?.isGenerated).toBe(false);

    expect(
      runPythonTranscriptSelection(
        { koOnly: [{ lang: "ko", generated: false, text: "korean-native" }] },
        ["ja", "en"],
        true,
      ).koOnly?.segments[0]?.text,
    ).toBe("korean-native");

    expect(
      runPythonTranscriptSelection(
        { koOnly: [{ lang: "ko", generated: false, text: "korean-native" }] },
        ["ja", "en"],
        false,
      ).koOnly,
    ).toBeNull();
  }, 30_000);

  test("resolveEffectiveTranscriptLanguages tallies regional variants under their shared base language", () => {
    expect(
      resolveEffectiveTranscriptLanguages(undefined, [
        makeRawVideo("z1", "zh-CN"),
        makeRawVideo("z2", "zh-Hans"),
        makeRawVideo("z3", "zh-CN"),
        makeRawVideo("z4", "zh-Hans"),
      ]),
    ).toEqual(["zh-CN", "zh", "en", "en-US", "en-GB"]);

    expect(
      resolveEffectiveTranscriptLanguages(undefined, [
        makeRawVideo("e1", "es-ES"),
        makeRawVideo("e2", "es-419"),
        makeRawVideo("e3", "es-MX"),
        makeRawVideo("e4", "es-419"),
      ]),
    ).toEqual(["es-419", "es", "en", "en-US", "en-GB"]);
  });

  test("thumbnail helpers trim whitespace and enforce https only", () => {
    const base = {
      id: "bad-id!",
      url: "https://youtube.com/watch?v=x",
      width: 1920,
      height: 1080,
      durationSec: 600,
    };
    expect(
      shouldAttachThumbnail({
        ...base,
        thumbnailUrl: "  https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg  ",
      }),
    ).toBe(true);
    expect(
      shouldAttachThumbnail({
        ...base,
        thumbnailUrl: "http://i.ytimg.com/vi/abc12345678/maxresdefault.jpg",
      }),
    ).toBe(false);
    expect(
      resolveThumbnailCandidates({
        id: "bad-id!",
        thumbnailUrl: "http://i.ytimg.com/vi/abc12345678/maxresdefault.jpg",
      }),
    ).toEqual([]);
    expect(
      resolveThumbnailCandidates({
        id: "bad-id!",
        thumbnailUrl: "  https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg ",
      }),
    ).toEqual(["https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg"]);
  });
});
