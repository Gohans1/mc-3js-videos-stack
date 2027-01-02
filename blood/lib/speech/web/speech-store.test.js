import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createStore } from './speech-store.js'

const real = {}
let store, parts, orders, isAway

const bytes = text => new TextEncoder().encode(text).buffer
const heard = { ms: 1000, spokenMs: 900, peak: 0.5 }

/** The computer's side: writes a piece only where it belongs, as `Place.keep` does. */
async function computer(_, { body }) {
  if (isAway) throw new TypeError('no net')
  const [what, order] = body === '"List"' ? ['List'] : Object.entries(JSON.parse(body))[0]
  orders.push(what)
  if (what === 'List') return Response.json({ takes: [], now: 0 })
  const key = `${order.id}/${order.part}`
  if (what === 'Keep') {
    const there = parts.get(key) ?? ''
    if (order.at <= there.length) parts.set(key, there.slice(0, order.at) + atob(order.data) + there.slice(order.at + atob(order.data).length))
    return Response.json({ bytes: (parts.get(key) ?? '').length })
  }
  if (!parts.size) return new Response('', { status: 404 })
  if (what === 'Look' && !orders.includes('End')) return Response.json({ stage: 'Open', text: '', why: 'Nothing', done: 0, parts: parts.size })
  if (what === 'Close') return Response.json({ bytes: order.sha256 ? order.bytes : parts.get(key).length })
  return Response.json({ stage: 'Ready', text: 'the text', why: 'Nothing', done: 7 })
}

// The browser's own box is full or broken in every test: then only the computer can have the sound.
beforeEach(() => {
  [parts, orders, isAway] = [new Map(), [], false]
  const document = new EventTarget()
  const fakes = {
    document,
    addEventListener() {},
    navigator: {},
    setInterval: () => 0,
    indexedDB: { open() {
      const asked = { error: new Error('no box') }
      queueMicrotask(() => asked.onerror())
      return asked
    } },
  }
  for (const name in fakes) {
    real[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true })
  }
  store = createStore({ fetchSpeech: computer, onChange() {} })
})
afterEach(() => {
  for (const name in real) real[name] ? Object.defineProperty(globalThis, name, real[name]) : delete globalThis[name]
})

/** A browser whose disk is full, with `row` from before. */
function fullBox(row) {
  const answer = result => {
    const asked = { result }
    queueMicrotask(() => asked.onsuccess())
    return asked
  }
  const stores = { takes: { getAll: () => answer([structuredClone(row)]) }, pieces: { getAll: () => answer([]) } }
  indexedDB.open = () => answer({ transaction(_, mode) {
    if (mode === 'readwrite') throw new DOMException('full', 'QuotaExceededError')
    return { objectStore: name => stores[name] }
  } })
  globalThis.IDBKeyRange ??= { bound() {} }
}

async function until(is) {
  for (let i = 0; i < 300 && !is(); i++) await Bun.sleep(10)
  expect(is()).toBeTruthy()
}

test('what is said without a net counts as unsaved, and arrives whole and in order when the net is back', async () => {
  const take = await store.begin('note')
  store.keep(take, 1, bytes('one '), heard)
  await until(() => store.lagOf(take) === 0)
  isAway = true
  store.keep(take, 1, bytes('two '), heard)
  store.keep(take, 1, bytes('three'), heard)
  await Bun.sleep(50)
  expect(store.lagOf(take)).toBeGreaterThan(40)
  isAway = false
  store.close(take, 1, heard)
  store.end(take)
  await until(() => take.isDone)
  expect(parts.get(`${take.id}/1`)).toBe('one two three')
  expect(take.text).toBe('the text')
})

test('a computer that lost the recording gets all of it again', async () => {
  const take = await store.begin('note')
  store.keep(take, 1, bytes('one '), heard)
  await until(() => store.lagOf(take) === 0)
  parts.clear()
  store.keep(take, 1, bytes('two'), heard)
  store.close(take, 1, heard)
  store.end(take)
  await until(() => take.isDone)
  expect(parts.get(`${take.id}/1`)).toBe('one two')
})

test('the end is told only after every part is there', async () => {
  const take = await store.begin('note')
  isAway = true
  store.keep(take, 1, bytes('one'), heard)
  store.keep(take, 2, bytes('two'), heard)
  store.close(take, 1, heard)
  store.close(take, 2, heard)
  store.end(take)
  isAway = false
  await until(() => take.isDone)
  expect(orders.filter(what => what === 'Close' || what === 'End')).toEqual(['Close', 'Close', 'End'])
})

test('a recording that goes on after the page was lost writes over nothing the browser had missed', async () => {
  const id = 'a'.repeat(32)
  parts.set(`${id}/1`, 'one').set(`${id}/2`, 'only the computer has this')
  fullBox({
    id, place: 'note', began: 1, heldAt: Date.now(), owes: [], text: '', isEnded: false, isEndTold: false, isDone: false, done: 0,
    parts: [{ ms: 1000, spokenMs: 900, peak: 0.5, isClosed: true, isThere: true }],
  })
  store = createStore({ fetchSpeech: computer, onChange() {} })
  await until(() => orders.filter(what => what === 'Close').length === 1)
  const take = await store.begin('note')
  expect(take.id).toBe(id)
  store.keep(take, take.parts.length + 1, bytes('three'), heard)
  store.close(take, take.parts.length, heard)
  store.end(take)
  await until(() => take.isDone)
  expect([1, 2, 3].map(part => parts.get(`${id}/${part}`))).toEqual(['one', 'only the computer has this', 'three'])
})
