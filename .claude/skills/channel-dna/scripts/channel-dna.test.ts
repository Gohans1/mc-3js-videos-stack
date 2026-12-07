import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  aggregateCorpus,
  buildCategoryStats,
  classifyOpeningSentence,
  classifyTitleOpener,
  countTitleWords,
  CURRENT_STATS_VERSION,
  extractTrailingEmoji,
  type MinedRecord,
  reconcileWithCatalog,
  renderStatsSummaryMd,
  runAggregate,
  splitPunctuatedSentences,
} from "./aggregate.ts";
import {
  benjaminiHochberg,
  classifyEmojiValence,
  computeChannelMedianWpm,
  countSharedContentWords,
  countTitleChars,
  countTitleDisplayUnits,
  fisherExactTwoSided,
  isCorruptTranscript,
  isEnglishTextSample,
  mannWhitneyTwoSided,
  summarizeCatalogPackaging,
  summarizeTranscriptLinguistics,
} from "./catalog-metrics.ts";
import {
  assertNotRootChannelEntries,
  buildStratifiedQueue,
  buildTranscriptFetcherPyCode,
  canonicalizeBcp47Tag,
  cleanTranscriptText,
  computeOutlierScores,
  computeTranscriptTimingFromSegments,
  computeWpm,
  expectedAgeFraction,
  extractChapterMetrics,
  extractFlatThumbnailUrl,
  extractHeatmapMetrics,
  hasReliableSentencePunctuation,
  inferMaturityBounds,
  isNonVodEntry,
  isVideoMature,
  mergeCatalogEntry,
  resolveCollectDurationBounds,
  resolveEffectiveTranscriptLanguages,
  resolveQueueDurationOpts,
  segmentWords,
  selectEnrichmentTargets,
  selectTranscriptTargets,
  writeJsonAtomic,
} from "./collect.ts";
import {
  estimateUnifiedVideoTokens,
  expectedVideoTokensFloor,
  normalizeMediaLabel,
  parseGeminiSseStream,
  resolveGeminiApiKey,
  runGeminiApiVideo,
  toGeminiMediaResolution,
  toGeminiThinkingLevel,
  verifyGeminiApiVideoTokens,
} from "./gemini-api.ts";
import {
  buildAskNewArgs,
  burnTimecode720,
  classifyHaltReason,
  didSubmitCurrentVideo,
  downloadThumbnailWithFallback,
  executeAskAttempt,
  extractChatUrl,
  formatMineOutcome,
  isBotOrRateBlock,
  isMediaDowngradeError,
  isQuotaError,
  isTabBusyGenerating,
  isTerminalRunAbort,
  loadCheckpoint,
  parseAudioLoudnessStderr,
  probeAudioBackfill,
  resolveMiningFps,
  runMine,
  saveCheckpoint,
  selectMineTargets,
  shouldRecordFailure,
} from "./mine.ts";
import {
  extractJsonBlock,
  parseAndValidateDossier,
  parseSection3Shots,
  parseTimeSpanEndSec,
} from "./schema.ts";
import { classifyContinuousBridgeMechanism, classifyHardCutMechanism } from "./shot-spine.ts";
import type {
  AudioLoudnessMetrics,
  CatalogFile,
  RawCatalogVideo,
  VideoTelemetry,
} from "./types.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(SCRIPT_DIR, "cli.ts");
const GAPI_CLI_PATH = join(SCRIPT_DIR, "gemini-api.ts");

const flagMap = (val: boolean, keys: string) =>
  Object.fromEntries(keys.split(" ").map((k) => [k, val]));

function makeSampleTelemetry(overrides: Partial<VideoTelemetry> = {}): VideoTelemetry {
  return {
    schema_version: 1,
    duration_sec: 40,
    topic_category: "explainer_how_it_works",
    topic_sublabel: "industrial_food_design",
    hook_archetype: "visual_pattern_interrupt",
    opening_shot_sec: 3.2,
    opening_spoken_line: "Ever wonder why chips never make you full?",
    hook_visual_trigger: "Camera dives into a glowing snack bowl",
    story_structure: "mechanism_step_by_step",
    narrative_connector: "but_therefore",
    ending_type: "ironic_twist_punchline",
    twist_at_pct: 78,
    rehook_timestamps_sec: [10.5, 22.0, 31.2],
    story_beats: [
      { role: "hook", start_sec: 0, end_sec: 4, pct_runtime: 10 },
      { role: "setup", start_sec: 4, end_sec: 12, pct_runtime: 20 },
      { role: "explanation_value", start_sec: 12, end_sec: 28, pct_runtime: 40 },
      { role: "twist", start_sec: 28, end_sec: 36, pct_runtime: 20 },
      { role: "resolution", start_sec: 36, end_sec: 40, pct_runtime: 10 },
    ],
    boundary_counts: { hard_cut: 0, hidden_cut: 1, transition: 1, continuous: 2 },
    transition_types: ["card_flip"],
    shot_scale_counts: { EW: 0, W: 1, M: 2, MCU: 1, CU: 1, ECU: 0, INSERT: 0 },
    camera_angle_counts: { aerial: 0, overhead: 0, high: 1, eye: 3, low: 1, ground: 0 },
    camera_energy: "smooth_damped_continuous",
    dominant_lens_feel: "normal",
    lighting_style: "clean_studio_soft",
    easing_energy: "snappy_overshoot",
    audio_bed_style: "continuous_bgm_plus_vo",
    craft_signals: {
      ...flagMap(
        true,
        "has_cutaway_or_xray has_diegetic_text_or_labels has_emissive_highlight_pulse has_pre_impact_silence uses_motion_blur uses_shallow_dof uses_backdrop_vignette",
      ),
      ...flagMap(
        false,
        "has_motion_graphics_or_arrows has_jl_cut has_time_remap_or_hit_stop has_seamless_loop",
      ),
    } as VideoTelemetry["craft_signals"],
    reusable_script_template:
      "[MUNDANE HABIT] feels harmless, BUT [HIDDEN MECHANISM] -> TWIST [IRONY]",
    secret_sauce_cues: ["camera dives through cutaway wall without cutting"],
    weaknesses_or_drag: [],
    ...overrides,
  };
}

function makeSampleV2Telemetry(overrides: Partial<VideoTelemetry> = {}): VideoTelemetry {
  return {
    ...makeSampleTelemetry(),
    schema_version: 2,
    visual_medium: "3d_stylized_cgi",
    protagonist_format: "third_person_characters",
    narration_pov: "second_person_you",
    voice_delivery: "calm_matter_of_fact",
    caption_style: "word_by_word_kinetic",
    emotional_driver: "curiosity_mystery",
    bgm_mood: "tense_pulse_synth",
    sfx_density: "moderate_punctuated",
    shadow_quality: "soft_diffuse",
    color_palette_mood: "clean_bright_saturated",
    outro_hold_sec: 0.4,
    camera_moves_used: ["push_in", "orbit_arc", "whip_pan"],
    craft_signals: {
      ...makeSampleTelemetry().craft_signals,
      ...flagMap(
        true,
        "uses_camera_turn_blur uses_translation_or_radial_blur uses_rack_focus has_particles_or_fluid has_diegetic_channel_branding has_sfx_whoosh_or_riser",
      ),
      ...flagMap(
        false,
        "uses_object_motion_blur uses_subject_tracking_blur has_pip_or_split_screen",
      ),
    },
    ...overrides,
  };
}

function makeSampleV3Telemetry(overrides: Partial<VideoTelemetry> = {}): VideoTelemetry {
  return {
    ...makeSampleV2Telemetry(),
    schema_version: 3,
    acting_mode: "subtle_realistic",
    set_architecture: "full_bounded_environment",
    visual_layer_format: "single_full_frame",
    stakes_engine: "curiosity_or_intellectual_mystery",
    camera_motion_persistence: "continuous_drifting",
    camera_velocity_profile: "smooth_ease_in_out",
    framing_anchor: "upper_third_head_or_subject",
    bgm_twist_behavior: "drop_or_cut_to_silence",
    bgm_ending_behavior: "clean_fade_or_tail",
    ending_valence: "ironic_or_comedic",
    title_hook_relation: "spoken_and_visual_mirror",
    opening_scroll_stop_state: "visual_anomaly_or_reveal",
    open_loop_payoff_timing: "late_climax_final_quarter",
    vo_visual_relation: "causal_or_context_complement",
    narrative_timeline: "linear_forward",
    open_loop_architecture: "escalating_chain_stakes",
    information_reveal_mode: "progressive_withhold_reveal",
    thumbnail_archetype: "not_applicable_shorts_feed",
    thumbnail_text_relation: "not_applicable",
    thumbnail_opening_payoff: "not_applicable",
    thumbnail_focal_complexity: "not_applicable",
    thumbnail_gaze_or_cue: "not_applicable",
    sfx_layers_used: ["whoosh_or_transition", "diegetic_foley_or_ambience"],
    time_remap_types: ["none"],
    craft_signals: {
      ...makeSampleV2Telemetry().craft_signals,
      ...flagMap(true, "has_expressive_facial_or_gesture_acting has_setup_payoff_callback"),
      ...flagMap(
        false,
        "has_fg_parallax_or_ots has_archival_or_real_footage has_direct_camera_address has_unspoken_visual_subtext has_match_cut",
      ),
    },
    ...overrides,
  };
}

function makeSampleDossier(telemetry: VideoTelemetry, sec3RowsOverride?: string[]): string {
  const sec3Rows = sec3RowsOverride ?? [
    "| S01 | 00:00.000-00:03.200 (f0-f96) | Opening | M / eye | Damped push-in `[Camera, Framing & Staging]` | High |",
    "| S02a | 00:03.233-00:12.000 (f97-f360) | Continuous [NO CUT] (dolly dive) | CU / eye | Cutaway fly-in `[VFX, Cutaways & Graphics]` | High |",
    "| S02b | 00:12.033-00:22.000 (f361-f660) | Continuous [NO CUT] (orbit) | MCU / high | Soft studio shadows `[Lighting, Color & Materials]` | High |",
    "| S03 | 00:22.033-00:31.000 (f661-f930) | Hidden Cut (whip right) | W / low | Whip swap into lab `[Transitions & Continuity]` | High |",
    "| S04 | 00:31.033-00:40.000 (f931-f1200) | Transition (card_flip, f931-f940) | M / eye | Card flip to twist reveal `[Transitions & Continuity]` | High |",
  ];
  return [
    "### 1. Hook, Packaging & Channel DNA Summary",
    "- **Topic & Premise:** Explainer on snack engineering.",
    "### 2. Narrative Arc, Retention Beats & Directorial Intent",
    "| Beat | Time & Frames | Pct | Narrative & Script Function | Directorial Intent |",
    "| --- | --- | --- | --- | --- |",
    "| hook | 00:00.000-00:04.000 (f0-f120) | 10% | Opens mid-action | Push in |",
    "### 3. Macro Shot, Boundary & Craft Pattern Spine",
    "| ID | Time & Frames | Boundary | Scale / Angle | Camera, Motion & Dominant Craft [Category] | Conf |",
    "| --- | --- | --- | --- | --- | --- |",
    ...sec3Rows,
    "### 4. Structured Telemetry JSON",
    "```json",
    JSON.stringify(telemetry, null, 2),
    "```",
  ].join("\n");
}

function gapiReq(
  overrides: Partial<Parameters<typeof runGeminiApiVideo>[0]> & { videoPath?: string },
): Parameters<typeof runGeminiApiVideo>[0] {
  return {
    durationSec: 2,
    sourceFps: 24,
    systemPrompt: "",
    userPrompt: "go",
    model: "gemini-4-hydrogen",
    thinking: "High",
    media: "High",
    fps: 24,
    pollIntervalMs: 1,
    switchDelayMs: 0,
    roundDelaysMs: [0],
    retryBaseMs: 0,
    ...overrides,
  };
}

function mineReq(
  channel: string,
  corpusDir: string,
  overrides: Partial<Parameters<typeof runMine>[0]> = {},
): Parameters<typeof runMine>[0] {
  return {
    channel,
    corpusDir,
    limit: 3,
    tabs: 1,
    model: "gemini-4-hydrogen",
    thinking: "Extra High",
    media: "High",
    fps: 24,
    ...overrides,
  };
}

function makeRaw(
  id: string,
  playlistIndex: number,
  overrides: Partial<RawCatalogVideo> = {},
): RawCatalogVideo {
  return {
    id,
    title: id,
    url: `https://www.youtube.com/shorts/${id}`,
    playlistIndex,
    views: 10_000_000,
    likes: 300_000,
    durationSec: 40,
    uploadDate: "20260701",
    ...overrides,
  };
}

