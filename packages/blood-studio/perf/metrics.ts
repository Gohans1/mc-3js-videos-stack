export interface MetricDef {
  match: RegExp;
  unit: string;
  better: "lower" | "higher" | "info";
  text: string;
}

export const METRIC_DEFS: MetricDef[] = [
  {
    match: /^load\.(cold|warm)\.fcpMs$/,
    unit: "ms",
    better: "lower",
    text: "Navigation start to first-contentful-paint (Paint Timing). cold = brand new browser profile (empty HTTP, code and shader caches); warm = second visit in that profile.",
  },
  {
    match: /^load\.(cold|warm)\.screenMs$/,
    unit: "ms",
    better: "lower",
    text: "Navigation start to the first paint after the target's `screen` holds: the first screen can be read and pressed, its pictures may still be on their way.",
  },
  {
    match: /^load\.(cold|warm)\.longestTaskMs$/,
    unit: "ms",
    better: "lower",
    text: "The longest main-thread task of the load. 0 = none reached 50 ms, which is where Long Tasks begin.",
  },
  {
    match: /^load\.(cold|warm)\.usableMs$/,
    unit: "ms",
    better: "lower",
    text: "Navigation start to the first paint after the target's `usable` holds: first screen of catalog cards with every on-screen thumbnail decoded.",
  },
  {
    match: /^load\.(cold|warm)\.interactiveMs$/,
    unit: "ms",
    better: "lower",
    text: "Later of `usable` and `appReady` (handlers and 3D engine up), pushed past any long task that starts within the following 1000 ms quiet window.",
  },
  {
    match: /^load\.(cold|warm)\.tbtMs$/,
    unit: "ms",
    better: "lower",
    text: "Total blocking time: sum of (main-thread long task - 50 ms) between FCP and interactive. Long Tasks API, main thread only.",
  },
  {
    match: /^load\.(cold|warm)\.cpuMs$/,
    unit: "ms",
    better: "lower",
    text: "CPU time of all Chrome processes (all threads) from navigation until network idle and interactive.",
  },
  {
    match: /^bytes\..*\.transferred\./,
    unit: "B",
    better: "lower",
    text: "Bytes received on the wire (CDP encodedDataLength, headers included) by response type, page and workers. cold/warm = until interactive and 1 s network idle; session = cold load plus everything the interactions and scroll fetched.",
  },
  {
    match: /^bytes\..*\.decoded\./,
    unit: "B",
    better: "lower",
    text: "Response body bytes after content decoding, by response type (CDP dataReceived.dataLength).",
  },
  { match: /^bytes\..*\.requests$/, unit: "count", better: "lower", text: "HTTP requests sent." },
  {
    match: /^input\..*\.feedbackMs$/,
    unit: "ms",
    better: "lower",
    text: "First input event to the first paint showing that the app took it (e.g. card marked active).",
  },
  {
    match: /^input\..*\.resultMs$/,
    unit: "ms",
    better: "lower",
    text: "First input event (for typing: the last keystroke) to the end of the first main-thread frame where the target's result condition holds, async work included. Excludes GPU/compositor presentation after that frame.",
  },
  {
    match: /^input\..*\.heardMs$/,
    unit: "ms",
    better: "lower",
    text: "The press to the first frame after the audio element said it plays: the sound is on its way to the speaker.",
  },
  {
    match: /^input\..*\.firstResultMs$/,
    unit: "ms",
    better: "lower",
    text: "resultMs of the first repetition alone, so one-time costs (lazy chunk, shader compile) are not hidden by the median over repetitions that every other input metric uses.",
  },
  {
    match: /^input\..*\.imagesMs$/,
    unit: "ms",
    better: "lower",
    text: "As resultMs, but every on-screen thumbnail of the result is decoded too.",
  },
  {
    match: /^input\..*\.stageMs$/,
    unit: "ms",
    better: "lower",
    text: "As resultMs, for the moment the 3D stage has finished building the item it opens by default.",
  },
  {
    match: /^input\..*\.eventTimingMs$/,
    unit: "ms",
    better: "lower",
    text: "Event Timing API duration (input to next paint, the INP building block), worst event of the interaction. 8 ms granularity; events under 16 ms are not reported and are recorded as 16 (upper bound).",
  },
  {
    match: /^input\..*\.blockingMs$/,
    unit: "ms",
    better: "lower",
    text: "Main-thread long-task blocking time (duration - 50 ms) during the interaction.",
  },
  {
    match: /^input\..*\.longestTaskMs$/,
    unit: "ms",
    better: "lower",
    text: "The longest main-thread task during the interaction. 0 = none reached 50 ms.",
  },
  {
    match: /^input\..*\.(webglContexts|webglContextsLeft)$/,
    unit: "count",
    better: "lower",
    text: "WebGL contexts alive after the scenario; Left = 12 s after going back to the start, when what a 3D item held has to be gone.",
  },
  {
    match: /^input\..*\.fetchedKB$/,
    unit: "KB",
    better: "lower",
    text: "Bodies of every script and wasm module the page has loaded by the end of the scenario, uncompressed: what doing just this costs.",
  },
  {
    match: /^scroll\..*\.frameMsP(50|95|99)$/,
    unit: "ms",
    better: "lower",
    text: "Percentile of the time between consecutive presented frames (PipelineReporter trace events) during a 2000 px/s scroll gesture over the longest grid (wheel on emulated profiles, touch on an attached device). The frame clock is env.vsyncMs. down = first pass (thumbnails load), up = back over loaded content.",
  },
  {
    match: /^scroll\..*\.missedVsyncPct$/,
    unit: "%",
    better: "lower",
    text: "Share of vsync slots during the gesture that got no new frame.",
  },
  {
    match: /^scroll\..*\.droppedPct$/,
    unit: "%",
    better: "lower",
    text: "Share of frames Chrome marks as hurting smoothness (dropped, or presented without the main thread's update).",
  },
  {
    match: /^scroll\..*\.fps$/,
    unit: "fps",
    better: "higher",
    text: "Presented frames per second during the gesture, capped by the frame clock (env.vsyncMs), so it is only comparable at the same clock.",
  },
  {
    match: /^scroll\..*\.blockingMs$/,
    unit: "ms",
    better: "lower",
    text: "Main-thread long-task blocking time during the gesture.",
  },
  {
    match: /^mem\..*\.jsHeapMB$/,
    unit: "MB",
    better: "lower",
    text: "Used JS heap of the page and its workers after forced GC. Does not count WASM memory, DOM or GPU.",
  },
  {
    match: /^mem\..*\.rendererMB$/,
    unit: "MB",
    better: "lower",
    text: "Private memory footprint of the largest renderer process, which is the page's (memory-infra dump): JS, WASM, DOM, decoded images.",
  },
  {
    match: /^mem\..*\.gpuMB$/,
    unit: "MB",
    better: "lower",
    text: "Private memory footprint of the GPU process.",
  },
  {
    match: /^mem\..*\.totalMB$/,
    unit: "MB",
    better: "lower",
    text: "Private memory footprint summed over every Chrome process of the fresh profile.",
  },
  {
    match: /^mem\..*\.(domNodes|elements)$/,
    unit: "count",
    better: "lower",
    text: "domNodes = live DOM nodes after GC (text nodes included); elements = elements in the document.",
  },
  {
    match: /^idle\..*\.(cpu|renderer|gpu)MsPerS$/,
    unit: "ms/s",
    better: "lower",
    text: "CPU time per second over 10 s without input (cpu = all Chrome processes). default = app as loaded (it animates); paused = after stopping the animation.",
  },
  {
    match: /^idle\..*\.mainThreadMsPerS$/,
    unit: "ms/s",
    better: "lower",
    text: "Renderer main-thread task time per second while idle.",
  },
  {
    match: /^screen\.launch\.usableMs$/,
    unit: "ms",
    better: "lower",
    text: "CreateProcess to the first presented desktop frame whose reference region matches (under 2% of pixels differ). A page includes the browser's own start on a fresh profile; the OS file cache is warm on both sides.",
  },
  {
    match: /^screen\.launch\.cpuMs$/,
    unit: "ms",
    better: "lower",
    text: "CPU time of every process of the app (job object) when the first usable frame was seen.",
  },
  {
    match: /^screen\.input\..*\.changeMs$/,
    unit: "ms",
    better: "lower",
    text: "Injected click or key (SendInput) to the first presented frame in which the named region differs from before (Desktop Duplication LastPresentTime, one refresh of granularity).",
  },
  {
    match: /^screen\.input\..*\.heardMs$/,
    unit: "ms",
    better: "lower",
    text: "Injected click (SendInput) to the moment the meter of the loudspeaker leaves zero, asked every millisecond; Windows moves the meter every 10 ms.",
  },
  {
    match: /^screen\.input\..*\.resultMs$/,
    unit: "ms",
    better: "lower",
    text: "Injected input to the first presented frame whose region matches the reference of the finished result.",
  },
  {
    match: /^screen\.scroll\..*\.(frameMsP50|frameMsP95|frameMsP99)$/,
    unit: "ms",
    better: "lower",
    text: "Percentile of the time between presented frames in which the scrolled region changed, while wheel input of a fixed delta and rate is injected.",
  },
  {
    match: /^screen\.scroll\..*\.missedVsyncPct$/,
    unit: "%",
    better: "lower",
    text: "Share of screen refreshes during that scroll that showed no new content.",
  },
  {
    match: /^screen\.scroll\..*\.fps$/,
    unit: "fps",
    better: "higher",
    text: "Changed frames per second during that scroll, capped by env.refreshHz.",
  },
  {
    match: /^screen\.mem\..*\.privateMB$/,
    unit: "MB",
    better: "lower",
    text: "Private committed memory summed over every process of the app, browser processes included.",
  },
  {
    match: /^screen\.mem\..*\.workingSetMB$/,
    unit: "MB",
    better: "lower",
    text: "Working set summed over the app's processes; pages shared between them are counted once per process.",
  },
  {
    match: /^screen\.mem\..*\.gpuDedicatedMB$/,
    unit: "MB",
    better: "lower",
    text: "Dedicated video memory of the app's processes (Windows GPU Process Memory counters).",
  },
  { match: /^screen\.mem\..*\.processes$/, unit: "count", better: "lower", text: "Processes the app runs." },
  {
    match: /^screen\.idle\.cpuMsPerS$/,
    unit: "ms/s",
    better: "lower",
    text: "CPU time per second of every process of the app with no input, window visible and in front.",
  },
  {
    match: /^screen\.size\.(installedMB|gzipMB)$/,
    unit: "MB",
    better: "lower",
    text: "Files the target ships, as stored and gzip -9 per file. A page does not include the browser it needs.",
  },
  {
    match: /^env\./,
    unit: "",
    better: "info",
    text: "Run conditions: BenchmarkIndex inside the (possibly throttled) page, frame clock interval seen during scroll, system CPU busy % and free RAM before the session, round trip of an uncached fetch.",
  },
];

export const metricDef = (id: string): MetricDef => {
  const def = METRIC_DEFS.find((d) => d.match.test(id));
  if (!def) throw new Error(`Metric without a definition: ${id}`);
  return def;
};
