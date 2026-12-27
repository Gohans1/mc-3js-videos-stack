/** The browser's share of `blood/lib/alive`: its clock, its questions to the server and the drafts it keeps. */
const TICK_MS = 1000
const ANSWER_WITHIN_MS = 2000
const PREFIX = 'blood-studio/draft/'
/** Without locks between tabs, a draft untouched for this long belongs to a tab that is gone. */
const LEFT_BEHIND_MS = 60_000

/** Milliseconds of the clock on the person's wall. */
const now = () => Date.now() - new Date().getTimezoneOffset() * 60_000

/**
 * `begin` starts the clock and puts the first question, `ask` is for the effect of that name, and `wake`
 * for any sign that the server came or went.
 */
export function watchServer(push) {
  let timer = 0
  let last = 0
  const tick = () => {
    last = Date.now()
    push({ Tick: { now: now() } })
  }
  const wake = () => push({ Woke: { now: now() } })
  const seen = () => {
    clearInterval(timer)
    timer = 0
    if (document.hidden) return
    timer = setInterval(tick, TICK_MS)
    last = Date.now()
    wake()
  }
  document.addEventListener('visibilitychange', seen)
  document.addEventListener('resume', seen)
  for (const sign of ['pageshow', 'focus', 'online', 'offline']) addEventListener(sign, seen)
  // A phone may freeze the timers without a word; then the first touch or key asks.
  const late = () => { if (Date.now() - last > 3 * TICK_MS) seen() }
  addEventListener('pointerdown', late, { capture: true })
  addEventListener('keydown', late, { capture: true })

  let question = 0
  async function ask() {
    const mine = ++question
    let beat = null
    try {
      const response = await fetch('api/alive', { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_WITHIN_MS) })
      if (response.ok) beat = await response.json()
    } catch {}
    // A later question knows better.
    if (mine === question) push(beat ? { Heard: { now: now(), beat } } : { Missed: { now: now() } })
  }
  return { begin: seen, ask, wake }
}

const BOX = 'blood-studio'
/** More letters than this go to the database. */
const LARGE = 200_000

let box = null
function openBox() {
  box ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(BOX, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('drafts')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return box
}

async function inBox(mode, use) {
  const database = await openBox()
  return new Promise((resolve, reject) => {
    const work = database.transaction('drafts', mode)
    const request = use(work.objectStore('drafts'))
    work.oncomplete = () => resolve(request.result)
    work.onabort = work.onerror = () => reject(work.error)
  })
}

const lockOf = tab => `blood-studio tab ${tab}`

/** Holds a name for as long as this tab lives; false when another tab has it. */
const hold = tab => new Promise(done => {
  navigator.locks.request(lockOf(tab), { ifAvailable: true }, lock => {
    done(!!lock)
    return lock && new Promise(() => {})
  }).catch(() => done(true))
})

/** A name that a reload keeps. A duplicated tab copies it, and takes another. */
async function ownName() {
  const kept = sessionStorage.getItem('tab')
  if (kept && (!navigator.locks || await hold(kept))) return kept
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('')
  sessionStorage.setItem('tab', fresh)
  if (navigator.locks) await hold(fresh)
  return fresh
}

/**
 * Drafts by tab, so that two tabs do not write over each other. `restore` gives back this tab's own
 * and those of tabs that are gone. A browser that stores nothing still holds them on the page. Those with
 * pictures in them are too large for `localStorage` and lie in a database; `notKept` hears of one that
 * found no room there either.
 */
export async function openDrafts(notKept = () => {}) {
  let tab = ''
  try { tab = await ownName() } catch {}
  /** Keys known to lie in the database. */
  const boxed = new Set()
  const keyOf = id => `${PREFIX}${tab}/${id}`

  function keep({ id, draft }) {
    const key = keyOf(id)
    const kept = { at: Date.now(), draft }
    const large = draft.length > LARGE
    try {
      if (draft && !large) localStorage.setItem(key, JSON.stringify(kept))
      else localStorage.removeItem(key)
    } catch (error) {
      console.warn(`This browser keeps no drafts: ${error.message}`)
    }
    if (large) inBox('readwrite', box => box.put(kept, key)).catch(() => notKept(id))
    else if (boxed.has(key)) inBox('readwrite', box => box.delete(key)).catch(() => {})
    if (large) boxed.add(key)
    else boxed.delete(key)
  }

  /** Every draft there is, by its key. */
  async function all() {
    const out = Object.keys(localStorage).filter(key => key.startsWith(PREFIX)).map(key => [key, JSON.parse(localStorage.getItem(key))])
    if (!(await indexedDB.databases()).some(({ name }) => name === BOX)) return out
    const keys = await inBox('readonly', box => box.getAllKeys())
    const values = await inBox('readonly', box => box.getAll())
    keys.forEach((key, i) => {
      boxed.add(key)
      out.push([key, values[i]])
    })
    return out
  }

  async function abandoned(owner, at) {
    if (!navigator.locks) return Date.now() - at > LEFT_BEHIND_MS
    const { held } = await navigator.locks.query()
    return !held.some(lock => lock.name === lockOf(owner))
  }

  async function restore(take) {
    try {
      const found = await all()
      const own = new Set(found.map(([key]) => key))
      for (const [key, { at, draft }] of found) {
        const [owner, ...rest] = key.slice(PREFIX.length).split('/')
        const id = rest.join('/')
        if (owner !== tab) {
          if (!await abandoned(owner, at)) continue
          // Two drafts of one note: this tab's own stays, the other waits for the next start.
          if (own.has(keyOf(id))) continue
          keep({ id, draft })
          localStorage.removeItem(key)
          if (boxed.delete(key)) await inBox('readwrite', box => box.delete(key))
        }
        take(draft, id)
      }
    } catch (error) {
      console.warn(`The drafts of before could not be read: ${error.message}`)
    }
  }
  return { keep, restore }
}
