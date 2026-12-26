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
 * and those of tabs that are gone. A browser that stores nothing still holds them on the page.
 */
export async function openDrafts() {
  let tab = ''
  try { tab = await ownName() } catch {}
  const keyOf = id => `${PREFIX}${tab}/${id}`

  function keep({ id, draft }) {
    try {
      if (draft) localStorage.setItem(keyOf(id), JSON.stringify({ at: Date.now(), draft }))
      else localStorage.removeItem(keyOf(id))
    } catch (error) {
      console.warn(`This browser keeps no drafts: ${error.message}`)
    }
  }

  async function abandoned(owner, at) {
    if (!navigator.locks) return Date.now() - at > LEFT_BEHIND_MS
    const { held } = await navigator.locks.query()
    return !held.some(lock => lock.name === lockOf(owner))
  }

  async function restore(take) {
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(PREFIX)) continue
        const [owner, ...rest] = key.slice(PREFIX.length).split('/')
        const { at, draft } = JSON.parse(localStorage.getItem(key))
        if (owner !== tab) {
          if (!await abandoned(owner, at)) continue
          const id = rest.join('/')
          // Two drafts of one note: this tab's own stays, the other waits for the next start.
          if (localStorage.getItem(keyOf(id))) continue
          keep({ id, draft })
          localStorage.removeItem(key)
        }
        take(draft)
      }
    } catch (error) {
      console.warn(`The drafts of before could not be read: ${error.message}`)
    }
  }
  return { keep, restore }
}
