import { start } from './host.js'
import { createPortals } from './portals.js'
import { openDrafts, watchServer } from './alive.js'
import { bindTouchScroll, bindShortcuts } from './input.js'

const RETRY_MS = 2000
/** What `push_inbox` answers; anything else was taken and changes nothing on the screen. */
const REJECTED = 0
const CHANGED = 2
const COUNT_AGAIN_MS = 300
/** Longer than the server waits for a file that another program holds. */
const SAVE_WITHIN_MS = 8000
const NO_CLIPBOARD = 'Nothing was copied. Allow this page to use the clipboard, then copy again.'
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const surface = document.getElementById('surface')
let app = null
// What is at each place of the results; a place out of date is one no card shows.
const pictures = []
const uids = []
let asked = { generation: -1, answered: false, abort: new AbortController() }
let byPointer = false
let opening = new AbortController()

const portals = createPortals(document.getElementById('portals'), {
  pictureAt: index => pictures[index] ?? '',
  uidAt: index => uids[index],
  onViewerEvent: event => {
    if (event.type === 'warning') console.warn(`viewer: ${event.reason}`)
  },
  onFailure: report,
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
  const taken = withBuffer(bytes.length, pointer => {
    new Uint8Array(app.ui.exports.memory.buffer, pointer, bytes.length).set(bytes)
    return app.ui.exports.push_inbox(app.ui.handle, pointer, bytes.length)
  })
  if (taken === REJECTED) throw Error(`Blood rejected ${JSON.stringify(inbound).slice(0, 80)}`)
  if (taken === CHANGED) app.send()
  else drain()
}

let troubled = false
/** Stays until somebody closes it or something loads again. */
function tell(text) {
  troubled = text !== ''
  push({ Trouble: { text } })
}

function report(error) {
  // `fetch` throws this when nothing answers at all.
  if (error instanceof TypeError) return server.wake()
  tell(error.message)
}

function measureFonts() {
  const ink = document.createElement('canvas').getContext('2d')
  const advances = weight => {
    ink.font = `${weight} 100px system-ui,sans-serif`
    return Array.from({ length: 95 }, (_, i) => ink.measureText(String.fromCharCode(32 + i)).width / 100)
  }
  push({ Fonts: { regular: advances(400), semibold: advances(600) } })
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
  if (!response.ok) throw Error(`Unable to load this (${response.status}). Reload the page to try again.`, { cause: response.status })
  if (troubled) tell('')
  return response.json()
}

/** The server's own words when it has some. */
async function reasonIn(response) {
  const said = await response.json().catch(() => null)
  return said?.message ?? `the server answers ${response.status}`
}

async function mark(change) {
  const response = await fetch('api/mark', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...change, by: 'human' }),
    signal: AbortSignal.timeout(SAVE_WITHIN_MS),
  })
  if (response.ok) push({ Item: { detail: await response.json() } })
  return response
}

async function setFavorite(change) {
  let why = ''
  try {
    const response = await mark(change)
    if (response.ok) return
    why = await reasonIn(response)
  } catch {}
  push({ FavoriteFailed: { ...change, why } })
}

async function setNote(change) {
  const { uid } = change
  try {
    const response = await mark(change)
    if (response.ok) return
    if (response.status === 404) return push({ NoteGone: { uid } })
    if (response.status === 412) return push({ NoteChanged: { uid, theirs: (await response.json()).theirs } })
    push({ NoteRefused: { uid, why: await reasonIn(response) } })
  } catch {
    push({ NoteLost: { uid } })
  }
}

async function load({ generation, offset, limit, path, q, fav, noted }) {
  if (generation !== asked.generation) {
    asked.abort.abort()
    asked = { generation, answered: false, abort: new AbortController() }
  }
  const { signal } = asked.abort
  const query = new URLSearchParams({ path, q, offset, limit })
  if (fav) query.set('fav', '1')
  if (noted) query.set('noted', '1')
  try {
    const page = await readJson(`api/items?${query}`, signal)
    if (generation !== asked.generation) return
    if (!asked.answered) portals.renew()
    asked.answered = true
    page.items.forEach((row, i) => {
      pictures[offset + i] = row.picture
      uids[offset + i] = row.uid
    })
    push({ Rows: { generation, offset, total: page.total, items: page.items } })
  } catch (error) {
    if (signal.aborted) return
    report(error)
    setTimeout(() => push({ RowsFailed: { generation, offset } }), RETRY_MS)
  }
}