function makeCatalog(raw: RawCatalogVideo[], snapshotDate = "2026-11-23"): CatalogFile {
  const scored = computeOutlierScores(raw, snapshotDate);
  return {
    channel: "demo-ch",
    sourceUrl: "https://www.youtube.com/@demo/shorts",
    snapshotDate,
    totalCollected: scored.videos.length,
    matureCount: scored.matureCount,
    enrichedCount: scored.videos.filter((v) => v.durationSec !== null && v.uploadDate !== null)
      .length,
    transcriptCount: scored.videos.filter((v) => typeof v.wpm === "number").length,
    globalMatureMedianViews: scored.globalMatureMedianViews,
    videos: scored.videos,
  };
}

function makeRecord(
  id: string,
  tier: "winner" | "median" | "flop" | "provisional",
  outlier: number,
  tel: VideoTelemetry,
  wpm: number | null = tier === "winner" ? 155 : 180,
): MinedRecord {
  return {
    meta: {
      id,
      title: id,
      url: `https://www.youtube.com/shorts/${id}`,
      views: tier === "winner" ? 40_000_000 : 3_000_000,
      likes: 100_000,
      durationSec: tel.duration_sec,
      uploadDate: tier === "provisional" ? "20261120" : "20260701",
      outlierRolling: outlier,
      outlierGlobal: outlier,
      tier,
      wordCount: wpm ? Math.round((wpm * tel.duration_sec) / 60) : null,
      wpm,
      minedAt: "2026-11-23T00:00:00Z",
      model: "gemini-4-hydrogen",
      thinking: "Extra High",
      media: "High",
      fps: 24,
      promptVersion: "v2",
      chatUrl: null,
      elapsedSec: 120,
      attempts: 1,
      warnings: [],
    },
    telemetry: tel,
  };
}

