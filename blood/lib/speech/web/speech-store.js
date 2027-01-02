// Keeps every second of a recording twice, in this browser and on the computer, and brings the computer what it lacks.
// A piece counts as kept only when the browser's disk or the computer's has confirmed it.

const BOX = 'speech'
/** A slow net has to bring one within the time for an answer. */
const SLICE = 24 * 1024
const ANSWER_WITHIN_MS = 15_000
const PAUSES_MS = [500, 1000, 2000, 4000, 8000, 15_000, 30_000]
const LOOKS_MS = [300, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000, 10_000, 30_000]
const ROUND_MS = 15_000
/** By then the computer mostly has the text of a part. */
const HEARD_AFTER_MS = 4000
const HELD_ELSEWHERE_MS = 2000
/** At 32 kbit/s. */
const BYTES_PER_MS = 4
const DAY_S = 86_400
const KEPT_S = 30 * DAY_S
/** So long after it broke off, a recording may still go on. */
const GOES_ON_WITHIN_MS = 10 * 60_000

const request = asked => new Promise((resolve, reject) => {
  asked.onsuccess = () => resolve(asked.result)
  asked.onerror = () => reject(asked.error)
})

function openBox() {
  const asked = indexedDB.open(BOX, 1)
  asked.onupgradeneeded = () => {
    asked.result.createObjectStore('takes', { keyPath: 'id' })
    asked.result.createObjectStore('pieces', { keyPath: ['id', 'part', 'n'] })
  }
  return request(asked)
}

const piecesOf = (id, part) => part ? IDBKeyRange.bound([id, part], [id, part, []]) : IDBKeyRange.bound([id], [id, []])

function joined(buffers) {
  const all = new Uint8Array(buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0))
  let at = 0
  for (const buffer of buffers) {
    all.set(new Uint8Array(buffer), at)
    at += buffer.byteLength
  }
  return all
}

