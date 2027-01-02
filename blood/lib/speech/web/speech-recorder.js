// The microphone: records in parts, each a whole file of its own, and says how loud it is.

const PIECE_MS = 1000
const TICK_MS = 50
const BLOCK_S = 0.02
const WINDOW = 32_768
const BITS_PER_SECOND = 32_000
const TYPE = 'audio/webm;codecs=opus'
/** From this length on a part ends at the next pause, so that its text is made while the person speaks on. */
const PART_MS = 120_000
const PAUSE_MS = 400
/** A phone that gives the microphone to a call goes on "recording" with samples of exactly nothing. */
const NOTHING = 3e-5
const DEAF_AFTER_MS = 5000
/** So long without a piece, and the recorder is dead. A page that was held up counts as one short wait. */
const STALLED_MS = 2500
const HELD_UP_MS = 500
const STOPS_WITHIN_MS = 3000
const SOFTEST_VOICE = 0.005
const FLOOR_RISES = 0.002
/** Of a page out of sight only a share of the sound is measured. With less than this nobody can say that it was silent. */
const MEASURED_ENOUGH = 0.9

const SOUND = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true }

export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && !!globalThis.MediaRecorder?.isTypeSupported(TYPE)

/**
 * Opens the microphone and begins. It asks for the permission first, and rejects as `getUserMedia` does.
 *
 * `onPiece(part, data, heard)` gets the sound once a second and `onPart(part, heard)` the end of each part, where `part` is an
 * object that stands for it. `onLevel({ rms, isVoice, isDeaf })` comes twenty times a second. `onLost()` says that
 * nothing is recorded any more, though nobody stopped it: the microphone is gone, or the recorder failed.
 */
export async function openRecorder({ onPiece, onPart, onLevel, onLost }) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: SOUND })
  const [track] = stream.getAudioTracks()
  const context = new AudioContext()
  const analyser = new AnalyserNode(context, { fftSize: WINDOW })
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(WINDOW)
  const live = new Set()
  let current = null
  let isOver = false
  let heardUntil = context.currentTime
  let soundAt = performance.now()
  let quietMs = 0
  let floor = SOFTEST_VOICE
  let tickedAt = performance.now()

  function beginPart() {
    const recorder = new MediaRecorder(stream, { mimeType: TYPE, audioBitsPerSecond: BITS_PER_SECOND })
    const part = { ms: 0, measuredMs: 0, spokenMs: 0, peak: null, waitedMs: 0 }
    let isAsked = false
    const began = performance.now()
    let order = Promise.resolve()
    const heard = () => {
      const share = Math.min(1, part.measuredMs / Math.max(1, part.ms))
      return { ms: part.ms, spokenMs: share && part.spokenMs / share, peak: share < MEASURED_ENOUGH ? null : part.peak }
    }
    const length = () => { part.ms = performance.now() - began }
    part.stopped = new Promise(resolve => {
      recorder.ondataavailable = ({ data }) => {
        part.waitedMs = 0
        if (!data.size) return
        if (recorder.state !== 'inactive') length()
        order = order.then(async () => onPiece(part, await data.arrayBuffer(), heard())).catch(() => { fail() })
      }
      recorder.onerror = fail
      recorder.onpause = fail
      recorder.onstop = () => {
        order = order.then(resolve)
        if (!isAsked) fail()
      }
    })
    part.end = () => {
      if (live.delete(part)) onPart(part, heard())
    }
    part.stopped.then(part.end)
    part.stop = () => {
      isAsked = true
      if (recorder.state === 'inactive') return
      length()
      recorder.stop()
    }
    recorder.start(PIECE_MS)
    live.add(part)
    current = part
    return part
  }

  function listen() {
    current.waitedMs += Math.min(performance.now() - tickedAt, HELD_UP_MS)
    tickedAt = performance.now()
    if (current.waitedMs > STALLED_MS) return fail()
    analyser.getFloatTimeDomainData(samples)
    const now = context.currentTime
    const block = Math.round(context.sampleRate * BLOCK_S)
    const blocks = Math.min(Math.floor((now - heardUntil) * context.sampleRate / block), Math.floor(WINDOW / block))
    if (now - heardUntil > WINDOW / context.sampleRate) heardUntil = now
    else heardUntil += blocks * block / context.sampleRate
    let loudest = 0
    let isVoice = false
    for (let left = blocks; left > 0; left--) {
      let sum = 0
      let top = 0
      for (let i = WINDOW - left * block; i < WINDOW - (left - 1) * block; i++) {
        sum += samples[i] ** 2
        top = Math.max(top, Math.abs(samples[i]))
      }
      const rms = Math.sqrt(sum / block)
      if (top > NOTHING) soundAt = performance.now()
      floor = rms < floor ? rms : floor + (rms - floor) * FLOOR_RISES
      const isSpoken = rms > Math.max(SOFTEST_VOICE, floor * 3)
      quietMs = isSpoken ? 0 : quietMs + BLOCK_S * 1000
      current.measuredMs += BLOCK_S * 1000
      current.peak = Math.max(current.peak ?? 0, rms)
      if (isSpoken) current.spokenMs += BLOCK_S * 1000
      loudest = Math.max(loudest, rms)
      isVoice ||= isSpoken
    }
    if (context.state !== 'running') context.resume().catch(() => {})
    onLevel({ rms: loudest, isVoice, isDeaf: performance.now() - soundAt > DEAF_AFTER_MS })
    if (!isOver && quietMs >= PAUSE_MS && performance.now() - beganAt > PART_MS) {
      const before = current
      beganAt = performance.now()
      beginPart()
      before.stop()
    }
  }

  let beganAt = performance.now()
  beginPart()
  const ticking = setInterval(listen, TICK_MS)

  async function stop() {
    if (!isOver) {
      isOver = true
      clearInterval(ticking)
      for (const part of live) part.stop()
      // The sound that is still inside the recorder comes before the microphone is given back.
      await Promise.race([Promise.all([...live].map(part => part.stopped)), new Promise(resolve => setTimeout(resolve, STOPS_WITHIN_MS))])
      for (const part of live) part.end()
      for (const one of stream.getTracks()) one.stop()
      context.close().catch(() => {})
    }
  }

  async function fail() {
    if (isOver) return
    await stop()
    onLost()
  }
  track.onended = fail

  return { stop }
}
