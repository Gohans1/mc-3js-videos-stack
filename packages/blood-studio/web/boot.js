import { start } from './host.js'
import { createPortals } from './portals.js'
import { bindTouchScroll, bindShortcuts } from './input.js'

const RETRY_MS = 2000
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const surface = document.getElementById('surface')
let app = null
let results = { generation: -1, pictures: [], uids: [], abort: new AbortController() }
let byPointer = false
let opening = new AbortController()

const portals = createPortals(document.getElementById('portals'), {
  pictureAt: index => results.pictures[index] ?? '',
  onViewerEvent: event => {
    if (event.type === 'warning') queueMicrotask(() => status(`viewer: ${event.reason}`))
  },
})

function withBuffer(length, use) {
  const { exports } = app.ui
  const pointer = exports.blood_alloc(length, 16) >>> 0
  if (!pointer) throw Error(`Wasm allocation failed (${length} bytes)`)
  try {
    return use(pointer)
  } finally {
    exports.blood_free(pointer, length)
  }
}

function push(inbound) {
  const bytes = encoder.encode(JSON.stringify(inbound))
  const accepted = withBuffer(bytes.length, pointer => {
    new Uint8Array(app.ui.exports.memory.buffer, pointer, bytes.length).set(bytes)
    return app.ui.exports.push_inbox(app.ui.handle, pointer, bytes.length)
  })
  if (!accepted) throw Error(`Blood rejected ${JSON.stringify(inbound).slice(0, 80)}`)
  app.send()
}

function status(text) {
  push({ Status: { text } })
}

function drain(capacity = 4096) {
  let needed = 0
  const effects = withBuffer(capacity, pointer => {
    needed = app.ui.exports.drain_outbox(app.ui.handle, pointer, capacity) >>> 0
    if (!needed || needed > capacity) return []
    return JSON.parse(decoder.decode(new Uint8Array(app.ui.exports.memory.buffer, pointer, needed)))
  })
  if (needed > capacity) return drain(needed)
  for (const effect of effects) {
    if (typeof effect === 'string') PERFORM[effect]({})
    else for (const [kind, value] of Object.entries(effect)) PERFORM[kind](value)
  }
}

async function readJson(path, signal) {
  const response = await fetch(path, { signal })
  if (!response.ok) throw Error(`${path} answered ${response.status}`)
  return response.json()
}

async function mark(change) {
  const response = await fetch('api/mark', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...change, by: 'human' }),
  })
  if (!response.ok) throw Error((await response.json()).message)
  push({ Item: { detail: await response.json() } })
}

async function load({ generation, offset, limit, path, q, fav, noted }) {
  if (generation !== results.generation) {
    results.abort.abort()
    results = { generation, pictures: [], uids: [], abort: new AbortController() }
    portals.renew()
  }
  const { signal } = results.abort
  const query = new URLSearchParams({ path, q, offset, limit })
  if (fav) query.set('fav', '1')
  if (noted) query.set('noted', '1')
  try {
    const page = await readJson(`api/items?${query}`, signal)
    if (generation !== results.generation) return
    page.items.forEach((row, i) => {
      results.pictures[offset + i] = row.picture
      results.uids[offset + i] = row.uid
    })
    push({ Rows: { generation, offset, total: page.total, items: page.items } })
  } catch (error) {
    if (signal.aborted) return
    status(error.message)
    setTimeout(() => push({ RowsFailed: { generation, offset } }), RETRY_MS)
  }
}

async function open({ uid }) {
  opening.abort()
  opening = new AbortController()
  const { signal } = opening
  portals.expect(uid, byPointer ? results.uids.indexOf(uid) : -1)
  try {
    const detail = await readJson(`api/item?${new URLSearchParams({ uid })}`, signal)
    push({ Item: { detail } })
    portals.show(detail)
  } catch (error) {
    if (!signal.aborted) status(error.message)
  }
}

const hashOf = path => `#/${encodeURIComponent(path).replaceAll('%2F', '/').replaceAll('%3A', ':')}`
const report = error => status(error.message)

const PERFORM = {
  Load: load,
  Open: open,
  Closed() {
    opening.abort()
    portals.clear()
  },
  SetFavorite: change => mark(change).catch(report),
  SetNote: change => mark(change).catch(report),
  Copy: ({ text }) => navigator.clipboard.writeText(text).then(() => push('Copied'), report),
  Address({ path }) {
    if (location.hash !== hashOf(path)) history.pushState(null, '', hashOf(path))
  },
}

app = await start({
  onFrame(frame) {
    for (const control of frame.controls) control.name ||= control.value
    portals.sync(frame)
    queueMicrotask(() => app && drain())
  },
})

addEventListener('pointerdown', () => { byPointer = true }, { capture: true })
addEventListener('keydown', () => { byPointer = false }, { capture: true })
if (document.activeElement === document.body) surface.focus({ preventScroll: true })
bindTouchScroll(surface, app.send)
bindShortcuts(app.send)
const route = () => push({ Route: { path: decodeURIComponent(location.hash.replace(/^#\/?/, '')) } })
addEventListener('popstate', route)

let version = 0
async function readFolders() {
  const index = await readJson('api/index')
  version = index.version
  push({ Folders: { tree: index.tree } })
}

async function catalogChanged(next) {
  if (next === version) return
  await readFolders()
  push('Changed')
}

if (location.hash) route()
await readFolders()
document.documentElement.dataset.ready = 'true'

const events = new EventSource('api/events')
events.addEventListener('mark', event => push({ Marked: JSON.parse(event.data) }))
events.addEventListener('hello', event => catalogChanged(JSON.parse(event.data).version).catch(report))
events.addEventListener('catalog', event => catalogChanged(JSON.parse(event.data).version).catch(report))
events.onopen = () => status('live')
events.onerror = () => status('offline')
