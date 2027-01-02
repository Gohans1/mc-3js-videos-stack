import { afterEach, beforeEach, expect, test } from 'bun:test'
import { openRecorder } from './speech-recorder.js'
import { spaced } from './speech.js'

const real = {}
let recorders = []

/** Chrome's recorder, which does only what a test tells it. */
class Recorder {
  state = 'inactive'
  start() { this.state = 'recording'; recorders.push(this) }
  stop() { this.state = 'inactive'; queueMicrotask(() => this.onstop()) }
  give(words, isReadable = true) {
    const data = new Blob([words])
    if (!isReadable) data.arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotReadableError'))
    this.ondataavailable({ data })
  }
}

beforeEach(() => {
  recorders = []
  const track = { stop() {} }
  const fakes = {
    navigator: { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } },
    MediaRecorder: Recorder,
    AudioContext: class { currentTime = 0; sampleRate = 48_000; state = 'running'; createMediaStreamSource() { return { connect() {} } } async close() {} },
    AnalyserNode: class { getFloatTimeDomainData() {} },
  }
  for (const name in fakes) {
    real[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true })
  }
})
afterEach(() => {
  for (const name in real) real[name] ? Object.defineProperty(globalThis, name, real[name]) : delete globalThis[name]
})

async function record() {
  const kept = [], ends = []
  let lose
  const lost = new Promise(resolve => { lose = resolve })
  const recorder = await openRecorder({
    onPiece: (_, data) => kept.push(new TextDecoder().decode(data)),
    onPart: (_, heard) => ends.push(heard),
    onLevel() {},
    onLost: () => lose('lost'),
  })
  return { recorder, kept, ends, lost }
}

test('a piece that cannot be read costs no other piece, and is told', async () => {
  const { kept, ends, lost } = await record()
  recorders[0].give('one')
  recorders[0].give('two', false)
  recorders[0].give('three')
  expect(await lost).toBe('lost')
  expect(kept).toEqual(['one', 'three'])
  expect(ends).toHaveLength(1)
})

test('a recorder that stops by itself is told, and its part is complete', async () => {
  const { kept, ends, lost } = await record()
  recorders[0].give('one')
  recorders[0].stop()
  expect(await lost).toBe('lost')
  expect(kept).toEqual(['one'])
  expect(ends).toHaveLength(1)
})

test('a recorder that gives nothing any more is told', async () => {
  const { lost } = await record()
  expect(await lost).toBe('lost')
}, 6000)

test('a recorder that the person stops is not lost, and sound whose loudness nobody measured is not called silent', async () => {
  const { recorder, ends, lost } = await record()
  recorders[0].give('one')
  await recorder.stop()
  expect(ends[0].peak).toBeNull()
  expect(await Promise.race([lost, Promise.resolve('fine')])).toBe('fine')
})

test('spoken words keep one space from the words around them', () => {
  expect(spaced('two', 'one', 'three')).toBe(' two ')
  expect(spaced('two', 'one ', '. three')).toBe('two')
  expect(spaced('two', '', '')).toBe('two')
})