function makeGeminiMockFetch(opts: {
  onUploadInit?: (url: string, headers: Record<string, string>) => Response | undefined;
  fileState?: "ACTIVE" | "PROCESSING" | "FAILED";
  fileError?: string;
  fileName?: string;
  onGenerate?: (
    url: string,
    body: Record<string, unknown>,
    headers: Record<string, string>,
  ) => Response | Promise<Response>;
  onDelete?: (url: string, headers: Record<string, string>) => void;
}) {
  let uploadSeq = 0;
  let pollSeq = 0;
  return async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url.endsWith("/upload/v1beta/files")) {
      const override = opts.onUploadInit?.(url, headers);
      if (override) return override;
      uploadSeq++;
      return new Response("", {
        status: 200,
        headers: {
          "x-goog-upload-url": `https://generativelanguage.googleapis.com/upload/s${uploadSeq}`,
        },
      });
    }
    if (url.startsWith("https://generativelanguage.googleapis.com/upload/")) {
      const tag = url.slice(url.lastIndexOf("/") + 1);
      return Response.json({
        file: {
          name: opts.fileName ?? `files/${tag}`,
          uri: `https://generativelanguage.googleapis.com/v1beta/files/${tag}`,
          state: opts.fileState ?? "ACTIVE",
          ...(opts.fileError ? { error: { message: opts.fileError } } : {}),
        },
      });
    }
    if (url.includes("/v1beta/files/") && (init?.method ?? "GET") === "GET") {
      pollSeq++;
      return Response.json({
        name: opts.fileName ?? "files/s1",
        uri: "https://generativelanguage.googleapis.com/v1beta/files/s1",
        state: opts.fileState === "FAILED" ? "FAILED" : pollSeq >= 2 ? "ACTIVE" : "PROCESSING",
        ...(opts.fileError ? { error: { message: opts.fileError } } : {}),
      });
    }
    if (url.includes(":generateContent") || url.includes(":streamGenerateContent")) {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      if (opts.onGenerate) return opts.onGenerate(url, body, headers);
    }
    if (init?.method === "DELETE") {
      opts.onDelete?.(url, headers);
      return new Response("{}", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
}

test("parseAndValidateDossier enforces structure, engine leaks, Section 3 cross-checks, and v1/v2/v3 fields", () => {
  const checkV1 = (ov?: Partial<VideoTelemetry>, rows?: string[]) =>
    parseAndValidateDossier(makeSampleDossier(makeSampleTelemetry(ov), rows));
  const okV1 = checkV1({
    hook_archetype: "imperative_how_to_step",
    topic_category: "food_diy_and_hacks",
  });
  const okV3 = parseAndValidateDossier(makeSampleDossier(makeSampleV3Telemetry()));
  expect([okV1.valid, okV1.warnings, okV1.sec3BoundaryCounts, okV3.valid, okV3.warnings]).toEqual([
    true,
    [],
    { hard_cut: 0, hidden_cut: 1, transition: 1, continuous: 2 },
    true,
    [],
  ]);

  const validMd = makeSampleDossier(makeSampleTelemetry());
  for (const [md, needle] of [
    ["### 1. Only one", "missing sections"],
    [validMd.slice(0, validMd.lastIndexOf("```")), "Section 4"],
    [validMd.replace('"schema_version": 1,', "{bad"), "JSON"],
    [`${validMd}\nTHREE.Mesh`, "engine/CLI leak"],
    [`${validMd}\nbpy.ops.mesh.primitive`, "engine/CLI leak"],
  ] as const) {
    const res = parseAndValidateDossier(md);
    expect([res.valid, res.errors.join(" ")]).toEqual([false, expect.stringContaining(needle)]);
  }
  expect(parseAndValidateDossier(validMd, { expectedDurationSec: 90 }).errors.join(" ")).toContain(
    "duration_sec",
  );

  const r = (rows: string[]) => checkV1(undefined, rows).errors.join(" ");
  expect(r([])).toContain("0 rows");
  expect(
    r([
      "| S01 | 00:00.000-00:03.200 | Opening | M / eye | A | High |",
      "| S02 | 00:03.200-00:06.000 | Opening | M / eye | B | High |",
    ]),
  ).toContain("exactly 1 Opening");
  expect(
    r([
      "| S01 | 00:00.000-00:03.200 | Hard Cut | M / eye | A | High |",
      "| S02 | 00:03.200-00:06.000 | Opening | M / eye | B | High |",
    ]),
  ).toContain("must be Row 1");
  const badRow = r([
    "| S01 | 00:00.000-00:03.200 | Opening | INVALID_SCALE / eye-level | A | High |",
    "| S02 | 00:03.200-00:40.000 | Jump Swipe | M / eye | B | High |",
  ]);
  for (const k of ["invalid shot scale", "invalid camera angle", "invalid boundary"])
    expect(badRow).toContain(k);

  expect([
    checkV1({ opening_shot_sec: 24.2 }).valid,
    checkV1({ opening_shot_sec: 3.9 }).warnings.join(" ").includes("opening_shot_sec"),
    checkV1({ boundary_counts: { hard_cut: 1, hidden_cut: 1, transition: 1, continuous: 2 } })
      .warnings.join(" ")
      .includes("boundary_counts.hard_cut"),
    checkV1({ boundary_counts: { hard_cut: 2, hidden_cut: 1, transition: 1, continuous: 2 } })
      .valid,
    checkV1({ boundary_counts: { hard_cut: 1, hidden_cut: 2, transition: 1, continuous: 2 } })
      .errors.join(" ")
      .includes("boundary_counts sum"),
    checkV1({ story_beats: [{ role: "hook", start_sec: 0, end_sec: 4, pct_runtime: 45 }] })
      .errors.join(" ")
      .includes("outside 90..110"),
    checkV1({ story_beats: [{ role: "hook", start_sec: -1, end_sec: 40, pct_runtime: 100 }] })
      .valid,
    parseAndValidateDossier(makeSampleDossier(makeSampleV2Telemetry({ outro_hold_sec: -0.5 })))
      .valid,
  ]).toEqual([false, true, true, false, true, true, false, false]);

  const missingV3 = makeSampleV3Telemetry({ acting_mode: "bogus" as never, sfx_layers_used: [] });
  delete (missingV3.craft_signals as Record<string, unknown>).has_direct_camera_address;
  const badV3 = parseAndValidateDossier(makeSampleDossier(missingV3));
  expect([
    badV3.valid,
    /invalid acting_mode.*sfx_layers_used/.test(badV3.errors.join(" ")),
    badV3.errors.join(" ").includes("has_direct_camera_address"),
  ]).toEqual([false, true, true]);
});

test("parseAndValidateDossier fails closed on INPUT_INCOMPLETE sentinels, degraded 1fps/audio disclosures, and thumbnail mismatch", () => {
  const goodMd = makeSampleDossier(makeSampleV3Telemetry());
  const proseNoAudio = `*Audio stream is unavailable; video downsampled to 1fps.*\n\n${goodMd}`;
  const bracketMd = makeSampleDossier(
    makeSampleV2Telemetry({
      boundary_counts: { hard_cut: 1, hidden_cut: 1, transition: 1, continuous: 0 },
      shot_scale_counts: { EW: 0, W: 1, M: 2, MCU: 0, CU: 1, ECU: 0, INSERT: 0 },
      camera_angle_counts: { aerial: 0, overhead: 0, high: 1, eye: 3, low: 0, ground: 0 },
    }),
    [
      "| S01 | 00:00.000–00:02.000 (f0–f60) | Opening | M / eye | Open `[Camera, Framing & Staging]` | High |",
      "| S02 | 00:02.000–00:12.000 (f60–f360) | Hard Cut (f54→f84) | M / eye | 30f gap `[Transitions & Continuity]` | Med |",
      "| S03 | 00:12.000–00:25.000 (f360–f750) | Hidden Cut (f344→f374) | CU / high | 30f gap `[Transitions & Continuity]` | Med |",
      "| S04 | 00:25.000–00:40.000 (f750–f1200) | Transition (cross_dissolve, f750–f775) | W / eye | Dissolve `[Transitions & Continuity]` | High |",
    ],
  );
  const withThumb = makeSampleDossier(
    makeSampleV3Telemetry({
      thumbnail_archetype: "object_or_anomaly_hero",
      thumbnail_text_relation: "complementary_contrast_or_stakes",
      thumbnail_opening_payoff: "instant_visual_confirm_0_10s",
      thumbnail_focal_complexity: "two_to_three_balanced",
      thumbnail_gaze_or_cue: "clean_scene_no_face",
    }),
  );
  const cases: Array<[string, Parameters<typeof parseAndValidateDossier>[1], boolean]> = [
    [
      "**INPUT_INCOMPLETE:** VIDEO_SAMPLING_TOO_SPARSE",
      { expectedFps: 24, expectAudio: true },
      false,
    ],
    [
      `### 1.\nINPUT_INCOMPLETE: VIDEO_SAMPLING_TOO_SPARSE\n${goodMd}`,
      { expectedFps: 24, expectAudio: true },
      false,
    ],
    [
      `FOO_INPUT_INCOMPLETE: AUDIO_UNAVAILABLE\n\n${goodMd}`,
      { expectedFps: 24, expectAudio: true },
      true,
    ],
    [proseNoAudio, { expectAudio: true, expectedFps: 1 }, false],
    [proseNoAudio, { expectAudio: false, expectedFps: 24 }, false],
    [proseNoAudio, { expectAudio: false, expectedFps: 1 }, true],
    [bracketMd, { expectAudio: true, expectedFps: 24 }, false],
    [bracketMd, { expectAudio: true, expectedFps: 1 }, true],
    [goodMd, { expectThumbnail: true }, false],
    [withThumb, { expectThumbnail: false }, false],
    [withThumb, { expectThumbnail: true }, true],
  ];
  for (const [md, opts, expected] of cases)
    expect(parseAndValidateDossier(md, opts).valid).toBe(expected);
});

test("schema.ts coherence warnings fire accurately and suppress redundant noise when enums are invalid", () => {
  const checkV3 = (ov: Partial<VideoTelemetry>) =>
    parseAndValidateDossier(makeSampleDossier(makeSampleV3Telemetry(ov)));
  const silentMismatch = checkV3({
    audio_bed_style: "silent",
    bgm_mood: "tense_pulse_synth",
    sfx_density: "sparse_grounded",
    voice_delivery: "unvoiced",
    narration_pov: "second_person_you",
    opening_spoken_line: null,
    craft_signals: { ...makeSampleV3Telemetry().craft_signals, has_sfx_whoosh_or_riser: true },
  });
  expect([
    silentMismatch.valid,
    /bgm_mood.*sfx_density.*narration_pov.*audio craft signal/.test(
      silentMismatch.warnings.join(" | "),
    ),
  ]).toEqual([true, true]);

  const v3Rev = checkV3({
    bgm_mood: "none",
    bgm_twist_behavior: "swell_or_riser_escalation",
    bgm_ending_behavior: "hard_cutoff_or_button",
    sfx_density: "moderate_punctuated",
    sfx_layers_used: ["none", "whoosh_or_transition"],
    time_remap_types: ["none", "slow_motion"],
    ending_type: "seamless_loop",
    rehook_timestamps_sec: [10, 45],
    thumbnail_focal_complexity: "single_hero_clean",
    thumbnail_gaze_or_cue: "face_direct_to_camera",
    lighting_style: "flat_2d_unlit",
    shadow_quality: "crisp_hard",
    craft_signals: {
      ...makeSampleV3Telemetry().craft_signals,
      has_seamless_loop: false,
      has_time_remap_or_hit_stop: true,
    },
  }).warnings.join(" | ");
  for (const n of [
    "bgm_twist_behavior",
    "sfx_layers_used mixes none",
    "time_remap_types mixes none",
    "has_seamless_loop",
    "exceeds duration_sec",
    "thumbnail_focal_complexity",
    "flat_2d_unlit",
  ])
    expect(v3Rev).toContain(n);

  const multiTwistOk = checkV3({
    twist_at_pct: 75,
    story_beats: [
      { role: "hook", start_sec: 0, end_sec: 4, pct_runtime: 10 },
      { role: "twist", start_sec: 12, end_sec: 16, pct_runtime: 10 },
      { role: "escalation", start_sec: 16, end_sec: 30, pct_runtime: 35 },
      { role: "twist", start_sec: 30, end_sec: 36, pct_runtime: 15 },
      { role: "resolution", start_sec: 36, end_sec: 40, pct_runtime: 30 },
    ],
  });
  const suppressed = parseAndValidateDossier(
    makeSampleDossier({
      ...makeSampleV3Telemetry({
        audio_bed_style: "vo_only_dry",
        bgm_mood: "none",
        sfx_density: "none",
        sfx_layers_used: ["none"],
      }),
      bgm_twist_behavior: "bad_twist",
      bgm_ending_behavior: "bad_end",
      thumbnail_gaze_or_cue: "bad_gaze",
    } as unknown as VideoTelemetry),
  );
  const lockedStaticOk = parseAndValidateDossier(
    makeSampleDossier(
      makeSampleV2Telemetry({ camera_energy: "locked_static", camera_moves_used: [] }),
    ),
  );
  expect([
    multiTwistOk.warnings.some((w) => w.includes("twist_at_pct")),
    suppressed.valid,
    suppressed.warnings.some((w) => /bgm_mood is none|thumbnail_gaze_or_cue/.test(w)),
    lockedStaticOk.valid,
    lockedStaticOk.warnings,
  ]).toEqual([false, false, false, true, []]);
});

test("parseTimeSpanEndSec, extractJsonBlock, and parseSection3Shots handle FPS snapping and nested parens", () => {
  expect(parseTimeSpanEndSec("00:00.000–00:03.200 (f0–f96)")).toBe(3.2);
  expect(parseTimeSpanEndSec("00:00.000-00:01.535 (note ref 00:10.000)")).toBe(1.535);
  expect(parseTimeSpanEndSec("00:01:05.500–00:01:12.250")).toBe(72.25);
  expect(parseTimeSpanEndSec("00:00.000")).toBeNull();
  expect(extractJsonBlock('```json\n{"ok":true}\n  ```')).toBe('{"ok":true}');

  const parsed = parseSection3Shots(
    makeSampleDossier(makeSampleV2Telemetry(), [
      "| S01 | 00:00.000-00:10.000 (f0-f250) | Opening | M / eye | Open `[Camera, Framing & Staging]` | High (clean) |",
      "| S02 | 00:10.000-00:40.000 (f250-f1000) | Transition (card_flip (3D), f250-f256) | CU / eye | Flip `[Transitions & Continuity]` | Med (blur) |",
    ]),
  );
  expect(parsed.inferredFps).toBe(25);
  expect(parsed.shots[0]!.confidence).toBe("High");
  expect(parsed.shots[1]!.confidence).toBe("Med");
  expect(parsed.shots[1]!.transitionType).toBe("card_flip (3D)");
  expect(parsed.shots[1]!.transitionFrames).toBe(6);
});

test("expectedAgeFraction, inferMaturityBounds, and computeOutlierScores handle maturity boundaries, pinned/offFeed, and format isolation", () => {
  expect([expectedAgeFraction(1), expectedAgeFraction(30), expectedAgeFraction(90)]).toEqual([
    expect.closeTo((1 / 30) ** 0.55, 5),
    1,
    1,
  ]);

  const highFreq = Array.from({ length: 10 }, (_, i) =>
    makeRaw(`hf${i}`, i, {
      likes: i === 2 || i === 5 || i === 6 ? 300_000 : null,
      durationSec: i === 2 || i === 5 || i === 6 ? 35 : null,
      uploadDate: i === 2 ? "20261118" : i === 5 ? "20261025" : i === 6 ? "20261024" : null,
    }),
  );
  expect(inferMaturityBounds(highFreq, "2026-11-23")).toEqual({ maxYoungIdx: 5, minMatureIdx: 6 });
  const hfMap = new Map(computeOutlierScores(highFreq, "2026-11-23").videos.map((v) => [v.id, v]));
  expect([hfMap.get("hf5")!.isMature, hfMap.get("hf6")!.isMature]).toEqual([false, true]);

  const pinnedFeed = Array.from({ length: 6 }, (_, i) =>
    makeRaw(`p${i}`, i, {
      durationSec: i === 0 || i === 4 ? 35 : null,
      uploadDate: i === 0 ? "20250601" : i === 4 ? "20261101" : null,
    }),
  );
  expect(inferMaturityBounds(pinnedFeed, "2026-11-23")).toEqual({
    maxYoungIdx: 4,
    minMatureIdx: null,
  });
  expect(computeOutlierScores(pinnedFeed, "2026-11-23").matureCount).toBe(1);

  const carryOver = [
    ...Array.from({ length: 6 }, (_, i) =>
      makeRaw(`c${i}`, i, {
        durationSec: i === 2 || i === 4 ? 35 : null,
        uploadDate: i === 2 ? "20261110" : i === 4 ? "20261015" : null,
      }),
    ),
    makeRaw("deletedYoung", 6, {
      views: 2_000_000,
      durationSec: 30,
      uploadDate: "20261120",
      offFeed: true,
    }),
    makeRaw("ghostOff", 7, { views: 500_000, durationSec: null, uploadDate: null, offFeed: true }),
  ];
  expect(inferMaturityBounds(carryOver, "2026-11-23")).toEqual({ maxYoungIdx: 2, minMatureIdx: 4 });
  expect(
    isVideoMature({ playlistIndex: 50, uploadDate: null, offFeed: true }, "2026-11-23", {
      maxYoungIdx: 5,
      minMatureIdx: 6,
    }),
  ).toEqual({ ageDays: null, isMature: false });
  expect(
    computeOutlierScores(carryOver, "2026-11-23").videos.find((v) => v.id === "ghostOff")!.tier,
  ).toBe("provisional");
  expect(
    computeOutlierScores([makeRaw("only1", 35, { views: 5_000_000 })], "2026-11-23").videos[0]!
      .outlierRolling,
  ).toBe(1);

  const mixedFormatAspect = [
    ...Array.from({ length: 3 }, (_, i) =>
      makeRaw(`s${i}`, i, {
        views: i === 0 ? 40_000_000 : 10_000_000,
        durationSec: 40,
        width: 720,
        height: 1280,
      }),
    ),
    ...Array.from({ length: 3 }, (_, i) =>
      makeRaw(`l${i}`, i + 3, {
        url: `https://www.youtube.com/watch?v=l${i}`,
        views: i === 0 ? 1_000_000 : 500_000,
        durationSec: 900,
        width: 1920,
        height: 1080,
      }),
    ),
  ];
  const mfMap = new Map(
    computeOutlierScores(mixedFormatAspect, "2026-11-23").videos.map((v) => [v.id, v]),
  );
  expect([mfMap.get("s0")!.outlierRolling, mfMap.get("l0")!.outlierRolling]).toEqual([4, 2]);

  const rawVideos = Array.from({ length: 12 }, (_, i) =>
    makeRaw(`hv${i}`, i, {
      views: 1_000_000 + (i % 3) * 200_000,
      durationSec: 120,
      uploadDate: i < 6 ? "20261115" : "20260701",
      enrichedMature: i >= 6,
    }),
  );
  const baseOut = computeOutlierScores(
    rawVideos,
    "2026-11-24",
    "https://www.youtube.com/@demo/videos",
  );
  const partialOut = computeOutlierScores(
    rawVideos.map((v, i) => (i >= 6 && i % 2 === 0 ? { ...v, width: 1920, height: 1080 } : v)),
    "2026-11-24",
    "https://www.youtube.com/@demo/videos",
  );
  expect(partialOut.videos.map((v) => [v.id, v.tier, v.outlierRolling])).toEqual(
    baseOut.videos.map((v) => [v.id, v.tier, v.outlierRolling]),
  );
  expect(() =>
    assertNotRootChannelEntries(
      [{ _type: "playlist", id: "UC123" }],
      "https://www.youtube.com/@demo",
    ),
  ).toThrow("/videos or /shorts");
});

test("mergeCatalogEntry, target selection, queue stratification, and VOD/thumbnail helpers preserve invariants", () => {
  const prev = makeRaw("v1", 5, {
    views: 12_000_000,
    uploadDate: "20261015",
    enrichedMature: false,
  });
  expect(mergeCatalogEntry(prev, { id: "v1", view_count: 8_000_000 }, prev.url, 3).views).toBe(
    12_000_000,
  );
  expect(mergeCatalogEntry(prev, { id: "v1", view_count: 18_000_000 }, prev.url, 12).views).toBe(
    18_000_000,
  );
  expect(
    extractFlatThumbnailUrl({
      thumbnails: [
        { url: "https://i.ytimg.com/vi/a/hqdefault.jpg", width: 480, height: 360 },
        { url: "https://i.ytimg.com/vi/a/maxresdefault.jpg", width: 1280, height: 720 },
      ],
    }),
  ).toBe("https://i.ytimg.com/vi/a/maxresdefault.jpg");
  expect([
    isNonVodEntry({ live_status: "is_upcoming" }),
    isNonVodEntry({ live_status: "not_live", availability: "public" }),
  ]).toEqual([true, false]);

  const pool = [
    makeRaw("already", 10, { uploadDate: "20260801", enrichedMature: true }),
    makeRaw("young", 1, { uploadDate: "20261118", enrichedMature: false }),
    makeRaw("offFeed", 20, { uploadDate: "20261010", enrichedMature: false, offFeed: true }),
    makeRaw("newly", 12, { uploadDate: "20261015", enrichedMature: false }),
    makeRaw("unenr", 15, { durationSec: null, uploadDate: null }),
  ];
  expect(selectEnrichmentTargets(pool, 10, "2026-11-23").map((v) => v.id)).toEqual([
    "newly",
    "unenr",
  ]);
  const txPicks = selectTranscriptTargets(pool, 10, "2026-11-23", {
    priorityIds: ["already"],
    matureOnly: true,
  }).map((v) => v.id);
  expect([txPicks.includes("offFeed"), txPicks.includes("young"), txPicks[0]]).toEqual([
    false,
    false,
    "already",
  ]);

  const partialTiming = makeRaw("lt1", 0, {
    transcriptText: "hello world",
    transcriptTiming: {
      firstSpokenSec: 0.2,
      lastSpokenEndSec: 38.5,
      speakingCoveragePct: 95,
      silenceGapCount: 1,
      maxGapSec: 0.9,
      isGenerated: false,
    },
  });
  expect(
    selectTranscriptTargets([partialTiming], 10, "2026-11-24", { backfillTiming: true }).map(
      (v) => v.id,
    ),
  ).toEqual(["lt1"]);

  const qRaw = Array.from({ length: 15 }, (_, i) =>
    makeRaw(`v${String(i).padStart(2, "0")}`, 40 - i, {
      views: (i + 1) * 1_000_000,
      durationSec: i === 0 ? 8 : i === 14 ? 200 : i === 13 ? 180 : 35,
      uploadDate: `202607${String(1 + i).padStart(2, "0")}`,
    }),
  );
  const scored = computeOutlierScores(qRaw, "2026-11-23");
  const byId = new Map(scored.videos.map((v) => [v.id, v]));
  const queue = buildStratifiedQueue(scored.videos, new Set());
  expect([queue.includes("v00"), queue.includes("v14"), queue.includes("v13")]).toEqual([
    false,
    false,
    true,
  ]);
  expect(queue.slice(0, 6).map((id) => byId.get(id)!.tier)).toEqual([
    "winner",
    "flop",
    "median",
    "winner",
    "median",
    "flop",
  ]);
  expect(
    resolveCollectDurationBounds(
      "https://www.youtube.com/@demo/videos",
      {},
      {
        sourceUrl: "https://www.youtube.com/@demo/videos",
        queueFilter: { minDurationSec: 120, maxDurationSec: 900 },
      },
    ),
  ).toEqual({ minDurationSec: 120, maxDurationSec: 900 });
  expect(resolveQueueDurationOpts({ sourceUrl: "https://www.youtube.com/@sh/shorts" })).toEqual({
    minDurationSec: 10,
    maxDurationSec: 185,
  });
});

test("transcript cleaning, SRV3 overlap/timing math, and Python fetcher syntax compile cleanly", () => {
  expect(
    cleanTranscriptText("  >> [music] Dr. Smith spent 3.5M. (applause) Run! ").openingSentence,
  ).toBe("Dr. Smith spent 3.5M.");
  expect(cleanTranscriptText("♪ ♫ ...")).toEqual({ text: "", wordCount: 0, openingSentence: null });
  expect(computeWpm(90, 30)).toBe(180);
  expect(computeWpm(0, 30)).toBeNull();

  const manual = computeTranscriptTimingFromSegments(
    [
      { start: 0, duration: 4, text: "♪ rock &amp; roll &quot;hit&quot; it&#39;s live" },
      { start: 5, duration: 5, text: "second clean sentence ends at ten" },
      { start: 35, duration: 3, text: "post duration stray subtitle" },
    ],
    20,
    false,
  )!;
  expect(manual.text).toContain('rock & roll "hit" it\'s live');
  expect(manual.text).not.toContain("stray");
  expect(manual.timing.lastSpokenEndSec).toBe(10);
  expect(manual.timing.silenceGapCount).toBe(1);
  expect(manual.timing.captionTailSec).toBe(10);

  const autoSrv3 = computeTranscriptTimingFromSegments(
    [
      { start: 0.2, duration: 3.5, text: "If you drop this coin" },
      { start: 2.2, duration: 3.8, text: "gravity pulls it down fast" },
      { start: 2.2, duration: 3.8, text: "gravity pulls it down fast" },
      { start: 40.5, duration: 2.0, text: "past end" },
    ],
    12,
    true,
  )!;
  expect(autoSrv3.timing.isGenerated).toBe(true);
  expect(autoSrv3.timing.silenceGapCount).toBeNull();
  expect(autoSrv3.timing.maxGapSec).toBeNull();
  expect(autoSrv3.timing.speakingCoveragePct).toBeLessThanOrEqual(100);
  expect(autoSrv3.text.match(/gravity pulls/g)?.length).toBe(1);

  const steadySilentTail = computeTranscriptTimingFromSegments(
    Array.from({ length: 6 }, (_, i) => ({
      start: i * 4,
      duration: 4,
      text: "one two three four five six",
    })),
    34,
    false,
  )!;
  expect(steadySilentTail.timing.lateToEarlyWpmRatio).toBe(1);

  const heat = extractHeatmapMetrics(
    Array.from({ length: 20 }, (_, i) => ({
      start_time: i * 5,
      end_time: (i + 1) * 5,
      value: i === 14 ? 1.0 : i < 3 ? 0.5 : 0.4,
    })),
    100,
  );
  expect(heat?.heatmapPeakPct).toBe(72.5);
  expect(heat?.heatmapTailLift).toBe(0.89);
  expect(
    extractChapterMetrics([
      { start_time: 0, end_time: 30, title: "Intro" },
      { start_time: 30, end_time: 90, title: "Body" },
    ]),
  ).toEqual({ chaptersCount: 2, firstChapterEndSec: 30, medianChapterSec: 45 });

  expect(canonicalizeBcp47Tag("zh-hans")).toBe("zh-Hans");
  expect(canonicalizeBcp47Tag("pt_br")).toBe("pt-BR");
  expect(
    resolveEffectiveTranscriptLanguages(undefined, [
      makeRaw("c1", 0, { detectedLanguage: "zh-hans" }),
      makeRaw("c2", 1, { detectedLanguage: "zh-Hans" }),
      makeRaw("c3", 2, { detectedLanguage: "zh-Hans" }),
    ]),
  ).toEqual(["zh-Hans", "zh", "en", "en-US", "en-GB"]);

  const pyCheck = spawnSync(
    "uv",
    [
      "run",
      "--no-project",
      "python",
      "-I",
      "-c",
      "import sys; compile(sys.argv[1], '<fetcher>', 'exec')",
      buildTranscriptFetcherPyCode(),
    ],
    { encoding: "utf8", windowsHide: true, timeout: 15_000 },
  );
  expect(pyCheck.status, pyCheck.stderr).toBe(0);
});

test("title metrics, CJK/Hindi/NFD tokenization, and packaging distributions handle multilingual corpora", () => {
  expect(extractTrailingEmoji("The Bathroom Mode 😏 (Patent Pending)")).toBe("😏");
  expect(extractTrailingEmoji("Made in 🇺🇸")).toBe("🇺🇸");
  expect(extractTrailingEmoji("Top 1️⃣")).toBe("1️⃣");
  expect(extractTrailingEmoji("秘密の実験😱！")).toBe("😱");
  expect(countTitleWords("The Bathroom Mode (Patent Pending) 😏")).toBe(3);
  expect(countTitleChars("Hello 🇺🇸")).toBe(7);
  expect(countTitleDisplayUnits("【衝撃】秘密")).toBe(12);
  expect(classifyEmojiValence("😱")).toBe("high_arousal_shock");
  expect(classifyEmojiValence("❤")).toBe("wholesome_relief");
  expect(classifyTitleOpener("🔥 Building A Rocket 🚀")).toBe("Action -ing ...");
  expect(classifyTitleOpener("His Nose Was Filled 😱")).toBe("He/She/They/This ...");

  expect(countSharedContentWords("क्यों पुल हिलते हैं", "यह पुल हवा में हिलते हैं।")).toBe(2);
  expect(
    countSharedContentWords("NFD cầu treo".normalize("NFD"), "chiếc cầu treo".normalize("NFC")),
  ).toBe(2);
  expect(countSharedContentWords("なぜ橋は崩れるのか", "この橋は強風で揺れます。")).toBe(1);

  const jpCat = makeCatalog([
    makeRaw("jp1", 0, {
      title: "【衝撃】秘密の実験 3つの理由？｜完全解説 😱",
      views: 30_000_000,
      durationSec: 400,
    }),
    makeRaw("jp2", 1, { title: "「本当の話」工場の裏側！", views: 5_000_000, durationSec: 400 }),
  ]);
  const jpPkg = summarizeCatalogPackaging(jpCat.videos);
  expect(jpPkg.isNonSpaceTitles).toBe(true);
  expect(jpPkg.titleWordBands).toEqual([]);
  expect(jpPkg.titleCharBands.every((b) => b.band.endsWith("units"))).toBe(true);

  const dated = Array.from({ length: 16 }, (_, i) =>
    makeRaw(`ed${i}`, i === 0 ? 0 : 16 - i, {
      views: i === 0 ? 100_000 : 1_000_000 + i * 50_000,
      uploadDate: `202601${String(i + 1).padStart(2, "0")}`,
    }),
  );
  const era = summarizeCatalogPackaging(makeCatalog(dated).videos).eraStability;
  expect(era[0]!.medianViews).toBeLessThan(era[3]!.medianViews);
});

test("linguistics, corrupt ASR filtering, statistical tests, and anti-slop detectors compute exact metrics", () => {
  expect(benjaminiHochberg([0.001, 0.04, 0.03, null, 0.5])).toEqual([
    0.004,
    0.0533,
    0.0533,
    null,
    0.5,
  ]);
  expect(benjaminiHochberg([0.004, 0.02], 10)).toEqual([0.04, 0.1]);
  expect(fisherExactTwoSided(8, 0, 2, 10)).toBeCloseTo(0.0007, 4);
  expect(mannWhitneyTwoSided([10, 12, 14, 16, 18], [1, 2, 3, 4, 5])).toBeLessThan(0.02);
  expect(mannWhitneyTwoSided([5, 5, 5], [5, 5, 5])).toBe(1);

  expect(splitPunctuatedSentences("Dr. Smith at U.S.A. tested 3.5m. Then stopped.").length).toBe(2);
  expect(splitPunctuatedSentences("क्यों पुल हिलते हैं। यह हवा के कारण होता है।").length).toBe(2);
  expect(isEnglishTextSample(["This is a clean English story about the sea."])).toBe(true);
  expect(isEnglishTextSample(["Cách làm bánh mì nóng giòn tại nhà rất ngon."])).toBe(false);

  const chunk = "the steel engine pushes the rod and the piston turns fast";
  const blob = `${Array.from({ length: 12 }, () => chunk).join(" ")}? ${Array.from({ length: 12 }, () => chunk).join(" ")}`;
  expect(hasReliableSentencePunctuation(splitPunctuatedSentences(blob), 264, true)).toBe(false);
  expect(segmentWords(cleanTranscriptText(blob, true).openingSentence!).length).toBeLessThanOrEqual(
    18,
  );
  expect(classifyOpeningSentence("橋が揺れる理由を知っていますか？")).toBe("question");
  expect(classifyOpeningSentence("If your eyes blink, muscles tire.")).toBe("hypothetical_if_you");

  const sparseDoc = [
    makeRaw("d1", 1, {
      durationSec: 300,
      transcriptText: "We camped by dawn. Fire warmed us.",
      wordCount: 275,
      wpm: 55,
    }),
    makeRaw("d2", 2, {
      durationSec: 300,
      transcriptText: "Snow fell all night. Sun rose.",
      wordCount: 260,
      wpm: 52,
    }),
    makeRaw("dStub", 3, {
      durationSec: 300,
      transcriptText: "We started walking, but then,",
      wordCount: 10,
      wpm: 45,
    }),
  ];
  const docMedian = computeChannelMedianWpm(sparseDoc)!;
  expect(isCorruptTranscript(sparseDoc[0]!, docMedian)).toBe(false);
  expect(isCorruptTranscript(sparseDoc[2]!, docMedian)).toBe(true);
  expect(
    isCorruptTranscript(
      { transcriptText: "Fast drop.", wordCount: 25, wpm: 45, durationSec: 40 },
      160,
    ),
  ).toBe(true);

  const slopLing = summarizeTranscriptLinguistics(
    makeCatalog([
      makeRaw("musicOnly", 0, { transcriptText: "♪ ♪", wordCount: 0, wpm: null }),
      makeRaw("clean1", 1, {
        title: "Why Coins Spin",
        transcriptText:
          "If you drop one steel coin, gravity pulls fast. Because spin locks the wide edge sideways.",
        wordCount: 17,
        wpm: 155,
      }),
      makeRaw("slop2", 2, {
        title: "Coin Tutorial",
        transcriptText:
          "Welcome back to my channel as we delve into a secret. From above, the camera path shows every brick. Always remember to stay curious my friends.",
        wordCount: 27,
        wpm: 150,
      }),
    ]).videos,
  );
  expect(slopLing.sampleN).toBe(2);
  expect(slopLing.englishProfile?.aiSlopBuzzwordVideoPct).toBe(50);
  expect(slopLing.englishProfile?.ytFillerIntroVideoPct).toBe(50);
  expect(slopLing.englishProfile?.moralizingEndingVideoPct).toBe(50);
  expect(slopLing.englishProfile?.metaDirectorialLeakPct).toBe(50);

  const esStats = aggregateCorpus(
    makeCatalog([
      makeRaw("es1", 1, {
        title: "POR QUE",
        transcriptText: "Cuando me di cuenta de lo que pasaba, he visto una cosa.",
        wordCount: 95,
        wpm: 142,
      }),
      makeRaw("es2", 2, {
        title: "COMO",
        transcriptText: "Il me regarde et comprend tout de suite pourquoi tombe.",
        wordCount: 98,
        wpm: 147,
      }),
    ]),
    [],
  );
  expect(esStats.catalogTelemetry.linguistics.englishProfile).toBeNull();
  expect(esStats.catalogTelemetry.linguistics.pronounProfilePct).toBeNull();
});

test("aggregateCorpus reconciles stale meta, excludes provisional/silent audio, stratifies FPS, and writes stats atomically", () => {
  const recs: MinedRecord[] = [
    makeRecord("w1", "winner", 3, makeSampleTelemetry({ hook_archetype: "shock_fact_stat" })),
    makeRecord("w2", "winner", 3, makeSampleTelemetry({ hook_archetype: "mystery_question" })),
    makeRecord("w3", "winner", 3, makeSampleTelemetry({ hook_archetype: "mystery_question" })),
    makeRecord("f1", "flop", 0.3, makeSampleTelemetry({ hook_archetype: "shock_fact_stat" })),
    makeRecord("f2", "flop", 0.3, makeSampleTelemetry({ hook_archetype: "shock_fact_stat" })),
    ...Array.from({ length: 5 }, (_, i) =>
      makeRecord(`f${i + 3}`, "flop", 0.3, makeSampleTelemetry({ hook_archetype: "myth_bust" })),
    ),
  ];
  expect(
    buildCategoryStats(recs, (r) => r.telemetry.hook_archetype).find(
      (b) => b.key === "shock_fact_stat",
    )!.winnerToFlopLift,
  ).toBe(1.17);

  const catalog = makeCatalog([
    makeRaw("prov1", 0, {
      views: 1_000_000,
      durationSec: 30,
      uploadDate: "20261120",
      wordCount: 90,
      wpm: 180,
    }),
    makeRaw("w1", 35, { views: 40_000_000, likes: null, wordCount: 100, wpm: 150, sourceFps: 24 }),
    makeRaw("w2", 34, { views: 35_000_000, wordCount: null, wpm: null, sourceFps: 12 }),
    ...Array.from({ length: 7 }, (_, i) =>
      makeRaw(`m${i + 1}`, 33 - Math.min(i, 1), { views: 10_000_000, wordCount: 110, wpm: 165 }),
    ),
    makeRaw("f1", 31, { views: 2_000_000, wordCount: 120, wpm: 180 }),
  ]);
  const staleW1 = makeRecord(
    "w1",
    "flop",
    0.1,
    makeSampleV3Telemetry({
      transition_types: ["Card-Flip", "card_flip"],
      sfx_layers_used: ["whoosh_or_transition", "hard_impact_or_hit"],
      time_remap_types: ["slow_motion"],
    }),
    999,
  );
  staleW1.meta.miningMode = "micro_24fps";
  const recW2Silent = makeRecord(
    "w2",
    "winner",
    4.0,
    makeSampleV3Telemetry({ audio_bed_style: "vo_only_dry", bgm_mood: "upbeat_electronic_pop" }),
    150,
  );
  recW2Silent.meta.hasAudioStream = false;
  recW2Silent.meta.fps = 2;
  recW2Silent.meta.miningMode = "macro_lowfps";
  const recProv = makeRecord("prov1", "provisional", 1.0, makeSampleV3Telemetry(), 180);

  expect(reconcileWithCatalog(catalog, [staleW1])[0]!.meta.likes).toBe(100_000);
  const stats = aggregateCorpus(catalog, [staleW1, recW2Silent, recProv], 3);
  expect([
    stats.statsVersion,
    stats.catalogTelemetry.matureCount,
    stats.deepDna.tierCounts.winner,
    stats.deepDna.tierCounts.provisional,
    stats.deepDna.pacingAndTiming.winner.medianWpm,
    stats.deepDna.editFpsMode,
    stats.deepDna.editSampleN,
    stats.deepDna.editMacroExcludedCount,
    stats.deepDna.v3DeepDna.v3AudioVerifiedCount,
    stats.deepDna.distributions.audioBedStyle.some((b) => b.key === "vo_only_dry"),
    stats.deepDna.boundaries.transitionTypes.map((t) => t.type),
    stats.catalogTelemetry.formatGeometry.fpsBuckets.some((b) => b.bucket === "other_fps"),
  ]).toEqual([
    CURRENT_STATS_VERSION,
    10,
    2,
    1,
    150,
    "micro_24fps",
    2,
    1,
    2,
    false,
    ["card_flip"],
    true,
  ]);

  const tmp = mkdtempSync(join(tmpdir(), "cdna-agg-io-"));
  try {
    writeJsonAtomic(join(tmp, "catalog.json"), catalog);
    const vDir = join(tmp, "videos", "w1");
    mkdirSync(vDir, { recursive: true });
    writeJsonAtomic(join(vDir, "meta.json"), staleW1.meta);
    writeJsonAtomic(join(vDir, "telemetry.json"), staleW1.telemetry);
    expect([
      runAggregate(tmp).deepDna.tierCounts.winner,
      existsSync(join(tmp, "stats.json")),
      readFileSync(join(tmp, "stats-summary.md"), "utf8").length > 100,
      renderStatsSummaryMd(stats).includes("card_flip"),
    ]).toEqual([1, true, true, true]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("shotSpine, storyDynamics, and withinBucketContrasts guard clustering, mixed v1+v2, and compute exact pacing/BH-FDR", () => {
  expect(classifyHardCutMechanism("f1597→f1599")).toBe("unspecified");
  expect(classifyHardCutMechanism("broll_cutaway")).toBe("broll_cutaway");
  expect(classifyHardCutMechanism("jump_cut")).toBe("jump_cut_or_punch_in");
  expect(classifyContinuousBridgeMechanism("window fly-in")).toBe("pass_through_or_xray");
  expect(classifyContinuousBridgeMechanism("slow-mo impact")).toBe("time_remap_bridge");
  expect(classifyContinuousBridgeMechanism("camera settle")).toBe("staging_or_action_beat");

  const vids = Array.from({ length: 12 }, (_, i) =>
    makeRaw(`cl${i}`, i, { views: i < 6 ? 30_000_000 - i * 1_000_000 : 3_000_000 - i * 100_000 }),
  );
  const winTel = makeSampleV2Telemetry({
    rehook_timestamps_sec: [10, 18, 28],
    story_beats: [
      { role: "hook", start_sec: 0, end_sec: 4, pct_runtime: 10 },
      { role: "escalation", start_sec: 4, end_sec: 14, pct_runtime: 25 },
      { role: "escalation", start_sec: 14, end_sec: 26, pct_runtime: 30 },
      { role: "twist", start_sec: 26, end_sec: 34, pct_runtime: 20 },
      { role: "resolution", start_sec: 34, end_sec: 40, pct_runtime: 15 },
    ],
    boundary_counts: { hard_cut: 1, hidden_cut: 0, transition: 1, continuous: 2 },
    shot_scale_counts: { EW: 0, W: 2, M: 1, MCU: 1, CU: 1, ECU: 0, INSERT: 0 },
    camera_angle_counts: { aerial: 0, overhead: 0, high: 1, eye: 4, low: 0, ground: 0 },
  });
  const winMd = makeSampleDossier(winTel, [
    "| S01 | 00:00.000-00:04.000 (f0-f120) | Opening | W / eye | Hook `[Camera, Framing & Staging]` | High |",
    "| S02 | 00:04.000-00:14.000 (f120-f420) | Continuous [NO CUT] (push_in) | M / eye | Setup `[Camera, Framing & Staging]` | High |",
    "| S03 | 00:14.000-00:26.000 (f420-f780) | Transition (card_flip, f420-f426) | CU / eye | Explain `[Transitions & Continuity]` | High |",
    "| S04 | 00:26.000-00:34.000 (f780-f1020) | Continuous [NO CUT] (pull_back) | W / high | Twist `[Camera, Framing & Staging]` | High |",
    "| S05 | 00:34.000-00:40.000 (f1020-f1200) | Hard Cut | MCU / eye | Resolve `[Transitions & Continuity]` | High |",
  ]);
  const flopRows = Array.from(
    { length: 15 },
    (_, i) =>
      `| S${i + 1} | 00:${String(i).padStart(2, "0")}.000-00:${String(i + 1).padStart(2, "0")}.000 | ${i === 0 ? "Opening" : "Continuous [NO CUT] (push_in)"} | M / eye | Shot \`[Audio-Visual Sync & Soundscape]\` | High |`,
  );
  const flopBurstTel = makeSampleV2Telemetry({
    duration_sec: 15,
    rehook_timestamps_sec: [10],
    boundary_counts: { hard_cut: 0, hidden_cut: 0, transition: 0, continuous: 14 },
    transition_types: [],
    protagonist_format: "faceless_objects_diagrams",
    shot_scale_counts: { EW: 0, W: 0, M: 15, MCU: 0, CU: 0, ECU: 0, INSERT: 0 },
    camera_angle_counts: { aerial: 0, overhead: 0, high: 0, eye: 15, low: 0, ground: 0 },
  });
  const records: MinedRecord[] = [
    {
      ...makeRecord("cl0", "winner", 3, makeSampleTelemetry({ rehook_timestamps_sec: [10] })),
      dossierMarkdown: "### 1. Hook\nNone\n### 3. Macro Shot & Cut Spine\nNo table\n",
    },
    ...Array.from({ length: 5 }, (_, i) => ({
      ...makeRecord(`cl${i + 1}`, "winner", 3, winTel),
      dossierMarkdown: winMd,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      ...makeRecord(
        `cl${i + 6}`,
        "flop",
        0.3,
        makeSampleV2Telemetry({
          protagonist_format: "faceless_objects_diagrams",
          rehook_timestamps_sec: [12],
          boundary_counts: { hard_cut: 16, hidden_cut: 0, transition: 0, continuous: 0 },
          transition_types: [],
        }),
      ),
      dossierMarkdown: winMd,
    })),
    {
      ...makeRecord("cl11", "flop", 0.2, flopBurstTel),
      dossierMarkdown: makeSampleDossier(flopBurstTel, flopRows),
    },
  ];

  const stats = aggregateCorpus(makeCatalog(vids), records, 1);
  expect(stats.deepDna.shotSpine.parsedVideoCount).toBe(11);
  expect(
    stats.deepDna.withinBucketContrasts.some((c) => c.feature.startsWith("protagonist:")),
  ).toBe(false);
  expect(stats.deepDna.shotSpine.shotDurationEnvelope.byBeatRoleMedianSec.twist?.medianSec).toBe(8);
  expect(stats.deepDna.storyDynamics.rehookGeometry.overall.medianFirstRehookSec).toBe(10);
  expect(stats.deepDna.storyDynamics.stackedLoopSharePct.qValue).not.toBeNull();
  expect(stats.deepDna.shotSpine.scaleDynamics.wideAndTightSpanPct.overall).toBeGreaterThan(80);
  expect(
    stats.deepDna.shotSpine.dominantCraftMix.categories.find(
      (c) => c.category === "Audio-Visual Sync & Soundscape",
    )!.pValue,
  ).toBeGreaterThan(0.3);
});

test("gemini-api helpers validate enums, token floors, 1M auto-fps, SSE errors, and blank key fallback", () => {
  expect(toGeminiThinkingLevel("Extra High")).toBe("XHIGH");
  expect(() => toGeminiThinkingLevel("UltraTurbo")).toThrow(/unsupported Gemini thinking level/i);
  expect(toGeminiMediaResolution("Default")).toBe("MEDIA_RESOLUTION_UNSPECIFIED");
  expect(() => toGeminiMediaResolution("4K")).toThrow(/unsupported Gemini media resolution/i);
  expect(normalizeMediaLabel("unspecified")).toBe("Default");
  expect(expectedVideoTokensFloor(30, 24, "High", 12)).toBe(Math.floor(30 * 12 * 280 * 0.45));
  expect(expectedVideoTokensFloor(10, Number.NaN, "High")).toBe(0);
  const vTok = (ov: Partial<Parameters<typeof verifyGeminiApiVideoTokens>[0]>) =>
    verifyGeminiApiVideoTokens({
      durationSec: 30,
      fps: 24,
      media: "High",
      promptTokens: 205_000,
      videoTokens: 201_600,
      ...ov,
    });
  expect(vTok({})).toBeNull();
  expect(vTok({ promptTokens: 9_500, videoTokens: 2_100 })).toContain("silently downgraded");
  expect(
    vTok({
      durationSec: 10,
      fps: 10,
      media: "Low",
      expectAudio: true,
      hasModalityDetails: true,
      promptTokens: 5_500,
      videoTokens: null,
      audioTokens: 1_000,
    }),
  ).toContain("0 VIDEO tokens");
  expect(vTok({ expectAudio: true, hasModalityDetails: true, audioTokens: 0 })).toContain(
    "0 AUDIO tokens",
  );
  expect(
    estimateUnifiedVideoTokens({ durationSec: 15_000, fps: 1, media: "High" }).suggestedFps,
  ).toBeNull();
  expect(
    resolveMiningFps({ requestedFps: 24, durationSec: 200, media: "High", autoFps: true })
      .autoScaled,
  ).toBe(true);
  expect(
    resolveMiningFps({ requestedFps: 1, durationSec: 15_000, media: "High", autoFps: true }).ok,
  ).toBe(false);
  expect(() =>
    parseGeminiSseStream(
      `data: ${JSON.stringify({ error: { code: 503, status: "UNAVAILABLE", message: "overloaded" } })}\n\n`,
    ),
  ).toThrow(/\(HTTP 503 UNAVAILABLE\): overloaded/);

  const [prevG, prevGoog] = [process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY];
  const emptyPool = mkdtempSync(join(tmpdir(), "cdna-blank-pool-"));
  try {
    process.env.GEMINI_API_KEY = "   ";
    process.env.GOOGLE_API_KEY = "fallback-google-key";
    expect(resolveGeminiApiKey(undefined, { keyPoolDir: emptyPool })).toBe("fallback-google-key");
    delete process.env.GOOGLE_API_KEY;
    expect(() => resolveGeminiApiKey(undefined, { keyPoolDir: emptyPool })).toThrow(
      /no usable API key/i,
    );
  } finally {
    if (prevG === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevG;
    if (prevGoog === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = prevGoog;
    rmSync(emptyPool, { recursive: true, force: true });
  }
});

const gPayload = (
  text: string,
  promptTokenCount = 270_000,
  videoTok = 268_800,
  audioTok?: number,
) => ({
  candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }],
  usageMetadata: {
    promptTokenCount,
    promptTokensDetails: [
      { modality: "VIDEO", tokenCount: videoTok },
      ...(audioTok === undefined ? [] : [{ modality: "AUDIO", tokenCount: audioTok }]),
    ],
  },
});
const sseResp = (payload: unknown) =>
  new Response(`data: ${JSON.stringify(payload)}\n\n`, { status: 200 });
const gErr = (
  status: number,
  statusName: string,
  message: string,
  extra: Record<string, unknown> = {},
) => Response.json({ error: { status: statusName, message, ...extra } }, { status });
const mkPool = (
  base: string,
  name: string,
  keys: Array<{ label: string; value: string }>,
  state?: Record<string, unknown>,
) => {
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  writeJsonAtomic(join(dir, "config.json"), { keys });
  if (state) writeJsonAtomic(join(dir, "state.json"), state);
  return dir;
};

test("runGeminiApiVideo handles 24fps/AGENTIC/2-video payloads, retries 503 without re-upload, and deletes remote files on every error", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cdna-gapi-core-"));
  const [mp4A, mp4B] = [join(tmp, "a.mp4"), join(tmp, "b.mp4")];
  writeFileSync(mp4A, "aaaa");
  writeFileSync(mp4B, "bbbb");
  try {
    let uploads = 0;
    let genCalls = 0;
    let deleted = false;
    let seenKeyInUrl = false;
    const retryRes = await runGeminiApiVideo(
      gapiReq({
        videoPath: mp4A,
        expectAudio: true,
        systemPrompt: "SYS",
        userPrompt: "describe",
        model: "models/gemini-4-hydrogen",
        thinking: "Extra High",
        apiKey: "secret-k",
        retryBaseMs: 1,
        fetchImpl: makeGeminiMockFetch({
          onUploadInit: (u) => {
            uploads++;
            if (u.includes("secret-k")) seenKeyInUrl = true;
            return undefined;
          },
          onGenerate: () =>
            ++genCalls === 1
              ? gErr(503, "UNAVAILABLE", "busy")
              : Response.json({
                  candidates: [
                    {
                      finishReason: "STOP",
                      content: { parts: [{ text: "thought", thought: true }, { text: "ok" }] },
                    },
                  ],
                  usageMetadata: {
                    promptTokenCount: 13_334,
                    candidatesTokenCount: 12,
                    promptTokensDetails: [{ modality: "VIDEO", tokenCount: 13_172 }],
                  },
                }),
          onDelete: () => {
            deleted = true;
          },
        }),
      }),
    );
    expect([retryRes.markdown, seenKeyInUrl, uploads, genCalls, deleted]).toEqual([
      "ok",
      false,
      1,
      2,
      true,
    ]);

    let agenticPart: Record<string, unknown> = {};
    await runGeminiApiVideo(
      gapiReq({
        videoPaths: [mp4A],
        durationSec: 600,
        expectAudio: false,
        mediaProcessing: "AGENTIC",
        systemPrompt: "SYS",
        userPrompt: "LONG",
        apiKey: "k",
        stream: true,
        fetchImpl: makeGeminiMockFetch({
          onGenerate: (_u, body) => {
            agenticPart = (body.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0]!
              .parts[0]!;
            return sseResp(gPayload("agentic ok", 18_000, 15_000));
          },
        }),
      }),
    );
    expect([agenticPart.mediaProcessing, agenticPart.videoMetadata]).toEqual([
      "AGENTIC",
      undefined,
    ]);

    await expect(
      runGeminiApiVideo(
        gapiReq({
          videoPath: mp4A,
          apiKey: "k",
          fetchImpl: makeGeminiMockFetch({
            onUploadInit: () =>
              new Response("", {
                status: 200,
                headers: { "x-goog-upload-url": "https://evil.example/u" },
              }),
          }),
        }),
      ),
    ).rejects.toThrow(/https googleapis x-goog-upload-url/i);
    await expect(
      runGeminiApiVideo(
        gapiReq({
          videoPath: mp4A,
          apiKey: "k",
          fetchImpl: makeGeminiMockFetch({ fileName: "../evil/path" }),
        }),
      ),
    ).rejects.toThrow("incomplete or invalid file metadata");

    const errCases: Array<{
      label: string;
      fileState?: "FAILED";
      sse?: boolean;
      genResp?: Response;
      twoVideos?: boolean;
      expectErr: RegExp;
    }> = [
      { label: "poll-failed", fileState: "FAILED", expectErr: /processing failed/i },
      {
        label: "blocked",
        genResp: Response.json({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }),
        expectErr: /PROHIBITED_CONTENT/i,
      },
      {
        label: "dropped-sse",
        sse: true,
        genResp: sseResp({ candidates: [{ content: { parts: [{ text: "half" }] } }] }),
        expectErr: /missing_stream_terminator/,
      },
      {
        label: "2vid-floor",
        twoVideos: true,
        genResp: Response.json(gPayload("ok", 51_000, 50_000)),
        expectErr: /expected ~134,400 tokens/,
      },
    ];
    for (const c of errCases) {
      let didDelete = false;
      await expect(
        runGeminiApiVideo(
          gapiReq({
            videoPaths: c.twoVideos ? [mp4A, mp4B] : [mp4A],
            videoDurationsSec: c.twoVideos ? [30, 30] : [2],
            durationSec: c.twoVideos ? 60 : 2,
            startOffsetSec: c.twoVideos ? 2 : undefined,
            endOffsetSec: c.twoVideos ? 12 : undefined,
            expectAudio: false,
            systemPrompt: "SYS",
            userPrompt: c.label,
            stream: Boolean(c.sse),
            apiKey: "k",
            fetchImpl: makeGeminiMockFetch({
              fileState: c.fileState,
              fileError: c.fileState ? "bad codec" : undefined,
              onGenerate: () => c.genResp!,
              onDelete: () => {
                didDelete = true;
              },
            }),
          }),
        ),
      ).rejects.toThrow(c.expectErr);
      expect(didDelete, c.label).toBe(true);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("gemini-api key pool rotates/redacts/persists state, stops on persistent overload, fails fast on 400/404, and cleans up on deadline", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cdna-pool-"));
  const mp4 = join(tmp, "clip.mp4");
  writeFileSync(mp4, "fake-mp4");
  const [k403, k400, k429, k503, kOk] = ["dead403", "dead400", "rate429", "busy503", "goodkey"].map(
    (s, i) => `AIzaSy-${s}-00000000000000000000000${i + 1}`,
  ) as [string, string, string, string, string];
  const poolDir = mkPool(
    tmp,
    "gmn",
    [
      { label: "k-403", value: k403 },
      { label: "k-400", value: k400 },
      { label: "k-429", value: k429 },
      { label: "k-503", value: k503 },
      { label: "k-ok", value: kOk },
    ],
    { cursor: 0, dead: {}, until: {}, stats: { "acct-prev": { ok: 4, fail: 0 } } },
  );
  const [prevGmn, prevEnv] = [process.env.GMN_CONFIG_DIR, process.env.GEMINI_API_KEY];
  try {
    process.env.GMN_CONFIG_DIR = poolDir;
    process.env.GEMINI_API_KEY = "env-ignored-when-pool-has-keys";
    expect(resolveGeminiApiKey()).toBe(k403);

    const deletedByKey: string[] = [];
    const res = await runGeminiApiVideo(
      gapiReq({
        videoPath: mp4,
        stream: true,
        fetchImpl: makeGeminiMockFetch({
          onUploadInit: (_u, h) => {
            const k = h["x-goog-api-key"] ?? "";
            if (k === k403) return gErr(403, "PERMISSION_DENIED", "revoked");
            if (k === k400)
              return gErr(400, "INVALID_ARGUMENT", `bad ${k400}`, {
                details: [{ reason: "API_KEY_INVALID" }],
              });
            return undefined;
          },
          onGenerate: (_u, _b, h) => {
            const k = h["x-goog-api-key"] ?? "";
            if (k === k429)
              return gErr(429, "RESOURCE_EXHAUSTED", "limit", { details: [{ retryDelay: "42s" }] });
            if (k === k503)
              return sseResp({ error: { code: 503, status: "UNAVAILABLE", message: "busy" } });
            const cur = JSON.parse(readFileSync(join(poolDir, "state.json"), "utf8"));
            cur.stats["external-peer"] = { ok: 7, fail: 0 };
            writeJsonAtomic(join(poolDir, "state.json"), cur);
            return sseResp(gPayload("survived", 14_000, 13_440));
          },
          onDelete: (_u, h) => deletedByKey.push(h["x-goog-api-key"] ?? ""),
        }),
      }),
    );
    const st = JSON.parse(readFileSync(join(poolDir, "state.json"), "utf8"));
    expect([
      res.keyLabel,
      deletedByKey,
      st.dead["k-403"]?.reason.includes(k403),
      Boolean(st.dead["k-400"]),
      st.until["k-429"] > Date.now() + 20_000,
      st.stats["external-peer"].ok,
    ]).toEqual(["k-ok", [k429, k503, kOk], false, true, true, 7]);

    const seen400: string[] = [];
    await expect(
      runGeminiApiVideo(
        gapiReq({
          videoPath: mp4,
          keyPoolDir: poolDir,
          fetchImpl: makeGeminiMockFetch({
            onUploadInit: (_u, h) => {
              seen400.push(h["x-goog-api-key"] ?? "");
              return undefined;
            },
            onGenerate: () => gErr(400, "INVALID_ARGUMENT", "too large"),
          }),
        }),
      ),
    ).rejects.toThrow(/INVALID_ARGUMENT/);
    expect(seen400).toHaveLength(1);

    const mixedDir = mkPool(tmp, "mixed", [
      { label: "m-403", value: k403 },
      { label: "m-503", value: k503 },
    ]);
    let mixedErr = "";
    try {
      await runGeminiApiVideo(
        gapiReq({
          videoPath: mp4,
          keyPoolDir: mixedDir,
          rounds: 1,
          fetchImpl: makeGeminiMockFetch({
            onGenerate: (_u, _b, h) =>
              (h["x-goog-api-key"] ?? "") === k403
                ? gErr(403, "PERMISSION_DENIED", "revoked")
                : gErr(503, "UNAVAILABLE", "high demand"),
          }),
        }),
      );
    } catch (e) {
      mixedErr = (e as Error).message;
    }
    expect([mixedErr.length > 0, classifyHaltReason(mixedErr)]).toEqual([true, "none"]);

    const overloadDir = mkPool(
      tmp,
      "overload",
      Array.from({ length: 9 }, (_, i) => ({ label: `p-${i}`, value: `test-key-${i}` })),
    );
    let overReqs = 0;
    let overDel = 0;
    await expect(
      runGeminiApiVideo(
        gapiReq({
          videoPath: mp4,
          keyPoolDir: overloadDir,
          fetchImpl: makeGeminiMockFetch({
            onGenerate: () => (overReqs++, gErr(503, "UNAVAILABLE", "overloaded", { code: 503 })),
            onDelete: () => overDel++,
          }),
        }),
      ),
    ).rejects.toThrow(/Gemini API unavailable.*5/i);
    expect([overReqs, overDel]).toEqual([5, 5]);

    let deadlineDeleted = false;
    await expect(
      runGeminiApiVideo(
        gapiReq({
          videoPath: mp4,
          keyPoolDir: overloadDir,
          deadlineMs: 120,
          fetchImpl: async (url, init) => {
            if (init?.method === "DELETE") {
              deadlineDeleted = !init.signal?.aborted;
              return new Response("{}");
            }
            if (url.endsWith("/upload/v1beta/files"))
              return new Response("", {
                headers: {
                  "x-goog-upload-url": "https://generativelanguage.googleapis.com/upload/dl",
                },
              });
            if (url.endsWith("/upload/dl"))
              return Response.json({
                file: { name: "files/dl", uri: "https://example/dl", state: "ACTIVE" },
              });
            return new Promise<never>((_r, reject) =>
              init?.signal?.aborted
                ? reject(init.signal.reason ?? new Error("aborted"))
                : init?.signal?.addEventListener(
                    "abort",
                    () => reject(init.signal?.reason ?? new Error("aborted")),
                    { once: true },
                  ),
            );
          },
        }),
      ),
    ).rejects.toThrow(/deadline/);
    expect(deadlineDeleted).toBe(true);
  } finally {
    if (prevGmn === undefined) delete process.env.GMN_CONFIG_DIR;
    else process.env.GMN_CONFIG_DIR = prevGmn;
    if (prevEnv === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnv;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("executeAskAttempt prevents cross-video corruption across orphan drains, post-run timeouts, and terminal aborts", async () => {
  expect(extractChatUrl("open https://aistudio.google.com/prompts/new_chat")).toBeNull();
  expect(extractChatUrl("url: https://aistudio.google.com/prompts/1AbCdEfGhIj")).toBe(
    "https://aistudio.google.com/prompts/1AbCdEfGhIj",
  );
  expect(
    isTabBusyGenerating("✗ [4/15] open new chat: the tab is still generating in a saved chat"),
  ).toBe(true);
  expect(didSubmitCurrentVideo("→ [8/15] attach file failed")).toBe(false);
  expect(didSubmitCurrentVideo("✓ [11/15] run: 120ms\n→ [12/15] wait for answer")).toBe(true);
  expect(isTerminalRunAbort("stopped after Thoughts with no answer text")).toBe(true);
  expect(isTerminalRunAbort("video sampling silently downgraded by AI Studio")).toBe(true);

  const ok = (stderr: string) => ({ status: 0, stdout: "", stderr, timedOut: false });
  const fail = (stderr: string, timedOut = false) => ({ status: 1, stdout: "", stderr, timedOut });
  const noCall = (msg: string) => async () => {
    throw new Error(msg);
  };
  const runAtt = (
    st: { submittedOnTab: boolean; chatUrl: string | null },
    runNew: () => Promise<ReturnType<typeof ok>>,
    ov: Partial<Parameters<typeof executeAskAttempt>[1]> = {},
  ) =>
    executeAskAttempt(st, {
      runNew,
      runCollect: async () => ok(""),
      drainOrphan: async () => ok(""),
      hasOutput: () => false,
      ...ov,
    });

  let [runNewCount, drainCount, wroteOut] = [0, 0, false];
  const orphanState = {
    submittedOnTab: false,
    chatUrl: "https://aistudio.google.com/prompts/OLD_999" as string | null,
  };
  const rOrphan = await runAtt(
    orphanState,
    async () =>
      ++runNewCount === 1
        ? fail(
            "✗ [4/15] open new chat: the tab is still generating in https://aistudio.google.com/prompts/OLD_999",
          )
        : ((wroteOut = true),
          ok("✓ [15/15] done https://aistudio.google.com/prompts/NEW_VIDEO_URL_123")),
    {
      runCollect: noCall("should not collect"),
      drainOrphan: async () => (drainCount++, ok("drained")),
      hasOutput: () => wroteOut,
    },
  );
  expect([rOrphan.ok, drainCount, orphanState.chatUrl]).toEqual([
    true,
    1,
    "https://aistudio.google.com/prompts/NEW_VIDEO_URL_123",
  ]);

  const postRunState = { submittedOnTab: false, chatUrl: null as string | null };
  expect(
    (
      await runAtt(postRunState, async () =>
        fail("✓ [11/15] run: 90ms\n→ [12/15] wait for answer", true),
      )
    ).ok,
  ).toBe(false);
  expect(postRunState.submittedOnTab).toBe(true);
  expect(
    (
      await runAtt(postRunState, noCall("attempt 2 must collect"), {
        runCollect: async () => ok("✓ saved https://aistudio.google.com/prompts/RECOVERED_777"),
        hasOutput: () => true,
      })
    ).ok,
  ).toBe(true);
  expect(postRunState.submittedOnTab).toBe(false);

  const abortState = { submittedOnTab: false, chatUrl: null as string | null };
  await runAtt(
    abortState,
    async () =>
      fail("✗ [12/15] wait for answer failed: stopped after Thoughts with no answer text"),
    {
      runCollect: noCall("terminal abort must not trigger runCollect"),
    },
  );
  expect(abortState.submittedOnTab).toBe(false);

  let [restartNewCalls, restartOut] = [0, false];
  const restartState = {
    submittedOnTab: true,
    chatUrl: "https://aistudio.google.com/prompts/LOST_URL_123" as string | null,
  };
  const restartRes = await runAtt(
    restartState,
    async () => (
      restartNewCalls++,
      (restartOut = true),
      ok("✓ saved https://aistudio.google.com/prompts/RECOVERED_999")
    ),
    {
      runCollect: async () =>
        fail(
          "✗ [4/7] open chat failed: the open tab holds no AI Studio chat (at https://aistudio.google.com/library)",
        ),
      hasOutput: () => restartOut,
    },
  );
  const args = buildAskNewArgs({
    tcMp4: "/tmp/clip_tc.mp4",
    userPrompt: "Analyze",
    tab: "cdna1",
    model: "gemini-4-hydrogen",
    thinking: "Extra High",
    media: "unspecified",
    fps: 24,
    systemFile: "/tmp/sys.md",
    outMd: "/tmp/out.md",
    minInTokens: 0,
  });
  expect(restartRes.ok).toBe(true);
  expect(restartNewCalls).toBe(1);
  expect(restartState.chatUrl).toBe("https://aistudio.google.com/prompts/RECOVERED_999");
  expect(args[args.indexOf("--media") + 1]).toBe("Default");
  expect(args.includes("--min-in-tokens")).toBe(false);
});

test("runMine handles retries, schema upgrades, quota/auth/AUDIO_UNAVAILABLE halts, parallel distinct keys, and thumbnail fallback", async () => {
  expect(isQuotaError("video_429 failed")).toBe(false);
  expect(isQuotaError("HTTP 429 RESOURCE_EXHAUSTED")).toBe(true);
  expect(isBotOrRateBlock("HTTP 403 PERMISSION_DENIED")).toBe(true);
  expect(isMediaDowngradeError("incomplete media input: AUDIO_UNAVAILABLE")).toBe(true);
  expect(classifyHaltReason("video sampling silently downgraded by AI Studio")).toBe(
    "media_downgrade",
  );
  expect(
    formatMineOutcome("ch", {
      done: 0,
      failed: 0,
      quotaHalted: true,
      haltReason: "quota",
      processed: [],
    }).exitCode,
  ).toBe(1);
  expect(
    formatMineOutcome("ch", {
      done: 1,
      failed: 0,
      quotaHalted: true,
      haltReason: "quota",
      processed: ["a"],
    }).exitCode,
  ).toBe(0);

  const tmp = mkdtempSync(join(tmpdir(), "cdna-mine-state-"));
  try {
    const raw = ["a1", "a2", "a3", "a4"].map((id, i) =>
      makeRaw(id, 10 - i, {
        views: (i + 1) * 5_000_000,
        durationSec: 55,
        uploadDate: `2026080${i + 1}`,
      }),
    );
    const catalog = makeCatalog(raw);
    const mkCorpus = (name: string, catOverride: CatalogFile = catalog) => {
      const dir = join(tmp, name);
      mkdirSync(dir, { recursive: true });
      writeJsonAtomic(join(dir, "catalog.json"), catOverride);
      return dir;
    };
    writeJsonAtomic(join(tmp, "catalog.json"), catalog);
    writeJsonAtomic(join(tmp, "queue.json"), { queue: ["a1", "a1", "a2"] });
    const ck = loadCheckpoint(tmp, "demo-ch");
    expect(selectMineTargets(catalog, ck, tmp, { limit: 10 })).toEqual(["a1", "a2"]);
    expect(selectMineTargets(catalog, ck, tmp, { ids: ["a1", "a1", "a2"], limit: 10 })).toEqual([
      "a1",
      "a2",
    ]);

    writeJsonAtomic(join(tmp, "videos", "a1", "telemetry.json"), makeSampleTelemetry());
    writeFileSync(
      join(tmp, "videos", "a1", "dossier.md"),
      makeSampleDossier(makeSampleTelemetry()),
      "utf8",
    );
    ck.entries.a1 = {
      status: "done",
      updatedAt: "2026-11-22T00:00:00Z",
      chatUrl: null,
      attempts: 1,
    };
    saveCheckpoint(tmp, ck, catalog);

    const res = await runMine(
      mineReq("demo-ch", tmp, {
        minSchema: 2,
        ids: ["a1", "a3", "a4"],
        runVideo: async (vid, _t, attempt) => {
          if (vid.id === "a1")
            return { ok: true, markdown: makeSampleDossier(makeSampleTelemetry()) };
          if (vid.id === "a3")
            return attempt === 1
              ? { ok: true, markdown: "### 1. Truncated" }
              : {
                  ok: true,
                  markdown: makeSampleDossier(makeSampleV3Telemetry()),
                  hasAudioStream: false,
                };
          return { ok: false, error: "AI Studio daily limit reached" };
        },
      }),
    );
    expect([res.quotaHalted, res.haltReason, res.done, res.failed]).toEqual([true, "quota", 1, 1]);
    const ckAfter = loadCheckpoint(tmp, "demo-ch");
    expect(ckAfter.entries.a1?.status).toBe("done");
    expect(shouldRecordFailure(ckAfter.entries.a1, join(tmp, "videos", "a1"), false)).toBe(false);
    expect(existsSync(join(tmp, "videos", "a3", "raw-failed-a1.md"))).toBe(false);
    expect(
      JSON.parse(readFileSync(join(tmp, "videos", "a3", "meta.json"), "utf8")).hasAudioStream,
    ).toBe(false);

    let upAttempts = 0;
    const upRes = await runMine(
      mineReq("up", mkCorpus("upgrade", makeCatalog(raw.slice(0, 1))), {
        limit: 1,
        minSchema: 2,
        upgradeBelow: 3,
        runVideo: async (_v, _t, attempt) => (
          (upAttempts = attempt),
          {
            ok: true,
            markdown: makeSampleDossier(
              attempt === 1 ? makeSampleV2Telemetry() : makeSampleV3Telemetry(),
            ),
          }
        ),
      }),
    );
    expect([upAttempts, upRes.done]).toEqual([2, 1]);

    const seenConsec: string[] = [];
    const consecRes = await runMine(
      mineReq("consec", mkCorpus("consec"), {
        ids: ["a1", "a2", "a3"],
        runVideo: async (vid) => (
          seenConsec.push(vid.id),
          { ok: true, markdown: "INPUT_INCOMPLETE: AUDIO_UNAVAILABLE", hasAudioStream: true }
        ),
      }),
    );
    expect([consecRes.quotaHalted, consecRes.haltReason, seenConsec]).toEqual([
      true,
      "media_downgrade",
      ["a1", "a1", "a2", "a2"],
    ]);

    let releaseGood!: () => void;
    const goodWait = new Promise<void>((r) => (releaseGood = r));
    const parAudRes = await runMine(
      mineReq("par-aud", mkCorpus("par-aud", makeCatalog(raw.slice(0, 2))), {
        limit: 2,
        tabs: 2,
        ids: ["a1", "a2"],
        runVideo: async (vid) =>
          vid.id === "a1"
            ? (releaseGood(),
              { ok: true, markdown: "INPUT_INCOMPLETE: AUDIO_UNAVAILABLE", hasAudioStream: true })
            : (await goodWait,
              {
                ok: true,
                markdown: makeSampleDossier(makeSampleV3Telemetry()),
                hasAudioStream: true,
              }),
      }),
    );
    expect([parAudRes.done, parAudRes.failed, parAudRes.quotaHalted]).toEqual([1, 1, false]);

    const mp4 = join(tmp, "sample.mp4");
    writeFileSync(mp4, "fake-mp4");
    const poolDir = mkPool(tmp, "gmn", [
      { label: "par-a", value: "AIzaSy-par-a-000000000000000000001" },
      { label: "par-b", value: "AIzaSy-par-b-000000000000000000002" },
    ]);
    const startedKeys: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const prepMock = async () => ({
      tcMp4: mp4,
      hasAudioStream: true,
      durationSec: 40,
      sourceFps: 30,
    });
    const parRes = await runMine(
      mineReq("par", mkCorpus("par", makeCatalog(raw.slice(0, 2))), {
        limit: 2,
        tabs: 2,
        backend: "gemini-api",
        keyPoolDir: poolDir,
        prepareMedia: prepMock,
        fetchImpl: makeGeminiMockFetch({
          onUploadInit: (_u, h) => {
            startedKeys.push(h["x-goog-api-key"] ?? "");
            if (startedKeys.length === 2) release();
            return undefined;
          },
          onGenerate: async () => (
            await gate,
            Response.json(
              gPayload(makeSampleDossier(makeSampleV3Telemetry()), 270_000, 268_800, 1000),
            )
          ),
        }),
      }),
    );
    expect([parRes.done, new Set(startedKeys).size]).toEqual([2, 2]);

    const coolDir = mkCorpus("cool", makeCatalog(raw.slice(0, 1)));
    const setPool = (dead: Record<string, unknown>, until: Record<string, number>) =>
      writeJsonAtomic(join(poolDir, "state.json"), { cursor: 0, dead, until, stats: {} });
    setPool({}, { "par-a": Date.now() + 60_000, "par-b": Date.now() + 60_000 });
    expect(
      (
        await runMine(
          mineReq("cool", coolDir, {
            limit: 1,
            backend: "gemini-api",
            keyPoolDir: poolDir,
            prepareMedia: prepMock,
            fetchImpl: async () => new Response("err", { status: 500 }),
          }),
        )
      ).haltReason,
    ).toBe("quota");

    setPool(
      {
        "par-a": { reason: "403", at: "2026-11-25T00:00:00Z" },
        "par-b": { reason: "403", at: "2026-11-25T00:00:00Z" },
      },
      {},
    );
    let prepCalled = 0;
    await expect(
      runMine(
        mineReq("dead", coolDir, {
          limit: 1,
          backend: "gemini-api",
          keyPoolDir: poolDir,
          prepareMedia: async () => (prepCalled++, prepMock()),
        }),
      ),
    ).rejects.toThrow(/all keys.*disabled/i);
    expect(prepCalled).toBe(0);

    const savedThumb = await downloadThumbnailWithFallback(
      ["https://i.ytimg.com/vi/abc/maxresdefault.jpg", "https://i.ytimg.com/vi/abc/sddefault.jpg"],
      join(tmp, "thumb"),
      async (input) =>
        String(input).endsWith("maxresdefault.jpg")
          ? new Response("404", { status: 404 })
          : new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
              status: 200,
              headers: { "content-type": "image/jpeg" },
            }),
    );
    expect([savedThumb, existsSync(savedThumb!)]).toEqual([join(tmp, "thumb.jpg"), true]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("burnTimecode720, parseAudioLoudnessStderr, and probeAudioBackfill preserve FPS, stereo AAC, and loudness invariants", async () => {
  expect(parseAudioLoudnessStderr("[Parsed_ebur128_0 @ 0x1] t: 0.1 I: -70.0 LUFS\n")).toBeNull();
  const parsed = parseAudioLoudnessStderr(
    [
      ...Array.from(
        { length: 8 },
        () => "[Parsed_ebur128_0 @ 0x1] t: 5.0 M: -15.0 S: -15.0 I: -15.0 LUFS",
      ),
      "[Parsed_ebur128_0 @ 0x1] t: 10.1 M: -30.0 S: -17.0 I: -15.5 LUFS",
      "[Parsed_ebur128_0 @ 0x1] t: 10.2 M: -30.0 S: -17.0 I: -15.5 LUFS",
      "[Parsed_ebur128_0 @ 0x1] t: 25.0 M: -11.0 S: -12.0 I: -14.2 LUFS",
      "[silencedetect @ 0x2] silence_duration: 0.25",
      "Summary:\n  Integrated loudness:\n    I: -14.2 LUFS\n  Loudness range:\n    LRA: 4.5 LU\n  True peak:\n    Peak: -1.1 dBFS",
    ].join("\n"),
    30,
  )!;
  expect([
    parsed.maxShortTermLufs,
    parsed.plrDb,
    parsed.relativeDropCount,
    parsed.isSilentTrack,
  ]).toEqual([-12, 13.1, 1, false]);

  const tmp = mkdtempSync(join(tmpdir(), "cdna-burn-"));
  try {
    const src30 = join(tmp, "src30.mp4");
    const out720 = join(tmp, "out720.mp4");
    const src6 = join(tmp, "src6.mp4");
    const out6 = join(tmp, "out6.mp4");
    const runFfmpeg = (cmdArgs: string[]) =>
      expect(
        spawnSync("ffmpeg", ["-v", "error", "-y", ...cmdArgs], { windowsHide: true }).status,
      ).toBe(0);

    runFfmpeg([
      ..."-f lavfi -i color=c=blue:s=1080x1920:r=30:d=0.4 -f lavfi -i sine=frequency=440:sample_rate=44100:duration=0.4".split(
        " ",
      ),
      ..."-c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac".split(" "),
      src30,
    ]);
    const res720 = await burnTimecode720(src30, out720);
    expect([
      res720.hasAudioStream,
      res720.audioMetrics !== null,
      readdirSync(tmp).filter((f) => f.includes(".tmp.")),
    ]).toEqual([true, true, []]);

    runFfmpeg(
      [
        "-f lavfi -i color=c=green:s=320x180:r=6:d=0.4 -c:v libx264 -preset ultrafast -pix_fmt yuv420p".split(
          " ",
        ),
        src6,
      ].flat(),
    );
    const noUpsample = await burnTimecode720(src6, out6, { macroOutputFps: 24 });
    expect([noUpsample.hasAudioStream, noUpsample.hasFrameCounter]).toEqual([false, true]);
    expect(noUpsample.encodedFps).toBeCloseTo(noUpsample.sourceFps!, 1);

    writeJsonAtomic(join(tmp, "catalog.json"), makeCatalog([makeRaw("bf1", 0)]));
    const vd = join(tmp, "videos", "bf1");
    mkdirSync(vd, { recursive: true });
    writeJsonAtomic(
      join(vd, "meta.json"),
      makeRecord("bf1", "winner", 2, makeSampleV2Telemetry()).meta,
    );
    const probeRun = (audioMetrics: AudioLoudnessMetrics | null) =>
      probeAudioBackfill({
        channel: "bf",
        corpusDir: tmp,
        limit: 5,
        probeVideo: async () => ({
          durationSec: 40,
          hasAudioStream: true,
          sourceWidth: 1080,
          sourceHeight: 1920,
          sourceFps: 30,
          audioMetrics,
        }),
      });
    expect([
      (await probeRun(null)).failed,
      (await probeRun(parsed)).probed,
      (await probeRun(parsed)).probed,
    ]).toEqual([1, 1, 0]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);

test("cli.ts and gemini-api.ts reject invalid flags, path traversal, and unreadable media with exit 2 / 1", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cdna-cli-guards-"));
  try {
    const fakeMp4 = join(tmp, "fake.mp4");
    writeFileSync(fakeMp4, "not-mp4");
    const badCases: Array<[string, string[], number]> = [
      [CLI_PATH, ["bogus"], 2],
      [CLI_PATH, ["collect", "--channel", "demo", "--url", "--exec=evil"], 2],
      [
        CLI_PATH,
        [
          "collect",
          "--channel",
          "demo",
          "--url",
          "https://youtube.com/@demo/videos",
          "--min-duration",
          "300",
          "--max-duration",
          "60",
        ],
        2,
      ],
      [CLI_PATH, ["mine", "--channel", "demo", "--ids", "../escape"], 2],
      [CLI_PATH, ["mine", "--channel", "demo", "--limit", "1e1"], 2],
      [CLI_PATH, ["validate", tmp], 2],
      [
        GAPI_CLI_PATH,
        ["--video", fakeMp4, "--processing", "AGENTIC", "--fps", "24", "--prompt", "hi"],
        2,
      ],
      [GAPI_CLI_PATH, ["--video", fakeMp4, "--prompt", "hi"], 1],
    ];
    const results = await Promise.all(
      badCases.map(async ([script, args, code]) => ({
        label: args.join(" "),
        code,
        actual: await Bun.spawn(["bun", script, ...args], { stdout: "ignore", stderr: "ignore" })
          .exited,
      })),
    );
    for (const r of results) expect(r.actual, r.label).toBe(r.code);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);

test("cli validate, aggregate --min-schema, and status staleness detection work end-to-end", () => {
  const tmp = mkdtempSync(join(tmpdir(), "cdna-cli-e2e-"));
  const runCli = (args: string[]) => spawnSync("bun", [CLI_PATH, ...args], { encoding: "utf8" });
  try {
    const lowFpsDossier = join(tmp, "low.md");
    writeFileSync(
      lowFpsDossier,
      makeSampleDossier(
        makeSampleV3Telemetry({
          opening_shot_sec: 15,
          boundary_counts: { hard_cut: 0, hidden_cut: 0, transition: 0, continuous: 2 },
          transition_types: [],
          shot_scale_counts: { EW: 0, W: 1, M: 1, MCU: 0, CU: 1, ECU: 0, INSERT: 0 },
          camera_angle_counts: { eye: 3, high: 0, low: 0, overhead: 0, ground: 0, aerial: 0 },
        }),
        [
          "| S01 | 00:00.000-00:15.000 (f0-f60) | Opening | W / eye | Open `[Camera, Framing & Staging]` | Med |",
          "| S02 | 00:15.000-00:30.000 (f60-f120) | Continuous [NO CUT] (pan f60->f80) | M / eye | Pan `[Camera, Framing & Staging]` | Med |",
          "| S03 | 00:30.000-00:40.000 (f120-f160) | Continuous [NO CUT] (push f120->f145) | CU / eye | Push `[Camera, Framing & Staging]` | High |",
        ],
      ),
      "utf8",
    );
    expect(runCli(["validate", lowFpsDossier]).status).toBe(1);
    expect(runCli(["validate", lowFpsDossier, "--fps", "4"]).status).toBe(0);
    writeJsonAtomic(join(tmp, "meta.json"), { fps: 24, sourceFps: 4, hasAudioStream: true });
    expect(runCli(["validate", lowFpsDossier]).status).toBe(0);

    const corpus = join(tmp, "corpus");
    mkdirSync(corpus, { recursive: true });
    const cat = makeCatalog([makeRaw("v3a", 0), makeRaw("v2b", 1)]);
    writeJsonAtomic(join(corpus, "catalog.json"), cat);
    const ck = loadCheckpoint(corpus, "demo");
    for (const [id, tel] of [
      ["v3a", makeSampleV3Telemetry()],
      ["v2b", makeSampleV2Telemetry()],
    ] as const) {
      const vd = join(corpus, "videos", id);
      mkdirSync(vd, { recursive: true });
      writeJsonAtomic(join(vd, "telemetry.json"), tel);
      writeJsonAtomic(join(vd, "meta.json"), makeRecord(id, "winner", 2, tel).meta);
      ck.entries[id] = {
        status: "done",
        updatedAt: "2026-11-24T00:00:00Z",
        chatUrl: null,
        attempts: 1,
      };
    }
    saveCheckpoint(corpus, ck, cat);

    expect(
      runCli(["aggregate", "--channel", "demo", "--corpus", corpus, "--min-schema", "3"]).status,
    ).toBe(0);
    expect(JSON.parse(readFileSync(join(corpus, "stats.json"), "utf8")).deepDna.minedCount).toBe(1);
    expect(runCli(["status", "--channel", "demo", "--corpus", corpus]).stdout).not.toContain(
      "stale",
    );

    writeJsonAtomic(join(corpus, "videos", "v3a", "meta.json"), {
      ...makeRecord("v3a", "winner", 2, makeSampleV3Telemetry()).meta,
      audioMetrics: {
        integratedLufs: -14,
        loudnessRangeLu: 5,
        truePeakDbtp: -1,
        maxShortTermLufs: -12,
        silenceCount: 0,
        totalSilenceSec: 0,
        isSilentTrack: false,
      },
    });
    expect(runCli(["status", "--channel", "demo", "--corpus", corpus]).stdout).toContain(
      "stale: run aggregate",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);
