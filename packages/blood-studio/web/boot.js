import { start } from './host.js'
import { createPortals } from './portals.js'
import { bindTouchScroll, bindShortcuts } from './input.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const surface = document.getElementById('surface')
let app = null
let items = []

const query = new URLSearchParams(location.search)

async function record(uid) {
  const response = await fetch(`api/item?${new URLSearchParams({ uid })}`)
  if (!response.ok) throw Error(`no record ${uid} (${response.status})`)
  return (await response.json()).record
}

async function showCommand() {
  const uid = query.get('show')
  if (!uid) return null
  const motion = query.get('motion')
  return { type: 'show', record: await record(uid), options: motion ? { motion: await record(motion) } : {} }
}

const portals = createPortals(document.getElementById('portals'), {
  thumbUrl: index => `thumb/${items[index]?.id ?? index}`,
  show: showCommand().catch(error => {
    console.error(error)
    return null
  }),
  onViewerEvent: event => {
    if (event.type === 'error' || event.type === 'warning') queueMicrotask(() => status(`viewer: ${event.reason}`))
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
  if (!accepted) throw Error(`Blood rejected ${Object.keys(inbound)[0]}`)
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
  for (const effect of effects) perform(effect)
}

async function post(path, body) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) status(`${path} failed (${response.status})`)
}

function perform(effect) {
  const [kind, value] = Object.entries(effect)[0]
  if (kind === 'SetFavorite') post('api/favorite', value)
  else if (kind === 'SetNote') post('api/note', value)
  else if (kind === 'Copy') navigator.clipboard?.writeText(value.text).catch(error => status(`copy failed: ${error.name}`))
  else if (kind === 'Address' && location.hash !== `#/${value.path}`) history.pushState(null, '', `#/${value.path}`)
}

app = await start({
  onFrame(frame) {
    portals.sync(frame)
    queueMicrotask(() => app && drain())
  },
})

bindTouchScroll(surface, app.send)
bindShortcuts(app.send)
const route = () => push({ Route: { path: location.hash.replace(/^#\/?/, '') } })
addEventListener('popstate', route)
addEventListener('hashchange', route)

const catalog = await (await fetch('api/items')).json()
items = catalog.items
push({ Catalog: { items } })
if (location.hash) route()
document.documentElement.dataset.ready = 'true'

const events = new EventSource('api/events')
events.addEventListener('favorite', event => push({ Favorite: JSON.parse(event.data) }))
events.onopen = () => status('live')
events.onerror = () => status('offline')