async function open({ uid }) {
  opening.abort()
  opening = new AbortController()
  const { signal } = opening
  portals.expect(uid, byPointer)
  try {
    const detail = await readJson(`api/item?${new URLSearchParams({ uid })}`, signal)
    push({ Item: { detail } })
    portals.show(detail)
  } catch (error) {
    if (!signal.aborted) report(error)
  }
}

const hashOf = path => `#/${encodeURIComponent(path).replaceAll('%2F', '/').replaceAll('%3A', ':')}`

const PERFORM = {
  Load: load,
  Open: open,
  Closed() {
    opening.abort()
    portals.clear()
  },
  SetFavorite: setFavorite,
  SetNote: setNote,
  Ask: () => server.ask(),
  Title({ text }) { document.title = text },
  Announce: ({ text, urgent }) => app.announce(text, !urgent),
  Keep: draft => drafts.keep(draft),
  KeepLook({ light }) {
    const look = light ? 'light' : 'dark'
    wear(look)
    try { localStorage.setItem('blood-studio/look', look) } catch (error) { console.warn(`This browser keeps no choice of colours: ${error.message}`) }
  },
  Copy: ({ text }) => navigator.clipboard.writeText(text).then(() => push('Copied'), () => report(Error(NO_CLIPBOARD))),
  Visit: ({ url }) => { window.open(url, '_blank', 'noopener') },
  Address({ path }) {
    if (location.hash !== hashOf(path)) history.pushState(null, '', hashOf(path))
  },
}

const drafts = await openDrafts()

app = await start({
  onFrame(frame) {
    for (const control of frame.controls) control.name ||= control.value
    portals.sync(frame)
    queueMicrotask(() => app && drain())
  },
})

const server = watchServer(push)
server.begin()
await drafts.restore(draft => push({ Restored: { draft } }))

// The browser keeps showing where the keyboard is after a click that follows typing.
const usesPointer = yes => {
  byPointer = yes
  surface.toggleAttribute('data-pointer', yes)
}
addEventListener('pointerdown', () => usesPointer(true), { capture: true })
addEventListener('keydown', () => usesPointer(false), { capture: true })
if (document.activeElement === document.body) surface.focus({ preventScroll: true })
bindTouchScroll(surface, app.send)
bindShortcuts(surface, app.send)
/** An address nobody can read opens the start, like one that names nothing. */
function route() {
  let path = ''
  try {
    path = decodeURIComponent(location.hash.replace(/^#\/?/, ''))
  } catch {}
  push({ Route: { path } })
}
addEventListener('popstate', route)

async function readFolders() {
  const { version, tree, favorites, noted, reading } = await readJson('api/index')
  push({ Folders: { tree, favorites, noted, reading } })
  return version
}

push({ Look: { light: document.documentElement.dataset.look === 'light' } })
measureFonts()
if (location.hash) route()
// Nothing here waits for the folders. Without an answer, the first event names a version that is not
// this one, and they are read then.
let version
const firstFolders = readFolders().then(read => { version = read }).catch(report)

async function catalogChanged(next) {
  await firstFolders
  if (next === version) return
  version = await readFolders()
  push('Changed')
}

let counting = 0
function marked(event) {
  push({ Marked: JSON.parse(event.data) })
  clearTimeout(counting)
  counting = setTimeout(() => readFolders().catch(report), COUNT_AGAIN_MS)
}

let agent
/** The page for scripts and agents, read by the first who asks: `(await bloodStudio()).find_items(…)`. */
globalThis.bloodStudio = () => agent ??= import('./agent.js').then(({ connectAgent }) => connectAgent({
  viewer: portals.viewer,
  readJson,
  goTo: uid => { location.hash = hashOf(`item/${uid}`) },
  modelContext: document.modelContext,
}))
if (document.modelContext) globalThis.bloodStudio().catch(report)

document.documentElement.dataset.ready = 'true'

function listen() {
  const events = new EventSource('api/events')
  events.addEventListener('mark', marked)
  events.addEventListener('hello', event => catalogChanged(JSON.parse(event.data).version).catch(report))
  events.addEventListener('catalog', event => catalogChanged(JSON.parse(event.data).version).catch(report))
  events.onopen = () => server.wake()
  events.onerror = () => {
    server.wake()
    // The browser tries again by itself, but not after an answer that was no event stream.
    if (events.readyState === EventSource.CLOSED) setTimeout(listen, RETRY_MS)
  }
}

listen()