const base64 = bytes => {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')

const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('')

/** `fetchSpeech(query, init)` reaches the program's `/api/speech`; `onChange` hears that the list may look different. */
export function createStore({ fetchSpeech, onChange }) {
  let box = null
  /** The browser closes it when its data is cleared; the next piece opens it again. */
  const opened = () => box ??= openBox().then(database => {
    database.onclose = () => { box = null }
    return database
  }).catch(error => {
    box = null
    throw error
  })
  /** The recordings this page looks after, by id. No other page does while it holds their locks. */
  const mine = new Map()
  /** Where the computer's time and its list were last heard. */
  let shelf = { takes: [], deleted: [], now: 0 }
  const sleepers = new Set()

  const nap = ms => new Promise(resolve => {
    const wake = () => {
      clearTimeout(timer)
      sleepers.delete(wake)
      resolve()
    }
    const timer = setTimeout(wake, ms)
    sleepers.add(wake)
  })
  const wakeAll = () => [...sleepers].forEach(wake => wake())

  async function order(body) {
    const response = await fetchSpeech('', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    })
    if (!response.ok) throw Object.assign(new Error(`speech: ${response.status}`), { status: response.status })
    return response.json()
  }

  // What the browser keeps -----------------------------------------------------------------------------------------

  /** What is written to the browser's box; the rest of a recording belongs to this page alone. */
  const rowOf = ({ id, place, began, parts, heldAt, isEnded, isEndTold, text, isDoubtful, isDone, done, owes, wasPut, isDeleted }) => ({
    id, place, began, heldAt, isEnded, isEndTold, text, isDoubtful, isDone, done, owes, wasPut, isDeleted,
    parts: parts.map(({ ms, spokenMs, peak, isClosed, isThere }) => ({ ms, spokenMs, peak, isClosed, isThere })),
  })

  async function write(use) {
    const database = await opened()
    const change = database.transaction(['takes', 'pieces'], 'readwrite', { durability: 'strict' })
    const finished = new Promise((resolve, reject) => {
      change.oncomplete = resolve
      change.onabort = () => reject(change.error)
    })
    use(change.objectStore('takes'), change.objectStore('pieces'))
    return finished
  }

  async function read(use) {
    const database = await opened()
    const look = database.transaction(['takes', 'pieces'])
    return use(look.objectStore('takes'), look.objectStore('pieces'))
  }

  const rows = () => read(takes => request(takes.getAll()))
  const isOver = take => take.isDeleted || take.isDone
  const lockName = id => `speech/${id}`

  /** Makes room: the oldest finished recording goes, and one that is not finished never does. */
  async function dropOldest() {
    const done = (await rows()).filter(row => isOver(row) && row.parts.every(part => part.isThere) && !mine.has(row.id))
    const oldest = done.sort((a, b) => a.began - b.began)[0]
    if (!oldest) return false
    await forget(oldest.id)
    return true
  }

  const forget = id => write((takes, pieces) => {
    takes.delete(id)
    pieces.delete(piecesOf(id))
  })

  async function writeOrMakeRoom(use) {
    for (;;) {
      try { return await write(use) } catch (error) {
        if (error?.name !== 'QuotaExceededError' || !await dropOldest()) throw error
      }
    }
  }

  const saveRow = take => writeOrMakeRoom(takes => takes.put(rowOf(take))).catch(() => {})

  async function bytesOf(take, part) {
    if (take.parts[part - 1]?.pieces) return joined(take.parts[part - 1].pieces)
    const found = await read((takes, pieces) => request(pieces.getAll(piecesOf(take.id, part))))
    // Behind a piece that is missing nothing can be used: the computer has it, or nobody.
    const hole = found.findIndex((piece, i) => piece.n !== i + 1)
    return joined((hole < 0 ? found : found.slice(0, hole)).map(piece => piece.data))
  }

  // Bringing it to the computer ------------------------------------------------------------------------------------

  /** One step towards the computer having everything. False when there is nothing left to do now. */
  async function step(take) {
    if (take.isLeft) {
      const { parts } = await order({ Look: { id: take.id } }).catch(error => {
        if (error.status === 404) return { parts: 0 }
        throw error
      })
      while (take.parts.length < parts) take.parts.push({ ms: 0, spokenMs: 0, peak: null, isClosed: true, isThere: false })
      take.isLeft = false
      await saveRow(take)
      return true
    }
    for (let number = 1; number <= take.parts.length; number++) {
      const part = take.parts[number - 1]
      if (part.isThere) continue
      const bytes = await bytesOf(take, number)
      const keep = async (at, piece) => (await order({ Keep: { id: take.id, part: number, at, place: take.place, data: base64(piece) } })).bytes
      if (part.sent === undefined) {
        const there = await keep(0, new Uint8Array())
        part.hasMoreThere = there > bytes.length
        part.sent = Math.min(there, bytes.length)
        if (part.hasMoreThere) part.ms = Math.max(part.ms, there / BYTES_PER_MS)
        return true
      }
      if (part.sent < bytes.length) {
        const end = Math.min(part.sent + SLICE, bytes.length)
        const have = await keep(part.sent, bytes.subarray(part.sent, end))
        part.sent = Math.min(have, end)
        return true
      }
      if (!part.isClosed) return false
      const { ms, spokenMs, peak } = part
      const { bytes: have } = await order({
        Close: {
          id: take.id, part: number, bytes: bytes.length, sha256: part.hasMoreThere ? '' : await sha256(bytes),
          ms: Math.round(ms), spoken_ms: Math.round(spokenMs), silent: isSilent(part),
        },
      })
      if (part.hasMoreThere || have === bytes.length) {
        part.isThere = true
        delete part.pieces
        await saveRow(take)
      } else part.sent = Math.min(have, bytes.length)
      return true
    }
    if (take.isEnded && !take.isEndTold) {
      hear(take, await order({ End: { id: take.id, parts: take.parts.length } }))
      take.isEndTold = true
      await saveRow(take)
      return true
    }
    if (take.owes.length) {
      const [what] = take.owes
      hear(take, await order({ [what]: { id: take.id } }))
      take.owes.shift()
      await saveRow(take)
      return true
    }
    return false
  }

  const isSilent = part => part.peak !== null && part.peak < QUIETEST

  function hear(take, { stage, text, why, done }) {
    take.why = why
    if (!take.isEnded || take.isDone || (stage !== 'Ready' && stage !== 'Doubtful')) return
    Object.assign(take, { text, done, isDone: true, isDoubtful: stage === 'Doubtful' })
  }

  /** Sends, then waits for the text; runs once for each recording, until nothing is left to do. */
  async function deliver(take) {
    take.wants = true
    if (take.isDelivering) return
    take.isDelivering = true
    let failures = 0
    let looks = 0
    while (take.wants && mine.has(take.id)) {
      take.wants = false
      try {
        while (await step(take)) heardBack(take)
        heardBack(take)
        failures = 0
        if (take.isEndTold && !take.isDone && !take.isDeleted) {
          await nap(LOOKS_MS[Math.min(looks++, LOOKS_MS.length - 1)])
          hear(take, await order({ Look: { id: take.id } }))
          heardBack(take)
          if (take.isDone) await saveRow(take)
          take.wants = true
        }
      } catch (error) {
        take.wants = true
        take.failingSince ??= performance.now()
        // The computer does not know it any more: it gets everything once again.
        if (error.status === 404) await startOver(take)
        settle(take)
        await nap(PAUSES_MS[Math.min(failures++, PAUSES_MS.length - 1)])
      }
      settle(take)
    }
    take.isDelivering = false
    if (isOver(take) && !take.owes.length) return letGo(take)
    if (!take.isLive && !take.isEnded) setTimeout(refresh, HEARD_AFTER_MS)
  }

  async function startOver(take) {
    take.isEndTold = false
    for (const part of take.parts) {
      part.isThere = false
      part.sent = 0
    }
    await saveRow(take)
  }

  function heardBack(take) {
    take.failingSince = undefined
    for (const piece of [...take.unsaved]) if (take.parts[piece.part - 1].isThere || take.parts[piece.part - 1].sent >= piece.end) take.unsaved.delete(piece)
    settle(take)
  }

  function settle(take) {
    for (const waiter of [...take.waiters]) waiter()
    onChange()
  }

  function letGo(take) {
    mine.delete(take.id)
    if (take.release) take.release()
    else onChange()
  }

  /** Holds the lock of a recording for as long as this page looks after it. False when another page does. */
  function lock(take, options = { ifAvailable: true }) {
    if (!navigator.locks) return Promise.resolve(true)
    return new Promise(resolve => {
      navigator.locks.request(lockName(take.id), options, held => {
        if (!held) return resolve(false)
        return new Promise(release => {
          take.release = release
          resolve(true)
        })
      }).then(onChange, () => resolve(false))
    })
  }

  /** With `isLeft` another page began it, and the computer may have parts that this browser could not keep. */
  const alive = (row, isLeft = false) => Object.assign(row, { isLeft, unsaved: new Set(), waiters: new Set(), why: 'Nothing', wants: false, isDelivering: false, failingSince: undefined })

  /** Takes over what a page left behind when it was closed or killed. */
  async function adopt() {
    const found = await rows().catch(() => [])
    for (const row of found) {
      if (mine.has(row.id)) continue
      if (isOver(row) && !row.owes.length) {
        if (shelf.now && row.done && shelf.now - row.done > KEPT_S) await forget(row.id).catch(() => {})
        continue
      }
      const take = alive(row, !row.isEndTold)
      if (!await lock(take)) continue
      const [now] = (await rows().catch(() => [])).filter(one => one.id === row.id)
      if (!now || mine.has(row.id)) {
        take.release?.()
        continue
      }
      Object.assign(take, now)
      mine.set(take.id, take)
      for (const part of take.parts) part.isClosed = true
      if (!take.isEnded) take.heldAt ??= Date.now()
      await saveRow(take)
      deliver(take)
    }
    for (const take of mine.values()) {
      if (take.isLive || take.isEnded || !take.heldAt) continue
      if (Math.abs(Date.now() - take.heldAt) > GOES_ON_WITHIN_MS) end(take)
    }
  }

  async function refresh() {
    try {
      shelf = await order('List')
      onChange()
    } catch {}
  }

  async function round() {
    await adopt()
    if (!document.hidden && shelf.takes.some(take => take.stage === 'Open' || take.stage === 'Waits')) await refresh()
  }
  const comeBack = () => {
    if (document.hidden) return
    wakeAll()
    adopt().then(refresh)
  }
  addEventListener('online', comeBack)
  addEventListener('pageshow', comeBack)
  document.addEventListener('visibilitychange', comeBack)
  setInterval(round, ROUND_MS)
  comeBack()

  function end(take) {
    take.isEnded = true
    take.isLive = false
    take.heldAt = undefined
    saveRow(take)
    deliver(take)
    wakeAll()
    onChange()
  }

  /** Has one more order carried out for a recording, whether this page looks after it or only the computer knows it. */
  async function tell(id, what, change) {
    let take = mine.get(id)
    if (!take) {
      const row = (await rows().catch(() => [])).find(one => one.id === id)
      if (!row) {
        await order({ [what]: { id } })
        return refresh()
      }
      take = alive(row, !row.isEndTold)
      if (!await lock(take, { signal: AbortSignal.timeout(HELD_ELSEWHERE_MS) })) throw new Error('another page looks after this recording')
      mine.set(id, take)
    }
    Object.assign(take, change)
    take.owes.push(what)
    await saveRow(take)
    wakeAll()
    await Promise.race([deliver(take), nap(1000)])
    return refresh()
  }

  return {
    /** A new recording for `place`, or the one that broke off there a moment ago, once it is known how many parts that has. */
    async begin(place) {
      const held = [...mine.values()].filter(take => take.place === place && take.heldAt && !take.isLeft && !take.isEnded && !take.isDeleted && Math.abs(Date.now() - take.heldAt) < GOES_ON_WITHIN_MS)
        .sort((a, b) => b.heldAt - a.heldAt)[0]
      const take = held ?? alive({ id: newId(), place, began: Date.now(), parts: [], owes: [], text: '', isEnded: false, isEndTold: false, isDone: false, isDoubtful: false, done: 0, wasPut: false, isDeleted: false })
      if (!held) {
        await lock(take)
        mine.set(take.id, take)
        navigator.storage?.persist?.().catch(() => {})
      }
      take.isLive = true
      take.heldAt = undefined
      return take
    },
    /** `heard` is what is known of the part by now: `{ ms, spokenMs, peak }`. */
    keep(take, number, data, heard) {
      let part = take.parts[number - 1]
      if (!part) {
        part = { pieces: [], sent: 0, isClosed: false, isThere: false }
        take.parts[number - 1] = part
      }
      Object.assign(part, heard)
      const n = part.pieces.push(data)
      const piece = { part: number, end: part.pieces.reduce((sum, { byteLength }) => sum + byteLength, 0), at: performance.now() }
      take.unsaved.add(piece)
      writeOrMakeRoom((takes, pieces) => {
        takes.put(rowOf(take))
        pieces.put({ id: take.id, part: number, n, data })
      }).then(() => take.unsaved.delete(piece), () => {})
      deliver(take)
    },
    close(take, number, heard) {
      const part = take.parts[number - 1]
      if (!part) return
      Object.assign(part, heard, { isClosed: true })
      saveRow(take)
      deliver(take)
    },
    /** It broke off, and may go on. */
    hold(take) {
      take.isLive = false
      take.heldAt = Date.now()
      if (!take.parts.length) return letGo(take)
      saveRow(take)
      deliver(take)
      onChange()
    },
    end(take) {
      if (take.parts.length) end(take)
      else letGo(take)
    },
    /** For how long the oldest piece that neither side has confirmed has been waiting. */
    lagOf: take => take.unsaved.size ? performance.now() - Math.min(...[...take.unsaved].map(piece => piece.at)) : 0,
    /** Resolves with true once there is a text, and with false when it will take a while. */
    settled(take, patienceMs, failingMs) {
      return new Promise(resolve => {
        const look = () => {
          const fails = take.failingSince !== undefined && performance.now() - Math.max(take.failingSince, asked) > failingMs
          if (!take.isDone && take.why === 'Nothing' && !fails && performance.now() < asked + patienceMs) return
          clearInterval(timer)
          take.waiters.delete(look)
          resolve(take.isDone)
        }
        const asked = performance.now()
        const timer = setInterval(look, 500)
        take.waiters.add(look)
        look()
      })
    },
    /** What waits for the person, the newest first. */
    async list() {
      const known = new Map(shelf.takes.map(take => [take.id, {
        id: take.id, place: take.place, began: take.began, ms: take.ms, parts: take.parts, text: take.text, why: take.why,
        isDone: take.stage === 'Ready' || take.stage === 'Doubtful', isDoubtful: take.stage === 'Doubtful', isWhole: take.is_whole, wasPut: take.was_put, isLive: take.is_live, isHere: false,
      }]))
      for (const row of await rows().catch(() => [...mine.values()])) {
        const take = mine.get(row.id) ?? row
        const there = known.get(row.id)
        // Another device, or the command, may have done something with it since.
        const isOut = !mine.has(row.id) && take.isDone && !take.owes.length
        if (take.isDeleted || (isOut && shelf.deleted.includes(row.id))) { known.delete(row.id); continue }
        const newer = isOut && there?.isDone ? there : null
        const isUnsent = take.parts.some(part => !part.isThere)
        const ms = take.parts.reduce((sum, part) => sum + part.ms, 0)
        known.set(row.id, {
          id: row.id, place: row.place, began: row.began, ms, parts: take.parts.length, text: newer?.text ?? (take.text || there?.text || ''), why: take.why ?? there?.why ?? 'Nothing',
          isDone: take.isDone || (there?.isDone ?? false), isDoubtful: (newer ?? take).isDoubtful, wasPut: take.wasPut || !!newer?.wasPut, isHere: true,
          isLive: mine.has(row.id) ? !!take.isLive : !take.isEnded && !!there?.isLive, isUnsent,
          isWhole: take.isDone || (!!there?.isWhole && !isUnsent && there.parts === take.parts.length),
        })
      }
      for (const { name } of (await navigator.locks?.query())?.held ?? []) {
        const id = name.replace('speech/', '')
        if (!mine.has(id)) known.delete(id)
      }
      return [...known.values()].sort((a, b) => b.began - a.began)
    },
    async soundOf({ id, parts }) {
      const sounds = []
      for (let part = 1; part <= parts; part++) {
        const here = await bytesOf(mine.get(id) ?? { id, parts: [] }, part).catch(() => new Uint8Array())
        if (here.length) sounds.push(new Blob([here], { type: 'audio/webm' }))
        else {
          const response = await fetchSpeech(`?${new URLSearchParams({ id, part })}`, { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) })
          if (response.ok) sounds.push(new Blob([await response.arrayBuffer()], { type: 'audio/webm' }))
        }
      }
      return sounds
    },
    put: id => tell(id, 'Put', { wasPut: true, isEnded: true }),
    remove: id => tell(id, 'Delete', { isDeleted: true }),
    restore: id => tell(id, 'Restore', { isDeleted: false }),
    again: id => tell(id, 'Again', { isDone: false, wasPut: false, why: 'Nothing' }),
    refresh,
  }
}

/** Sound whose loudest moment is softer than this holds no voice. */
export const QUIETEST = 0.003
