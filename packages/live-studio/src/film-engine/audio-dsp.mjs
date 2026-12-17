import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";

export const FLOOR_DB = -120;
export const DEFAULT_XFADE_S = 0.02;
const MAX_WAV_BYTES = 256 * 1024 * 1024;
const MAX_FFMPEG_PCM_BYTES = 256 * 1024 * 1024;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

export const nextPowerOfTwo = (n) => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

export const fftForward = (re, im) => {
  const n = re.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a power of 2, got ${n}`);
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(ang);
    const wStepIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const uIdx = i + k;
        const vIdx = uIdx + half;
        const tRe = re[vIdx] * wRe - im[vIdx] * wIm;
        const tIm = re[vIdx] * wIm + im[vIdx] * wRe;
        re[vIdx] = re[uIdx] - tRe;
        im[vIdx] = im[uIdx] - tIm;
        re[uIdx] += tRe;
        im[uIdx] += tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
};

export const fftInverse = (re, im) => {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftForward(re, im);
  const inv = 1 / n;
  for (let i = 0; i < n; i++) {
    re[i] *= inv;
    im[i] = -im[i] * inv;
  }
};

export const readWavPcm = (filePath) => {
  if (!existsSync(filePath)) {
    throw new Error(`WAV file not found: "${filePath}"`);
  }
  const st = statSync(filePath);
  if (!st.isFile()) {
    throw new Error(`Not a regular file: "${filePath}"`);
  }
  if (st.size > MAX_WAV_BYTES) {
    throw new Error(`WAV file exceeds ${MAX_WAV_BYTES} bytes limit: "${filePath}"`);
  }
  const buf = readFileSync(filePath);
  if (buf.length < 44) {
    throw new Error(`Invalid WAV file (too small): "${filePath}"`);
  }
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`Invalid RIFF/WAVE header in "${filePath}"`);
  }

  let fmtOffset = -1;
  let fmtLen = 0;
  let dataOffset = -1;
  let dataLen = 0;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("ascii", at, at + 4);
    const len = buf.readUInt32LE(at + 4);
    const avail = buf.length - at - 8;
    const clampedLen = Math.min(len, avail);
    if (id === "fmt ") {
      fmtOffset = at + 8;
      fmtLen = clampedLen;
    } else if (id === "data") {
      dataOffset = at + 8;
      dataLen = clampedLen;
      break;
    }
    at += 8 + len + (len % 2);
  }
  if (fmtOffset < 0 || fmtLen < 16 || dataOffset < 0) {
    throw new Error(`Missing fmt or data chunk in WAV "${filePath}"`);
  }

  let tag = buf.readUInt16LE(fmtOffset);
  const channels = buf.readUInt16LE(fmtOffset + 2);
  const sampleRate = buf.readUInt32LE(fmtOffset + 4);
  const bits = buf.readUInt16LE(fmtOffset + 14);
  if (tag === 0xfffe && fmtLen >= 40) {
    tag = buf.readUInt16LE(fmtOffset + 24);
  }
  if (
    channels < 1 ||
    channels > 32 ||
    sampleRate < 100 ||
    sampleRate > 384_000 ||
    ![8, 16, 24, 32].includes(bits) ||
    ![1, 3].includes(tag) ||
    (tag === 3 && bits !== 32)
  ) {
    throw new Error(
      `Unsupported WAV format (tag=${tag}, ch=${channels}, rate=${sampleRate}, bits=${bits}) in "${filePath}"`,
    );
  }

  const bytesPerSample = bits / 8;
  const frameBytes = bytesPerSample * channels;
  const frames = Math.floor(dataLen / frameBytes);
  const channelData = Array.from({ length: channels }, () => new Float32Array(frames));

  for (let f = 0; f < frames; f++) {
    const fOff = dataOffset + f * frameBytes;
    for (let ch = 0; ch < channels; ch++) {
      const off = fOff + ch * bytesPerSample;
      let sample;
      if (tag === 3 && bits === 32) {
        sample = buf.readFloatLE(off);
      } else if (bits === 8) {
        sample = (buf.readUInt8(off) - 128) / 128;
      } else if (bits === 16) {
        sample = buf.readInt16LE(off) / 32768;
      } else if (bits === 24) {
        sample = buf.readIntLE(off, 3) / 8388608;
      } else {
        sample = buf.readInt32LE(off) / 2147483648;
      }
      channelData[ch][f] = Number.isFinite(sample) ? sample : 0;
    }
  }

  return {
    sampleRate,
    channels,
    frames,
    duration: frames / sampleRate,
    channelData,
  };
};

export const isWavFile = (
  filePath,
  { open = openSync, read = readSync, close = closeSync } = {},
) => {
  let fd;
  try {
    fd = open(filePath, "r");
    const head = Buffer.allocUnsafe(12);
    const bytesRead = read(fd, head, 0, 12, 0);
    return (
      bytesRead === 12 &&
      head.toString("ascii", 0, 4) === "RIFF" &&
      head.toString("ascii", 8, 12) === "WAVE"
    );
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        close(fd);
      } catch {}
    }
  }
};

export const mixdownChannels = (channelData) => {
  if (!channelData?.length) return new Float32Array(0);
  if (channelData.length === 1) return channelData[0];
  const n = channelData.reduce((m, c) => Math.min(m, c.length), channelData[0].length);
  const out = new Float32Array(n);
  const scale = 1 / channelData.length;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let ch = 0; ch < channelData.length; ch++) s += channelData[ch][i];
    out[i] = s * scale;
  }
  return out;
};

const probeAudioStreamInfo = (filePath) => {
  const res = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=channels,sample_rate",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8", timeout: 10_000, windowsHide: true },
  );
  if (res.status !== 0) return { channels: 2, sampleRate: 48_000 };
  try {
    const stream = JSON.parse(res.stdout)?.streams?.[0];
    const channels = Math.max(1, Math.min(8, Number(stream?.channels) || 2));
    const sampleRate = Math.max(8000, Math.min(192_000, Number(stream?.sample_rate) || 48_000));
    return { channels, sampleRate };
  } catch {
    return { channels: 2, sampleRate: 48_000 };
  }
};

export const decodeAudioPcm = (filePath, { targetSampleRate, mono = false, maxDurationS } = {}) => {
  if (!existsSync(filePath)) {
    throw new Error(`Audio file not found: "${filePath}"`);
  }
  if (isWavFile(filePath)) {
    const wav = readWavPcm(filePath);
    if (!targetSampleRate || targetSampleRate === wav.sampleRate) {
      let channelData = wav.channelData;
      let frames = wav.frames;
      if (maxDurationS && maxDurationS > 0) {
        const cap = Math.min(frames, Math.round(maxDurationS * wav.sampleRate));
        if (cap < frames) {
          channelData = channelData.map((ch) => ch.subarray(0, cap));
          frames = cap;
        }
      }
      if (mono && channelData.length > 1) {
        channelData = [mixdownChannels(channelData)];
      }
      return {
        sampleRate: wav.sampleRate,
        channels: channelData.length,
        frames,
        duration: frames / wav.sampleRate,
        channelData,
      };
    }
  }

  const probed = probeAudioStreamInfo(filePath);
  const sampleRate = targetSampleRate ?? 48_000;
  const channels = mono ? 1 : probed.channels;
  const args = ["-v", "error", "-i", filePath];
  if (maxDurationS && maxDurationS > 0) {
    args.push("-t", String(maxDurationS));
  }
  args.push("-ac", String(channels), "-ar", String(sampleRate), "-f", "f32le", "-");

  const res = spawnSync("ffmpeg", args, {
    maxBuffer: MAX_FFMPEG_PCM_BYTES,
    timeout: 60_000,
    windowsHide: true,
  });
  if (res.status !== 0) {
    const detail = String(res.stderr || "").trim();
    throw new Error(`ffmpeg audio decode failed on "${filePath}": ${detail || `exit ${res.status}`}`);
  }
  const raw = res.stdout ?? Buffer.alloc(0);
  const totalSamples = Math.floor(raw.length / 4);
  const frames = Math.floor(totalSamples / channels);
  const view = new Float32Array(raw.buffer, raw.byteOffset, frames * channels);
  const channelData = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let f = 0; f < frames; f++) {
    const base = f * channels;
    for (let ch = 0; ch < channels; ch++) {
      channelData[ch][f] = view[base + ch];
    }
  }
  return {
    sampleRate,
    channels,
    frames,
    duration: frames / sampleRate,
    channelData,
  };
};

const biquadCoeffsKPrefilter = (sr) => {
  const f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / sr);
  const vh = 10 ** (gainDb / 20);
  const vb = vh ** 0.4996667741545416;
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
};

const biquadCoeffsKRlb = (sr) => {
  const f0 = 38.13547087602444;
  const q = 0.5003270373238773;
  const k = Math.tan((Math.PI * f0) / sr);
  const a0 = 1 + k / q + k * k;
  return {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
};

const defaultBs1770Weights = (channels) => {
  if (channels === 5) return [1, 1, 1, 1.41, 1.41];
  if (channels === 6) return [1, 1, 1, 0, 1.41, 1.41];
  if (channels === 8) return [1, 1, 1, 0, 1.41, 1.41, 1.41, 1.41];
  return Array.from({ length: channels }, () => 1);
};

const energyToLufs = (e) => (e <= 0 ? -Infinity : -0.691 + 10 * Math.log10(e));

const buildTruePeakBank = (factor = 4, taps = 12) => {
  const half = taps / 2;
  const bank = [];
  for (let p = 0; p < factor; p++) {
    const phase = p / factor;
    const kernel = new Float64Array(taps);
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const t = k - (half - 1) - phase;
      const sinc = Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * (k + 0.5 - phase)) / taps);
      const w = sinc * win;
      kernel[k] = w;
      sum += w;
    }
    if (sum > 0) for (let k = 0; k < taps; k++) kernel[k] /= sum;
    bank.push(kernel);
  }
  return { factor, taps, half, bank };
};

const TRUE_PEAK_BANK_4X = buildTruePeakBank(4, 12);

const measureChannelTruePeak = (samples, sr) => {
  let samplePeak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > samplePeak) samplePeak = a;
  }
  const factor = sr >= 176_400 ? 1 : sr >= 88_200 ? 2 : 4;
  if (factor === 1 || samples.length < TRUE_PEAK_BANK_4X.taps) {
    return { samplePeak, truePeak: samplePeak };
  }
  let truePeak = samplePeak;
  const { taps, half, bank } = TRUE_PEAK_BANK_4X;
  const n = samples.length;
  for (let i = half; i + half < n; i++) {
    for (let p = 1; p < 4; p++) {
      if (factor === 2 && p !== 2) continue;
      const kernel = bank[p];
      let acc = 0;
      const base = i - (half - 1);
      for (let k = 0; k < taps; k++) {
        acc += samples[base + k] * kernel[k];
      }
      const a = Math.abs(acc);
      if (a > truePeak) truePeak = a;
    }
  }
  return { samplePeak, truePeak };
};

export const measureLoudnessFromPcm = (channelData, sampleRate) => {
  if (!channelData?.length || !channelData[0]?.length) {
    return {
      integratedLufs: null,
      truePeakDbTp: -Infinity,
      samplePeakDb: -Infinity,
      lra: 0,
      duration: 0,
      method: "js-bs1770",
    };
  }
  const channels = channelData.length;
  const frames = channelData[0].length;
  const duration = frames / sampleRate;
  const pre = biquadCoeffsKPrefilter(sampleRate);
  const rlb = biquadCoeffsKRlb(sampleRate);
  const weights = defaultBs1770Weights(channels);

  let samplePeak = 0;
  let truePeak = 0;
  const subLen = Math.max(1, Math.round(sampleRate * 0.1));
  const subCount = Math.floor(frames / subLen);
  const subEnergies = new Float64Array(Math.max(1, subCount));

  for (let ch = 0; ch < channels; ch++) {
    const x = channelData[ch];
    const peaks = measureChannelTruePeak(x, sampleRate);
    if (peaks.samplePeak > samplePeak) samplePeak = peaks.samplePeak;
    if (peaks.truePeak > truePeak) truePeak = peaks.truePeak;

    const w = weights[ch] ?? 1;
    if (w === 0) continue;

    let z1a = 0;
    let z2a = 0;
    let z1b = 0;
    let z2b = 0;
    let acc = 0;
    let subIdx = 0;
    let subPos = 0;

    for (let i = 0; i < frames; i++) {
      const s = x[i];
      const y1 = pre.b0 * s + z1a;
      z1a = pre.b1 * s - pre.a1 * y1 + z2a;
      z2a = pre.b2 * s - pre.a2 * y1;

      const y2 = rlb.b0 * y1 + z1b;
      z1b = rlb.b1 * y1 - rlb.a1 * y2 + z2b;
      z2b = rlb.b2 * y1 - rlb.a2 * y2;

      acc += y2 * y2;
      subPos++;
      if (subPos === subLen) {
        if (subIdx < subEnergies.length) {
          subEnergies[subIdx] += (w * acc) / subLen;
        }
        subIdx++;
        subPos = 0;
        acc = 0;
      }
    }
    if (subCount === 0 && frames > 0) {
      subEnergies[0] += (w * acc) / frames;
    }
  }

  const block400 = [];
  if (subCount >= 4) {
    for (let i = 3; i < subCount; i++) {
      const e = (subEnergies[i - 3] + subEnergies[i - 2] + subEnergies[i - 1] + subEnergies[i]) / 4;
      const l = energyToLufs(e);
      if (l >= -70) block400.push({ e, l });
    }
  } else if (frames > 0) {
    const meanE = subCount > 0 ? subEnergies.slice(0, subCount).reduce((a, b) => a + b, 0) / subCount : subEnergies[0];
    const l = energyToLufs(meanE);
    if (l >= -70) block400.push({ e: meanE, l });
  }

  let integratedLufs = null;
  if (block400.length > 0) {
    const absMeanE = block400.reduce((s, b) => s + b.e, 0) / block400.length;
    const relGate = energyToLufs(absMeanE) - 10;
    const gated = block400.filter((b) => b.l >= relGate);
    if (gated.length > 0) {
      const gatedMeanE = gated.reduce((s, b) => s + b.e, 0) / gated.length;
      const lufs = energyToLufs(gatedMeanE);
      if (Number.isFinite(lufs) && lufs > -70) {
        integratedLufs = round2(lufs);
      }
    }
  }

  const stBlocks = [];
  if (subCount >= 30) {
    let winSum = 0;
    for (let i = 0; i < subCount; i++) {
      winSum += subEnergies[i];
      if (i >= 30) winSum -= subEnergies[i - 30];
      if (i >= 29) {
        const l = energyToLufs(winSum / 30);
        if (l >= -70) stBlocks.push({ e: winSum / 30, l });
      }
    }
  }

  let lra = 0;
  if (stBlocks.length >= 2) {
    const stMean = stBlocks.reduce((s, b) => s + b.e, 0) / stBlocks.length;
    const stGate = energyToLufs(stMean) - 20;
    const vals = stBlocks
      .filter((b) => b.l >= stGate)
      .map((b) => b.l)
      .sort((a, b) => a - b);
    if (vals.length >= 2) {
      const lo = vals[Math.floor(0.1 * (vals.length - 1))];
      const hi = vals[Math.floor(0.95 * (vals.length - 1))];
      lra = round2(Math.max(0, hi - lo));
    }
  }

  const toDb = (lin) => (lin <= 1e-12 ? -Infinity : round2(20 * Math.log10(lin)));
  return {
    integratedLufs,
    truePeakDbTp: toDb(truePeak),
    samplePeakDb: toDb(samplePeak),
    lra,
    duration: round3(duration),
    method: "js-bs1770",
  };
};

const parseEbur128Summary = (stderr) => {
  const idx = stderr.lastIndexOf("Summary:");
  if (idx < 0) return null;
  const summary = stderr.slice(idx);
  const readField = (key) => {
    const m = new RegExp(`${key}:\\s+(-?[\\d.]+|-inf)`).exec(summary);
    if (!m) return null;
    return m[1] === "-inf" ? -Infinity : Number(m[1]);
  };
  const iVal = readField("I");
  const lraVal = readField("LRA");
  const peakVal = readField("Peak");
  if (iVal === null || peakVal === null) return null;
  return {
    integratedLufs: Number.isFinite(iVal) && iVal > -70 ? round2(iVal) : null,
    truePeakDbTp: Number.isFinite(peakVal) ? round2(peakVal) : -Infinity,
    lra: lraVal !== null && Number.isFinite(lraVal) ? round2(lraVal) : 0,
  };
};

export const measureLoudnessLufs = (audioPath, opts = {}) => {
  if (!existsSync(audioPath)) {
    throw new Error(`Audio file not found: "${audioPath}"`);
  }
  const usePureJs = opts.pureJs === true || opts.fast === true;
  if (!usePureJs) {
    const filters = [];
    if (opts.start !== undefined && opts.start > 0) {
      filters.push(`atrim=start=${opts.start}${opts.duration ? `:duration=${opts.duration}` : ""}`);
    } else if (opts.duration !== undefined && opts.duration > 0) {
      filters.push(`atrim=duration=${opts.duration}`);
    }
    filters.push("ebur128=peak=true");
    const res = spawnSync(
      "ffmpeg",
      ["-hide_banner", "-nostats", "-i", audioPath, "-af", filters.join(","), "-f", "null", "-"],
      { encoding: "utf8", timeout: 60_000, windowsHide: true },
    );
    if (res.status === 0 && res.stderr) {
      const parsed = parseEbur128Summary(res.stderr);
      if (parsed && parsed.integratedLufs !== null) {
        return {
          ...parsed,
          samplePeakDb: parsed.truePeakDbTp,
          method: "ffmpeg-ebur128",
        };
      }
    }
  }

  const pcm = decodeAudioPcm(audioPath);
  const startFrame = opts.start ? Math.max(0, Math.round(opts.start * pcm.sampleRate)) : 0;
  const endFrame = opts.duration
    ? Math.min(pcm.frames, startFrame + Math.round(opts.duration * pcm.sampleRate))
    : pcm.frames;
  const sliced = pcm.channelData.map((ch) => ch.subarray(startFrame, Math.max(startFrame, endFrame)));
  return measureLoudnessFromPcm(sliced, pcm.sampleRate);
};

export const thinKeyframes = (keys, { minTimeS = 0.05, minDelta = 0.25 } = {}) => {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const normalized = [];
  const sorted = [...keys]
    .filter((k) => k && Number.isFinite(k.t) && Number.isFinite(k.gain))
    .sort((a, b) => a.t - b.t);
  for (const k of sorted) {
    const t = round4(k.t);
    const gain = round2(k.gain);
    const last = normalized.at(-1);
    if (last && t <= last.t + 1e-6) {
      last.gain = gain;
    } else {
      normalized.push({ t, gain });
    }
  }
  if (normalized.length <= 2) return normalized;

  const keep = new Uint8Array(normalized.length);
  keep[0] = 1;
  keep[normalized.length - 1] = 1;

  const rdp = (lo, hi) => {
    if (hi <= lo + 1) return;
    const a = normalized[lo];
    const b = normalized[hi];
    const dt = b.t - a.t;
    let maxErr = -1;
    let bestIdx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const p = normalized[i];
      const interp = dt > 0 ? a.gain + ((b.gain - a.gain) * (p.t - a.t)) / dt : a.gain;
      const err = Math.abs(p.gain - interp);
      if (err > maxErr) {
        maxErr = err;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && maxErr >= minDelta) {
      keep[bestIdx] = 1;
      rdp(lo, bestIdx);
      rdp(bestIdx, hi);
    }
  };
  rdp(0, normalized.length - 1);

  const result = [];
  for (let i = 0; i < normalized.length; i++) {
    if (!keep[i]) continue;
    const cur = normalized[i];
    const prev = result.at(-1);
    if (
      prev &&
      i < normalized.length - 1 &&
      cur.t - prev.t < minTimeS &&
      Math.abs(cur.gain - prev.gain) < minDelta
    ) {
      continue;
    }
    result.push(cur);
  }
  const lastInput = normalized.at(-1);
  if (result.length === 0 || result.at(-1).t < lastInput.t) {
    result.push(lastInput);
  }
  return result;
};

export const rmsEnvelopeDb = (channelData, sampleRate, hopS = 0.01, windowS = 0.02) => {
  if (!channelData?.length || !channelData[0]?.length) return [];
  const len = channelData.reduce((m, c) => Math.min(m, c.length), channelData[0].length);
  const nch = channelData.length;
  const hop = Math.max(1, Math.round(hopS * sampleRate));
  const half = Math.max(1, Math.round((windowS * sampleRate) / 2));

  const prefix = new Float64Array(len + 1);
  let acc = 0;
  for (let i = 0; i < len; i++) {
    let p = 0;
    for (let ch = 0; ch < nch; ch++) {
      const v = channelData[ch][i];
      p += v * v;
    }
    acc += p / nch;
    prefix[i + 1] = acc;
  }

  const outLen = Math.ceil(len / hop);
  const env = new Float32Array(outLen);
  for (let k = 0; k < outLen; k++) {
    const c = k * hop;
    const a = Math.max(0, c - half);
    const b = Math.min(len, c + half);
    const ms = Math.max(0, prefix[b] - prefix[a]) / Math.max(1, b - a);
    env[k] = ms <= 1e-12 ? FLOOR_DB : Math.max(FLOOR_DB, 10 * Math.log10(ms));
  }
  return env;
};

export const extractActivityRegions = (
  envDb,
  hopS,
  thresholdDb,
  minOnS = 0.1,
  bridgeS = 0.25,
) => {
  const hop = Math.round(hopS * 1e6) / 1e6;
  const raw = [];
  let startIdx = -1;
  for (let k = 0; k < envDb.length; k++) {
    if (envDb[k] > thresholdDb) {
      if (startIdx < 0) startIdx = k;
    } else if (startIdx >= 0) {
      raw.push([round4(startIdx * hop), round4(k * hop)]);
      startIdx = -1;
    }
  }
  if (startIdx >= 0) {
    raw.push([round4(startIdx * hop), round4(envDb.length * hop)]);
  }
  const merged = [];
  for (const r of raw) {
    const last = merged.at(-1);
    if (last && r[0] - last[1] < bridgeS - 1e-9) {
      last[1] = Math.max(last[1], r[1]);
    } else {
      merged.push([r[0], r[1]]);
    }
  }
  return merged.filter(([a, b]) => b - a >= minOnS - 1e-9);
};

export const sensitivityToThresholdDb = (sensitivity = 5) =>
  -20 - 4 * clamp(Number(sensitivity) || 0, 0, 10);

const parseVoiceMapRegions = (voiceMap, bridgeS = 0.25) => {
  const spans = [];
  const pushSpan = (s, e) => {
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
      spans.push([s, e]);
    }
  };
  if (Array.isArray(voiceMap?.lines)) {
    for (const line of voiceMap.lines) {
      if (Array.isArray(line?.words) && line.words.length > 0) {
        for (const w of line.words) pushSpan(w.s, w.e);
      } else {
        pushSpan(line?.s, line?.e);
      }
    }
  }
  if (spans.length === 0 && Array.isArray(voiceMap?.words)) {
    for (const w of voiceMap.words) pushSpan(w?.s, w?.e);
  }
  if (spans.length === 0 && Array.isArray(voiceMap?.segments)) {
    for (const seg of voiceMap.segments) pushSpan(seg?.start ?? seg?.s, seg?.end ?? seg?.e);
  }
  if (spans.length === 0 && Array.isArray(voiceMap?.placements)) {
    for (const p of voiceMap.placements) pushSpan(p?.start, p?.spokenEnd ?? p?.naturalEnd);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of spans) {
    const last = merged.at(-1);
    if (last && s - last[1] < bridgeS - 1e-9) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
};

export const buildDuckingGainKeys = (
  regions,
  {
    clipFrom = 0,
    clipTo = Infinity,
    baseGainDb = 0,
    reduceDb = 12,
    fadeS = 0.3,
    fadeDownS,
    fadeUpS,
  } = {},
) => {
  const downFade = Math.max(0.001, fadeDownS ?? fadeS ?? 0.3);
  const upFade = Math.max(0.001, fadeUpS ?? fadeS ?? 0.3);
  const duckedDb = round2(baseGainDb - Math.abs(reduceDb));
  const baseDb = round2(baseGainDb);

  const sorted = regions
    .map(([a, b]) => [Number(a), Number(b)])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && b > clipFrom && a < clipTo)
    .sort((x, y) => x[0] - y[0]);

  const groups = [];
  for (const r of sorted) {
    const last = groups.at(-1);
    if (last && r[0] - downFade <= last[1] + upFade) {
      last[1] = Math.max(last[1], r[1]);
    } else {
      groups.push([r[0], r[1]]);
    }
  }

  const keys = [];
  const push = (t, gain) => {
    if (t < clipFrom - 1e-9 || t > clipTo + 1e-9) return;
    const rt = round4(clamp(t, clipFrom, clipTo));
    const rg = round2(gain);
    const last = keys.at(-1);
    if (last && rt <= last.t + 1e-6) {
      last.gain = rg;
    } else {
      keys.push({ t: rt, gain: rg });
    }
  };

  const downAt = (a, t) => baseDb + (duckedDb - baseDb) * clamp((t - (a - downFade)) / downFade, 0, 1);
  const upAt = (b, t) => duckedDb + (baseDb - duckedDb) * clamp((t - b) / upFade, 0, 1);

  for (const [a, b] of groups) {
    const rampStart = a - downFade;
    if (rampStart >= clipFrom) {
      push(rampStart, baseDb);
    } else {
      push(clipFrom, downAt(a, clipFrom));
    }
    push(Math.max(a, clipFrom), duckedDb);
    if (b < clipTo) {
      push(b, duckedDb);
      if (b + upFade <= clipTo) {
        push(b + upFade, baseDb);
      } else {
        push(clipTo, upAt(b, clipTo));
      }
    } else {
      push(clipTo, duckedDb);
    }
  }
  return keys;
};

export const detectVoiceActivityEnvelope = (source, opts = {}) => {
  const hopS = opts.hopS ?? 0.01;
  const windowS = opts.windowS ?? 0.02;
  const minOnS = opts.minOnS ?? 0.1;
  const bridgeS = opts.bridgeS ?? 0.25;
  const sensitivity = opts.sensitivity ?? 5;
  const thresholdDb = opts.thresholdDb ?? sensitivityToThresholdDb(sensitivity);

  let sourceType = "intervals";
  let rawRegions = [];

  if (Array.isArray(source)) {
    rawRegions = source.map((it) => (Array.isArray(it) ? [it[0], it[1]] : [it.start ?? it.s, it.end ?? it.e]));
  } else if (typeof source === "string") {
    if (!existsSync(source)) {
      throw new Error(`Activity source not found: "${source}"`);
    }
    if (source.toLowerCase().endsWith(".json")) {
      sourceType = "voice_map";
      const parsed = JSON.parse(readFileSync(source, "utf8"));
      rawRegions = parseVoiceMapRegions(parsed, bridgeS);
    } else {
      sourceType = "audio";
      const pcm = decodeAudioPcm(source, { mono: true });
      const env = rmsEnvelopeDb(pcm.channelData, pcm.sampleRate, hopS, windowS);
      rawRegions = extractActivityRegions(env, hopS, thresholdDb, minOnS, bridgeS);
    }
  } else if (source && typeof source === "object") {
    if (Array.isArray(source.intervals) || Array.isArray(source.regions)) {
      rawRegions = (source.intervals ?? source.regions).map((it) =>
        Array.isArray(it) ? [it[0], it[1]] : [it.start ?? it.s, it.end ?? it.e],
      );
    } else if (source.voiceMap) {
      sourceType = "voice_map";
      rawRegions = parseVoiceMapRegions(source.voiceMap, bridgeS);
    } else if (source.voiceMapPath) {
      sourceType = "voice_map";
      if (!existsSync(source.voiceMapPath)) {
        throw new Error(`Voice map not found: "${source.voiceMapPath}"`);
      }
      rawRegions = parseVoiceMapRegions(JSON.parse(readFileSync(source.voiceMapPath, "utf8")), bridgeS);
    } else if (source.audioPath) {
      sourceType = "audio";
      const pcm = decodeAudioPcm(source.audioPath, { mono: true });
      const env = rmsEnvelopeDb(pcm.channelData, pcm.sampleRate, hopS, windowS);
      rawRegions = extractActivityRegions(env, hopS, thresholdDb, minOnS, bridgeS);
    } else if (source.pcm && source.sampleRate) {
      sourceType = "pcm";
      const channels = Array.isArray(source.pcm) ? source.pcm : [source.pcm];
      const env = rmsEnvelopeDb(channels, source.sampleRate, hopS, windowS);
      rawRegions = extractActivityRegions(env, hopS, thresholdDb, minOnS, bridgeS);
    } else {
      throw new Error("Invalid voice activity source");
    }
  } else {
    throw new Error("Invalid voice activity source");
  }

  const shift = Number.isFinite(opts.timeShift) ? opts.timeShift : 0;
  const regions = rawRegions
    .map(([a, b]) => [round4(a + shift), round4(b + shift)])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a);

  let gainKeys = buildDuckingGainKeys(regions, opts);
  if (opts.thin !== false && gainKeys.length > 2) {
    gainKeys = thinKeyframes(gainKeys, {
      minTimeS: opts.thinMinTimeS ?? 0.02,
      minDelta: opts.thinMinDelta ?? 0.05,
    });
  }

  return {
    sourceType,
    thresholdDb,
    regions,
    gainKeys,
  };
};

const hannWindow = (n) => {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
};

const stftMagFrames = (mono, n, hop) => {
  const win = hannWindow(n);
  const frameCount = mono.length >= n ? Math.floor((mono.length - n) / hop) + 1 : 1;
  const bins = (n >> 1) + 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mags = [];
  for (let t = 0; t < frameCount; t++) {
    const start = t * hop;
    for (let i = 0; i < n; i++) {
      re[i] = (start + i < mono.length ? mono[start + i] : 0) * win[i];
      im[i] = 0;
    }
    fftForward(re, im);
    const frame = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      frame[k] = Math.hypot(re[k], im[k]);
    }
    mags[t] = frame;
  }
  return mags;
};

const onsetFrameSize = (sr) => {
  const target = Math.max(256, Math.min(sr, 48_000) * 0.046);
  return 1 << Math.round(Math.log2(target));
};

const computeOnsetEnvelope = (mono, sr) => {
  const n = onsetFrameSize(sr);
  const hop = n >> 2;
  const mags = stftMagFrames(mono, n, hop);
  const bins = mags[0].length;
  const env = new Float64Array(mags.length);
  let prev = new Float64Array(bins);
  for (let k = 0; k < bins; k++) prev[k] = Math.log(1 + 1000 * mags[0][k]);
  for (let t = 1; t < mags.length; t++) {
    const cur = new Float64Array(bins);
    let flux = 0;
    for (let k = 0; k < bins; k++) {
      const v = Math.log(1 + 1000 * mags[t][k]);
      cur[k] = v;
      if (v > prev[k]) flux += v - prev[k];
    }
    env[t] = flux;
    prev = cur;
  }
  let mean = 0;
  for (let t = 0; t < env.length; t++) mean += env[t];
  mean /= Math.max(1, env.length);
  let varSum = 0;
  for (let t = 0; t < env.length; t++) {
    const d = env[t] - mean;
    varSum += d * d;
  }
  const sd = Math.sqrt(varSum / Math.max(1, env.length));
  if (sd > 0) for (let t = 0; t < env.length; t++) env[t] /= sd;
  return { env, n, hop };
};

const estimateTempoPeriodFrames = (env, frameRate) => {
  let mean = 0;
  for (let i = 0; i < env.length; i++) mean += env[i];
  mean /= Math.max(1, env.length);
  const centered = new Float64Array(env.length);
  for (let i = 0; i < env.length; i++) centered[i] = env[i] - mean;

  const lo = Math.max(2, Math.floor((frameRate * 60) / 200));
  const hi = Math.min(Math.floor(centered.length / 2), Math.ceil((frameRate * 60) / 50));
  if (hi <= lo + 2) return null;

  const ac = (lag) => {
    let s = 0;
    const count = centered.length - lag;
    for (let i = 0; i < count; i++) s += centered[i] * centered[i + lag];
    return s / Math.max(1, count);
  };
  const ac0 = ac(0);
  if (ac0 <= 1e-12) return null;

  const raw = [];
  for (let lag = lo - 1; lag <= hi + 1; lag++) raw.push(ac(lag));
  let best = -Infinity;
  let bk = 1;
  for (let k = 1; k < raw.length - 1; k++) {
    const lag = lo - 1 + k;
    const bpm = (60 * frameRate) / lag;
    const prior = Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
    const w = raw[k] * prior;
    if (w > best) {
      best = w;
      bk = k;
    }
  }
  if (best <= 0 || raw[bk] <= 0.1 * ac0) return null;
  const a = raw[bk - 1];
  const b = raw[bk];
  const c = raw[bk + 1];
  const den = a - 2 * b + c;
  const d = den < 0 ? clamp((0.5 * (a - c)) / den, -0.5, 0.5) : 0;
  return lo - 1 + bk + d;
};

const trackBeatsDp = (env, period) => {
  const n = env.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const tight = 100;
  const lo = Math.max(1, Math.round(period * 0.5));
  const hi = Math.max(lo, Math.round(period * 2));

  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    if (t >= lo) {
      const startPrev = Math.max(0, t - hi);
      for (let prev = startPrev; prev <= t - lo; prev++) {
        const r = Math.log((t - prev) / period);
        const v = score[prev] - tight * r * r;
        if (arg < 0 || v > best) {
          best = v;
          arg = prev;
        }
      }
    }
    score[t] = env[t] + (arg >= 0 && best > 0 ? best : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }

  const tail = Math.max(0, n - (Math.ceil(period) + 1));
  let endIdx = tail;
  for (let i = tail + 1; i < n; i++) {
    if (score[i] > score[endIdx]) endIdx = i;
  }
  const frames = [];
  for (let cur = endIdx; cur >= 0; cur = back[cur]) frames.push(cur);
  frames.reverse();
  return frames;
};

const computeBeatSimilarity = (mono, sr, beatSamples) => {
  const n = Math.max(1024, onsetFrameSize(sr) * 2);
  const hop = n >> 1;
  const mags = stftMagFrames(mono, n, hop);
  const bins = mags[0].length;

  const pc = new Int8Array(bins).fill(-1);
  for (let k = 0; k < bins; k++) {
    const f = (k * sr) / n;
    if (f >= 55 && f <= 5000) {
      pc[k] = (((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12;
    }
  }

  const bands = 26;
  const hzToMel = (f) => 2595 * Math.log10(1 + f / 700);
  const melToHz = (m) => 700 * (10 ** (m / 2595) - 1);
  const m0 = hzToMel(30);
  const m1 = hzToMel(Math.min(sr / 2, 8000));
  const edges = Array.from({ length: bands + 2 }, (_, i) => melToHz(m0 + ((m1 - m0) * i) / (bands + 1)));
  const melFilters = Array.from({ length: bands }, (_, b) => {
    const [l, cn, r] = [edges[b], edges[b + 1], edges[b + 2]];
    const weights = [];
    for (let k = 0; k < bins; k++) {
      const f = (k * sr) / n;
      if (f > l && f < cn) weights.push([k, (f - l) / (cn - l)]);
      else if (f >= cn && f < r) weights.push([k, (r - f) / (r - cn)]);
    }
    return weights;
  });

  const m = beatSamples.length;
  const chroma = Array.from({ length: m }, () => new Float64Array(12));
  const cep = Array.from({ length: m }, () => new Float64Array(12));
  const counts = new Float64Array(m);

  let beatIdx = 0;
  for (let t = 0; t < mags.length; t++) {
    const centre = t * hop + n / 2;
    while (beatIdx + 1 < m && centre >= beatSamples[beatIdx + 1]) beatIdx++;
    if (centre < beatSamples[beatIdx] || centre >= mono.length) continue;

    const mag = mags[t];
    for (let k = 0; k < bins; k++) {
      const p = pc[k];
      if (p >= 0) chroma[beatIdx][p] += mag[k] * mag[k];
    }
    const logBands = new Float64Array(bands);
    for (let b = 0; b < bands; b++) {
      let e = 0;
      for (const [k, w] of melFilters[b]) e += w * mag[k] * mag[k];
      logBands[b] = Math.log(e + 1e-10);
    }
    for (let q = 0; q < 12; q++) {
      let c = 0;
      for (let b = 0; b < bands; b++) {
        c += logBands[b] * Math.cos((Math.PI * (q + 1) * (b + 0.5)) / bands);
      }
      cep[beatIdx][q] += c;
    }
    counts[beatIdx]++;
  }

  for (let i = 0; i < m; i++) {
    if (counts[i] > 0) for (let k = 0; k < 12; k++) cep[i][k] /= counts[i];
    let norm = 0;
    for (let k = 0; k < 12; k++) norm += chroma[i][k] ** 2;
    norm = Math.sqrt(norm);
    if (norm > 0) for (let k = 0; k < 12; k++) chroma[i][k] /= norm;
  }

  for (let k = 0; k < 12; k++) {
    let mean = 0;
    for (let i = 0; i < m; i++) mean += cep[i][k];
    mean /= Math.max(1, m);
    let v = 0;
    for (let i = 0; i < m; i++) v += (cep[i][k] - mean) ** 2;
    const sd = Math.max(1e-6, Math.sqrt(v / Math.max(1, m)));
    for (let i = 0; i < m; i++) cep[i][k] = (cep[i][k] - mean) / sd;
  }

  const cosSim = (a, b) => {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let k = 0; k < 12; k++) {
      dot += a[k] * b[k];
      na += a[k] * a[k];
      nb += b[k] * b[k];
    }
    return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
  };

  const sim = new Float32Array(m * m);
  for (let i = 0; i < m; i++) {
    for (let j = i; j < m; j++) {
      const s = 0.6 * cosSim(chroma[i], chroma[j]) + 0.4 * (1 + cosSim(cep[i], cep[j])) * 0.5;
      sim[i * m + j] = s;
      sim[j * m + i] = s;
    }
  }
  return sim;
};

const downsampleMono = (mono, factor) => {
  if (factor <= 1) return mono;
  const outLen = Math.ceil(mono.length / factor);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    let cnt = 0;
    const start = i * factor;
    const end = Math.min(mono.length, start + factor);
    for (let j = start; j < end; j++) {
      sum += mono[j];
      cnt++;
    }
    out[i] = sum / Math.max(1, cnt);
  }
  return out;
};

export const planBeatRemix = (source, targetDuration, opts = {}) => {
  if (!Number.isFinite(targetDuration) || targetDuration <= 0) {
    throw new Error(`Invalid targetDuration: expected positive seconds, got ${targetDuration}`);
  }
  let rawMono;
  let rawSr;
  if (typeof source === "string") {
    const pcm = decodeAudioPcm(source, { mono: true, maxDurationS: 600 });
    rawMono = pcm.channelData[0];
    rawSr = pcm.sampleRate;
  } else if (source?.channelData && source?.sampleRate) {
    rawMono = mixdownChannels(source.channelData);
    rawSr = source.sampleRate;
  } else {
    throw new Error("planBeatRemix requires an audio path or { channelData, sampleRate }");
  }

  const sourceDuration = rawMono.length / rawSr;
  const decFactor = rawSr > 24_000 ? Math.max(1, Math.floor(rawSr / 22_050)) : 1;
  const sr = rawSr / decFactor;
  const mono = decFactor > 1 ? downsampleMono(rawMono, decFactor) : rawMono;

  const beatLeadSamples = Math.round(DEFAULT_XFADE_S * 0.5 * sr);
  let beatSamples;
  let periodSamples;
  let bpm;

  if (Array.isArray(opts.beats) && opts.beats.length >= 4) {
    beatSamples = opts.beats
      .map((t) => Math.round(t * sr))
      .filter((s) => s > 0 && s < mono.length);
    const diffs = [];
    for (let i = 1; i < beatSamples.length; i++) diffs.push(beatSamples[i] - beatSamples[i - 1]);
    diffs.sort((a, b) => a - b);
    periodSamples = diffs[Math.floor(diffs.length / 2)] || sr * 0.5;
    bpm = (60 * sr) / periodSamples;
  } else {
    const { env, n, hop } = computeOnsetEnvelope(mono, sr);
    const frameRate = sr / hop;
    const periodFrames = estimateTempoPeriodFrames(env, frameRate);
    if (!periodFrames) {
      throw new Error("No clear rhythmic beat found in audio for remix");
    }
    const frames = trackBeatsDp(env, periodFrames);
    const localMax = (t) => {
      let mx = 0;
      for (let i = Math.max(0, t - 2); i <= Math.min(env.length - 1, t + 2); i++) {
        if (env[i] > mx) mx = env[i];
      }
      return mx;
    };
    const strengths = frames.map(localMax).sort((a, b) => a - b);
    const median = strengths[Math.floor(strengths.length / 2)] ?? 0;
    while (frames.length > 0 && localMax(frames[0]) < 0.3 * median) frames.shift();
    while (frames.length > 0 && localMax(frames.at(-1)) < 0.3 * median) frames.pop();
    const offGrid = (a, b) => Math.abs((b - a) / periodFrames - 1) > 0.05;
    while (frames.length > 2 && offGrid(frames.at(-2), frames.at(-1))) frames.pop();
    while (frames.length > 2 && offGrid(frames[0], frames[1])) frames.shift();

    beatSamples = [];
    for (const f of frames) {
      const s = Math.round(f * hop + n - (3 * hop) / 4 - beatLeadSamples);
      if (s > 0 && s < mono.length && s !== beatSamples.at(-1)) beatSamples.push(s);
    }
    if (beatSamples.length < 10) {
      throw new Error(`Audio too short or too few beats (${beatSamples.length}) for remix`);
    }
    periodSamples = periodFrames * hop;
    bpm = (60 * sr) / periodSamples;
  }

  const sim = computeBeatSimilarity(mono, sr, beatSamples);
  const m = beatSamples.length;
  const len = mono.length;
  const targetSamples = Math.round(targetDuration * sr);
  const halfBeat = Math.floor(periodSamples / 2);

  const makeOutput = (pieces) => {
    let cursor = 0;
    const segments = pieces.map((p) => {
      const start = round4(cursor / sr);
      const duration = round4(p.len / sr);
      const sourceIn = round4(p.src / sr);
      const sourceOut = round4((p.src + p.len) / sr);
      cursor += p.len;
      return {
        sourceIn,
        sourceOut,
        start,
        duration,
        crossfadeS: DEFAULT_XFADE_S,
        ...(p.jumpScore !== undefined && { jumpScore: round3(p.jumpScore) }),
      };
    });
    const actualDuration = round4(cursor / sr);
    return {
      bpm: round2(bpm),
      beats: beatSamples.map((s) => round4(s / sr)),
      sourceDuration: round4(sourceDuration),
      targetDuration: round4(targetDuration),
      actualDuration,
      deltaSeconds: round4(actualDuration - targetDuration),
      crossfadeS: DEFAULT_XFADE_S,
      segments,
    };
  };

  if (Math.abs(targetSamples - len) <= halfBeat) {
    return makeOutput([{ src: 0, len }]);
  }

  const minPieceBeats = 4;
  const minPiece = Math.round(minPieceBeats * periodSamples);
  if (targetSamples < 2 * minPiece) {
    throw new Error(
      `targetDuration (${targetDuration}s) is too short for intro + outro (${round2((2 * minPiece) / sr)}s min)`,
    );
  }

  const segmentsOpt = clamp(Number(opts.segments ?? 50), 0, 100);
  const variationsOpt = clamp(Number(opts.variations ?? 50), 0, 100);
  const window = 1 + Math.round((7 * variationsOpt) / 100);
  let k = Math.min(
    1 + Math.floor(segmentsOpt / 34),
    Math.max(1, Math.round(Math.abs(targetSamples - len) / periodSamples)),
  );
  while (k > 1 && Math.floor(targetSamples / (k + 1)) < minPiece) k--;
  if (targetSamples > len) {
    const maxSpan = Math.max(Math.round(periodSamples), len - 2 * minPiece);
    while (
      k < 512 &&
      (targetSamples - len) / k > maxSpan * 0.9 &&
      Math.floor(targetSamples / (k + 2)) >= minPiece
    ) {
      k++;
    }
  }

  const jumpScore = (i, j) => {
    let s = 0;
    let cnt = 0;
    for (let d = 0; d < 4; d++) {
      if (i + d < m && j + d < m) {
        s += sim[(i + d) * m + (j + d)];
        cnt++;
      }
      if (i > d && j > d) {
        s += sim[(i - 1 - d) * m + (j - 1 - d)];
        cnt++;
      }
    }
    return cnt > 0 ? s / cnt : 0;
  };

  const closestBeat = (x) => {
    let lo = 0;
    let hi = m - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (beatSamples[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(x - beatSamples[lo - 1]) <= Math.abs(beatSamples[lo] - x)) {
      return lo - 1;
    }
    return lo;
  };

  const pieces = [];
  let src = 0;
  let out = 0;
  for (let jn = 0; jn < k; jn++) {
    const left = k - jn;
    const outLeft = targetSamples - out;
    const piece = Math.floor(outLeft / (left + 1));
    const srcLeft = len - src;
    const span = Math.floor((srcLeft - outLeft) / left);
    const ni = closestBeat(src + piece);
    const last = jn + 1 === k;

    let best = null;
    const loI = Math.max(0, ni - window);
    const hiI = Math.min(m - 1, ni + window);
    for (let i = loI; i <= hiI; i++) {
      if (beatSamples[i] - src < minPiece) continue;
      const nj = closestBeat(beatSamples[i] + span);
      const loJ = Math.max(0, nj - window);
      const hiJ = Math.min(m - 1, nj + window);
      for (let j = loJ; j <= hiJ; j++) {
        if (j === i || len - beatSamples[j] < minPiece) continue;
        if (beatSamples[j] > beatSamples[i] !== targetSamples < len) continue;
        const newOut = out + (beatSamples[i] - src);
        const restSrc = len - beatSamples[j];
        const err = targetSamples - newOut - restSrc;
        if (last) {
          if (Math.abs(err) > Math.max(1, halfBeat) * 2) continue;
        } else {
          const remOut = targetSamples - newOut;
          if (remOut < left * minPiece) continue;
          const rem = restSrc - remOut;
          if (
            Math.sign(rem) !== Math.sign(len - targetSamples) ||
            Math.abs(rem) < (left - 1) * periodSamples * 0.75
          ) {
            continue;
          }
        }
        const score = jumpScore(i, j);
        const keyErr = last ? Math.floor(Math.abs(err) / Math.max(1, halfBeat)) : 0;
        if (
          !best ||
          keyErr < best.keyErr ||
          (keyErr === best.keyErr && (score > best.score || (score === best.score && i < best.i)))
        ) {
          best = { score, keyErr, i, j };
        }
      }
    }
    if (!best) {
      throw new Error(`Could not find valid beat-aligned remix for targetDuration=${targetDuration}s`);
    }
    pieces.push({ src, len: beatSamples[best.i] - src, jumpScore: best.score });
    out += beatSamples[best.i] - src;
    src = beatSamples[best.j];
  }
  pieces.push({ src, len: len - src });
  return makeOutput(pieces);
};

const decimateSync = (x, d) => {
  if (x.length === 0 || d <= 1) return Float64Array.from(x);
  const factor = Math.min(d, x.length, 4096);
  const half = 8 * factor;
  const fc = 0.42 / factor;
  const tapCount = 2 * half + 1;
  const taps = new Float64Array(tapCount);
  let tapSum = 0;
  for (let k = 0; k < tapCount; k++) {
    const t = k - half;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * k) / (tapCount - 1)) +
      0.08 * Math.cos((4 * Math.PI * k) / (tapCount - 1));
    taps[k] = sinc * w;
    tapSum += taps[k];
  }
  if (tapSum !== 0) for (let k = 0; k < tapCount; k++) taps[k] /= tapSum;

  const outLen = Math.ceil(x.length / factor);
  const out = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const c = i * factor;
    const lo = Math.max(0, c - half);
    const hi = Math.min(x.length, c + half + 1);
    const k0 = lo - (c - half);
    let acc = 0;
    for (let idx = lo; idx < hi; idx++) {
      acc += x[idx] * taps[k0 + (idx - lo)];
    }
    out[i] = acc;
  }
  return out;
};

const normalizeZeroMeanUnitRms = (x) => {
  if (!x.length) return;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i];
  const mean = sum / x.length;
  let sq = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] - mean;
    x[i] = v;
    sq += v * v;
  }
  const rms = Math.sqrt(sq / x.length);
  if (rms > 1e-12) {
    const inv = 1 / rms;
    for (let i = 0; i < x.length; i++) x[i] *= inv;
  }
};

const gccPhatBeta = (a, b, n, beta, band) => {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < a.length; i++) re[i] = a[i];
  for (let i = 0; i < b.length; i++) im[i] = b[i];
  fftForward(re, im);

  const weigh = (k, xr, xi, yr, yi) => {
    const f = Math.min(k, n - k) / n;
    if (f < band[0] || f > band[1]) return [0, 0];
    const ar = 0.5 * (xr + yr);
    const ai = 0.5 * (xi + yi);
    const br = 0.5 * (xi - yi);
    const bi = -0.5 * (xr - yr);
    const rr = ar * br + ai * bi;
    const ri = ai * br - ar * bi;
    const mag = Math.hypot(rr, ri);
    if (mag <= 1e-30) return [0, 0];
    const w = mag ** -beta;
    return [rr * w, ri * w];
  };

  for (let k = 0; k <= n / 2; k++) {
    const j = (n - k) % n;
    const xkr = re[k];
    const xki = im[k];
    const xjr = re[j];
    const xji = im[j];
    const rk = weigh(k, xkr, xki, xjr, -xji);
    const rj = weigh(j, xjr, xji, xkr, -xki);
    re[k] = rk[0];
    im[k] = rk[1];
    re[j] = rj[0];
    im[j] = rj[1];
  }
  fftInverse(re, im);
  return re;
};

const corrAt = (r, lag) => {
  const n = r.length;
  return r[((lag % n) + n) % n];
};

export const findAudioSyncOffsetFromPcm = (aInput, bInput, sampleRate, opts = {}) => {
  const sr = Math.max(1, Math.round(sampleRate));
  const beta = opts.beta ?? opts.phatBeta ?? 0.75;
  const coarseRate = Math.max(500, opts.coarseRate ?? 8000);
  const maxCoarseSamples = Math.max(4096, opts.maxCoarseSamples ?? 1 << 22);
  const refineWindow = Math.max(256, opts.refineWindow ?? 1 << 17);
  const maxLagSamplesOpt =
    opts.maxLagSeconds !== undefined && opts.maxLagSeconds !== null
      ? Math.round(Math.abs(opts.maxLagSeconds) * sr)
      : opts.maxLagSamples !== undefined
        ? Math.abs(Math.trunc(opts.maxLagSamples))
        : null;

  const minLen = Math.max(64, Math.floor(sr / 10));
  if (aInput.length < minLen || bInput.length < minLen) {
    throw new Error("Audio signals too short for sync offset detection");
  }
  const energy = (x) => {
    let e = 0;
    for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    return e;
  };
  if (energy(aInput) < 1e-12 || energy(bInput) < 1e-12) {
    throw new Error("Silent audio signal cannot be synchronized");
  }

  const d = Math.max(
    1,
    Math.ceil(sr / coarseRate),
    Math.ceil((aInput.length + bInput.length) / maxCoarseSamples),
  );
  const normA = Float64Array.from(aInput);
  const normB = Float64Array.from(bInput);
  normalizeZeroMeanUnitRms(normA);
  normalizeZeroMeanUnitRms(normB);

  const ca = decimateSync(normA, d);
  const cb = decimateSync(normB, d);
  const la = ca.length;
  const lb = cb.length;
  const n = nextPowerOfTwo(la + lb);
  const rateC = sr / d;
  const band = [Math.min(40 / rateC, 0.05), d > 1 ? 0.4 : 0.5];
  const r = gccPhatBeta(ca, cb, n, beta, band);

  const minOverlap = Math.max(8, Math.min(Math.floor(rateC / 2), Math.floor(Math.min(la, lb) / 4)));
  const maxLagC = maxLagSamplesOpt !== null ? Math.floor(maxLagSamplesOpt / d) + 1 : null;
  const lo = -(lb - minOverlap);
  const hi = la - minOverlap;
  if (hi < lo) {
    throw new Error("Audio signals have insufficient overlap for sync");
  }

  let bestLag = 0;
  let bestVal = 0;
  let sum2 = 0;
  let count = 0;
  for (let l = lo; l <= hi; l++) {
    if (maxLagC !== null && Math.abs(l) > maxLagC) continue;
    const v = corrAt(r, l);
    sum2 += v * v;
    count++;
    if (Math.abs(v) > Math.abs(bestVal)) {
      bestVal = v;
      bestLag = l;
    }
  }
  if (count === 0 || bestVal === 0) {
    throw new Error("No correlation peak found within allowed sync lag range");
  }

  const rms = Math.max(1e-30, Math.sqrt(sum2 / count));
  const confidence = round2(Math.abs(bestVal) / rms);
  const guard = Math.max(2, Math.floor(rateC * 0.05));
  let second = 0;
  for (let l = lo; l <= hi; l++) {
    if (Math.abs(l - bestLag) <= guard) continue;
    if (maxLagC !== null && Math.abs(l) > maxLagC) continue;
    second = Math.max(second, Math.abs(corrAt(r, l)));
  }
  const distinct = second > 0 ? round2(Math.abs(bestVal) / second) : 9999;
  const inverted = bestVal < 0;
  const coarse = bestLag * d;

  const margin = 2 * d + 4;
  const fa = aInput.length;
  const fb = bInput.length;
  const ov0 = Math.max(0, -coarse);
  const ov1 = Math.min(fb, fa - coarse);
  if (ov1 - ov0 < 16) {
    return {
      offsetSeconds: coarse / sr,
      lagSamples: coarse,
      lagFine: coarse,
      confidence,
      distinct,
      inverted,
      reliable: confidence >= 8 && distinct >= 1.5,
      sampleRate: sr,
    };
  }

  const w = Math.min(ov1 - ov0, refineWindow);
  const hop = Math.max(1, Math.floor(w / 4));
  const prefixEnergy = (x) => {
    const p = new Float64Array(x.length + 1);
    let s = 0;
    for (let i = 0; i < x.length; i++) {
      s += x[i] * x[i];
      p[i + 1] = s;
    }
    return p;
  };
  const pa = prefixEnergy(aInput);
  const pb = prefixEnergy(bInput);
  let bestStart = ov0;
  let bestE = -1;
  for (let s = ov0; s + w <= ov1; s += hop) {
    const eb = pb[s + w] - pb[s];
    const ea = pa[s + coarse + w] - pa[s + coarse];
    const e = Math.min(ea, eb);
    if (e > bestE) {
      bestE = e;
      bestStart = s;
    }
  }

  const bw = Float64Array.from(bInput.subarray(bestStart, bestStart + w));
  const awLen = w + 2 * margin;
  const aw = new Float64Array(awLen);
  const aBase = bestStart + coarse - margin;
  for (let i = 0; i < awLen; i++) {
    const ai = aBase + i;
    aw[i] = ai >= 0 && ai < fa ? aInput[ai] : 0;
  }
  normalizeZeroMeanUnitRms(aw);
  normalizeZeroMeanUnitRms(bw);

  const n2 = nextPowerOfTwo(aw.length + bw.length);
  const r2 = gccPhatBeta(aw, bw, n2, beta, [20 / sr, 0.5]);
  let bl = 0;
  let bv = 0;
  for (let l = 0; l <= 2 * margin; l++) {
    const v = corrAt(r2, l);
    if (Math.abs(v) > Math.abs(bv)) {
      bv = v;
      bl = l;
    }
  }
  const signedVal = (l) => (bv < 0 ? -corrAt(r2, l) : corrAt(r2, l));
  const y0 = signedVal(bl - 1);
  const y1 = signedVal(bl);
  const y2 = signedVal(bl + 1);
  const den = y0 - 2 * y1 + y2;
  const frac = den < 0 ? clamp((0.5 * (y0 - y2)) / den, -0.5, 0.5) : 0;
  const lagFine = coarse + (bl - margin) + frac;
  const lagSamples = Math.round(lagFine);

  return {
    offsetSeconds: lagFine / sr,
    lagSamples,
    lagFine,
    confidence,
    distinct,
    inverted: bv < 0,
    reliable: confidence >= 8 && distinct >= 1.5,
    sampleRate: sr,
  };
};

export const findAudioSyncOffset = (refSource, targetSource, opts = {}) => {
  const load = (src, targetRate) => {
    if (typeof src === "string") {
      const pcm = decodeAudioPcm(src, { mono: true, targetSampleRate: targetRate });
      return { mono: pcm.channelData[0], sampleRate: pcm.sampleRate };
    }
    if (src?.channelData && src?.sampleRate) {
      return { mono: mixdownChannels(src.channelData), sampleRate: src.sampleRate };
    }
    throw new Error("findAudioSyncOffset requires audio paths or { channelData, sampleRate }");
  };

  let ref = load(refSource, opts.sampleRate);
  let target = load(targetSource, opts.sampleRate ?? ref.sampleRate);
  if (ref.sampleRate !== target.sampleRate) {
    const commonRate = opts.sampleRate ?? Math.min(ref.sampleRate, target.sampleRate);
    ref = load(refSource, commonRate);
    target = load(targetSource, commonRate);
  }
  return findAudioSyncOffsetFromPcm(ref.mono, target.mono, ref.sampleRate, opts);
};
