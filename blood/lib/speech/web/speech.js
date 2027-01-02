// The microphone button: press, speak, press, and the words stand where the caret was. One for a page:
//
//   const mic = createMic({ language, onStart, onBusy, fetchSpeech })
//   place.append(mic.element)
//   mic.follow(fieldTarget('the name of this note', textarea))   // null when no field is open
//   mic.speaks('vi')                                             // when the page changes its language
//
// While `onBusy(true)` holds the page must not load itself anew: that would end the recording without a word.
// Moving on to another place ends the recording. Its text then waits in the list instead of going into another field.

import { canRecord, openRecorder } from './speech-recorder.js'
import { createStore } from './speech-store.js'

const LEFT_AFTER_MS = 400
/** A microphone that fails sooner is not opened once more. */
const LASTS_MS = 3000
const OPENS_WITHIN_MS = 5000
/** As long as a phone waits for its own menu. */
const HELD_MS = 500
const UNSAVED_MS = 2500
const UNSAVABLE_MS = 5000
const PATIENCE_MS = 30_000
const FAILING_MS = 6000
const SAYS_FOR_MS = 7000
const SHOWN = 30
const BARS = 5
const BAR_EVERY_MS = 90
const EDGE = 8
const SOFT_DB = -50
const LOUD_DB = -6

const SAYS = {
  en: {
    speak: 'Speak', stop: 'Stop and write it down', starting: 'Starting', finishing: 'Writing it down', kept: 'Recordings', waiting: n => `${n} recording${n === 1 ? '' : 's'} waiting`,
    denied: 'The microphone is blocked. Allow it for this page, then press again.', none: 'No microphone was found. Connect one, then press again.',
    taken: 'The microphone cannot be used now. Is a call or another program holding it?', unable: 'This browser cannot record.',
    deaf: 'No sound arrives. Is the microphone muted?', unsavable: 'Stopped: what you say cannot be saved now.',
    left: 'Stopped when you left. All is kept. Press to go on.', lost: 'The microphone is gone. All is kept. Press to go on.', silent: 'No voice was heard.',
    later: 'All is kept. The text comes by itself.', elsewhere: 'The text waits here, above the microphone.', doubtful: 'Some words may be missing. The sound is kept.',
    NoKey: 'The computer has no Google key', BadKey: 'Google does not take the key', Limit: 'Google’s limit is reached', Net: 'Google cannot be reached', Google: 'Google has a fault', Disk: 'The computer’s disk has a fault',
    nothing: 'No recordings yet', unsent: 'Not on the computer yet', writing: 'Waits for the text', empty: 'No voice was heard', missing: 'Some words may be missing',
    listen: 'Listen', quiet: 'Stop', again: 'Text again', put: 'Put in', remove: 'Delete', removed: 'Deleted', undo: 'Undo', failed: 'That did not work. Try again.',
  },
  vi: {
    speak: 'Nói', stop: 'Dừng và viết ra chữ', starting: 'Đang bật', finishing: 'Đang viết ra chữ', kept: 'Bản ghi', waiting: n => `${n} bản ghi đang chờ`,
    denied: 'Micro đang bị chặn. Hãy cho phép trang này dùng micro rồi bấm lại.', none: 'Không thấy micro nào. Hãy cắm micro rồi bấm lại.',
    taken: 'Chưa dùng được micro. Có cuộc gọi hay chương trình khác đang giữ nó không?', unable: 'Trình duyệt này không ghi âm được.',
    deaf: 'Không có tiếng nào vào. Micro có đang tắt tiếng không?', unsavable: 'Đã dừng: lúc này không lưu được lời bạn nói.',
    left: 'Đã dừng khi bạn rời đi. Lời đã nói còn nguyên. Bấm để nói tiếp.', lost: 'Mất micro. Lời đã nói còn nguyên. Bấm để nói tiếp.', silent: 'Không nghe thấy tiếng nói.',
    later: 'Lời đã nói còn nguyên. Chữ sẽ tự đến sau.', elsewhere: 'Chữ đang chờ ở đây, phía trên micro.', doubtful: 'Có thể thiếu vài chữ. Bản ghi vẫn còn.',
    NoKey: 'Máy tính chưa có khóa Google', BadKey: 'Google không nhận khóa', Limit: 'Đã hết lượt của Google', Net: 'Không gọi được Google', Google: 'Google đang lỗi', Disk: 'Ổ đĩa máy tính đang lỗi',
    nothing: 'Chưa có bản ghi nào', unsent: 'Chưa gửi tới máy tính', writing: 'Đang chờ chữ', empty: 'Không nghe thấy tiếng nói', missing: 'Có thể thiếu vài chữ',
    listen: 'Nghe', quiet: 'Dừng', again: 'Gửi lại', put: 'Chèn', remove: 'Xóa', removed: 'Đã xóa', undo: 'Hoàn tác', failed: 'Chưa làm được. Hãy thử lại.',
  },
}

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5"/></svg>'

const isLeftByHiding = () => matchMedia('(pointer: coarse)').matches || !!window.chrome?.webview
const lengthOf = ms => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
const make = (tag, className, props) => Object.assign(document.createElement(tag), { className, ...props })
const buzz = () => navigator.vibrate?.([80, 60, 80])

/** With a space where the words around it need one. */
export function spaced(text, before, after) {
  const start = before && !/[\s([{“‘"'/]$/u.test(before) ? ' ' : ''
  const end = after && !/^[\s.,;:!?)\]}”’"']/u.test(after) ? ' ' : ''
  return start + text + end
}

/** A plain text field as a place to speak into. `name` tells it from every other field and stays the same after a reload. */
export const fieldTarget = (name, field) => ({
  place: name,
  mark: () => ({ before: field.value.slice(0, field.selectionEnd), after: field.value.slice(field.selectionEnd) }),
  put(text, mark) {
    if (!field.isConnected || field.readOnly || field.disabled) return false
    const { value } = field
    const at = !mark ? field.selectionEnd
      : value.startsWith(mark.before) ? mark.before.length
      : value.endsWith(mark.after) ? value.length - mark.after.length
      : field.selectionEnd
    const wasWriting = document.activeElement === field
    const mode = field.inputMode
    // So the keyboard of a phone stays as it is.
    if (!wasWriting) field.inputMode = 'none'
    field.focus({ preventScroll: true })
    field.setSelectionRange(at, at)
    // The only way into a field that its own undo takes back.
    const isIn = document.execCommand('insertText', false, spaced(text, value.slice(0, at), value.slice(at)))
    if (!wasWriting) {
      if (matchMedia('(pointer: coarse)').matches) field.blur()
      field.inputMode = mode
    }
    return isIn
  },
})

export function createMic({ language = 'en', onStart = () => {}, onBusy = () => {}, fetchSpeech = (query, init) => fetch(`api/speech${query}`, init) } = {}) {
  let says = SAYS[language]
  const store = createStore({ fetchSpeech, onChange: countSoon })

  const element = make('div', 'mic')
  const button = make('button', 'mic-button', { type: 'button' })
  const bars = make('span', 'mic-bars', { ariaHidden: 'true' })
  const badge = make('button', 'mic-waits', { type: 'button', hidden: true })
  const count = make('span', '')
  const bubble = make('div', 'mic-says', { popover: 'manual', role: 'status' })
  const sheet = make('div', 'mic-list', { popover: 'auto', role: 'dialog' })
  button.innerHTML = ICON
  button.append(bars)
  bars.append(...Array.from({ length: BARS }, () => make('i', '')))
  badge.append(count)
  element.append(button, badge)
  document.body.append(bubble, sheet)

  /** `idle`, `starting`, `recording` or `finishing`. */
  let state = 'idle'
  let target = null
  let take = null
  let recorder = null
  let openedAt = 0
  let numbers = new Map()
  let levels = Array(BARS).fill(0)
  let barAt = 0
  let wasDeaf = false
  let wake = null
  let leaving = 0
  let hushing = 0
  let holding = 0
  let wasHeld = false
  let counting = 0
  let waiting = []
  let playing = null
  let removed = new Set()

  function turn(next) {
    if ((next === 'idle') !== (state === 'idle')) onBusy(next !== 'idle')
    state = next
    element.dataset.state = next
    const name = { idle: says.speak, starting: says.starting, recording: says.stop, finishing: says.finishing }[next]
    button.setAttribute('aria-label', name)
    button.title = name
    button.setAttribute('aria-pressed', String(next === 'recording'))
    button.setAttribute('aria-disabled', String(next === 'starting' || next === 'finishing'))
    if (next !== 'recording') draw(0, true)
    countSoon()
  }

  function draw(level, isReset) {
    const now = performance.now()
    if (!isReset && now - barAt < BAR_EVERY_MS) return
    barAt = now
    levels = isReset ? Array(BARS).fill(0) : [...levels.slice(1), level]
    levels.forEach((one, i) => bars.children[i].style.setProperty('--level', one.toFixed(2)))
  }

  function beside(box, anchor) {
    const at = anchor.getBoundingClientRect()
    const { offsetWidth: w, offsetHeight: h } = box
    const above = at.top - h - EDGE
    box.style.left = `${Math.max(EDGE, Math.min(at.right - w, innerWidth - w - EDGE))}px`
    box.style.top = `${above >= EDGE ? above : Math.max(EDGE, Math.min(at.bottom + EDGE, innerHeight - h - EDGE))}px`
  }

  function say(words, { isBad = false, stays = false } = {}) {
    clearTimeout(hushing)
    bubble.textContent = words
    bubble.classList.toggle('bad', isBad)
    if (!element.isConnected || !button.getClientRects().length) return
    if (!bubble.matches(':popover-open')) bubble.showPopover()
    beside(bubble, button)
    if (!stays) hushing = setTimeout(hush, SAYS_FOR_MS)
  }

  function hush() {
    clearTimeout(hushing)
    if (bubble.matches(':popover-open')) bubble.hidePopover()
  }

  async function stayAwake() {
    try { wake = await navigator.wakeLock?.request('screen') } catch {}
    if (state !== 'recording') sleep()
  }
  function sleep() {
    wake?.release().catch(() => {})
    wake = null
  }

  // Recording ------------------------------------------------------------------------------------------------------

  function open() {
    const mine = take
    const ours = numbers
    openedAt = performance.now()
    return openRecorder({
      onPiece(part, data, heard) {
        if (!ours.has(part)) {
          // A microphone that came back too late, see `lose`.
          if (mine.isEnded) return
          ours.set(part, mine.parts.length + 1)
        }
        store.keep(mine, ours.get(part), data, heard)
      },
      onPart: (part, heard) => ours.has(part) && store.close(mine, ours.get(part), heard),
      onLevel: hear,
      onLost: lose,
    })
  }

  function hear({ rms, isVoice, isDeaf }) {
    if (state !== 'recording') return
    const lag = store.lagOf(take)
    const isSaved = lag < UNSAVED_MS
    draw(isVoice && isSaved ? Math.min(1, Math.max(0.15, (20 * Math.log10(rms) - SOFT_DB) / (LOUD_DB - SOFT_DB))) : 0)
    element.dataset.sound = String(isSaved && !isDeaf)
    if (lag > UNSAVABLE_MS) {
      buzz()
      return breakOff(says.unsavable, true)
    }
    if (isDeaf !== wasDeaf) {
      wasDeaf = isDeaf
      if (isDeaf) {
        buzz()
        say(says.deaf, { isBad: true, stays: true })
      } else hush()
    }
  }

  async function start() {
    if (!target) return
    hush()
    if (!canRecord()) return say(says.unable, { isBad: true })
    const { place } = target
    // What plays would be recorded.
    if (sheet.matches(':popover-open')) sheet.hidePopover()
    hushSound()
    turn('starting')
    onStart()
    take = await store.begin(place)
    numbers = new Map()
    wasDeaf = false
    try {
      recorder = await open()
    } catch (error) {
      store.hold(take)
      take = null
      turn('idle')
      return say({ NotAllowedError: says.denied, NotFoundError: says.none }[error.name] ?? says.taken, { isBad: true })
    }
    turn('recording')
    stayAwake()
    if (target?.place !== place) finish()
    else if (document.hidden && isLeftByHiding()) breakOff(says.left)
  }

  /** The microphone is given back at once; what was said so far is kept and sent, and may go on. */
  async function breakOff(words, isBad = false) {
    if (state !== 'recording') return
    const held = take
    turn('finishing')
    sleep()
    await recorder.stop()
    store.hold(held)
    take = null
    turn('idle')
    say(words, { isBad, stays: true })
  }

  /** The headset is gone, or the recorder failed: it goes on with the next microphone, if there is one and it lasts. */
  async function lose() {
    if (state !== 'recording') return
    draw(0, true)
    const held = take
    if (performance.now() - openedAt > LASTS_MS && (!document.hidden || !isLeftByHiding())) {
      try {
        const opening = open()
        const next = await Promise.race([opening, new Promise(resolve => setTimeout(resolve, OPENS_WITHIN_MS))])
        if (!next) opening.then(late => late.stop(), () => {})
        if (state !== 'recording' || take !== held) return next?.stop()
        if (!next) throw new Error('no microphone answers')
        recorder = next
        return
      } catch {}
      if (state !== 'recording' || take !== held) return
    }
    buzz()
    breakOff(says.lost, true)
  }

  async function finish() {
    if (state !== 'recording') return
    const spoken = take
    const mark = target?.place === spoken.place ? target.mark() : null
    turn('finishing')
    hush()
    sleep()
    await recorder.stop()
    store.end(spoken)
    const isDone = spoken.parts.length > 0 && await store.settled(spoken, PATIENCE_MS, FAILING_MS)
    take = null
    if (isDone) arrive(spoken, mark)
    else if (!spoken.parts.length) say(says.silent)
    else say(spoken.why === 'Nothing' ? says.later : `${says[spoken.why]}. ${says.later}`)
    turn('idle')
  }

  function arrive({ id, place, text, isDoubtful }, mark) {
    if (!text) {
      if (isDoubtful) return say(says.doubtful)
      say(says.silent)
      return store.put(id).catch(() => {})
    }
    let isPut = false
    try { isPut = target?.place === place && target.put(text, mark) } catch (error) { console.error(error) }
    if (!isPut) return say(says.elsewhere)
    if (isDoubtful) return say(says.doubtful)
    store.put(id).catch(() => {})
  }

  // What waits -----------------------------------------------------------------------------------------------------

  function countSoon() {
    counting ||= setTimeout(async () => {
      counting = 0
      const all = await store.list()
      waiting = all.filter(one => !one.isLive && one.id !== take?.id)
      const many = waiting.filter(one => !one.wasPut).length
      badge.hidden = many === 0 || state === 'recording' || state === 'starting'
      count.textContent = many > 99 ? '99+' : String(many)
      badge.setAttribute('aria-label', says.waiting(many))
      if (sheet.matches(':popover-open')) showList()
    }, 100)
  }

  function hushSound() {
    playing?.audio.pause()
    if (playing) URL.revokeObjectURL(playing.audio.src)
    playing = null
  }

  async function play(one) {
    const isStop = playing?.id === one.id
    hushSound()
    if (isStop) return showList()
    const mine = { id: one.id, audio: new Audio() }
    playing = mine
    showList()
    for (const sound of await store.soundOf(one)) {
      if (playing !== mine) return
      mine.audio.src = URL.createObjectURL(sound)
      const over = new Promise(resolve => { mine.audio.onended = mine.audio.onerror = resolve })
      await mine.audio.play().catch(() => {})
      await over
      URL.revokeObjectURL(mine.audio.src)
    }
    if (playing === mine) playing = null
    showList()
  }

  const attempt = async work => {
    try { await work() } catch { say(says.failed, { isBad: true }) }
    countSoon()
  }

  function rowOf(one) {
    const row = make('li', one.wasPut ? 'put' : '')
    const act = (label, work, isOff = false) => {
      const press = make('button', '', { type: 'button', textContent: label, disabled: isOff })
      press.addEventListener('click', work)
      return press
    }
    if (removed.has(one.id)) {
      const acts = make('div', 'mic-acts')
      acts.append(act(says.undo, () => {
        removed.delete(one.id)
        attempt(() => store.restore(one.id))
      }))
      row.append(make('p', 'mic-words', { textContent: says.removed }), acts)
      return row
    }
    const began = new Date(one.began)
    const isToday = began.toDateString() === new Date().toDateString()
    const time = began.toLocaleString(language, { hour: '2-digit', minute: '2-digit', ...(isToday ? {} : { day: 'numeric', month: 'numeric' }) })
    const trouble = one.isDone ? (one.isDoubtful ? says.missing : '') : one.why !== 'Nothing' ? says[one.why] : one.isUnsent ? says.unsent : one.text ? '' : says.writing
    row.append(make('p', 'mic-when', { textContent: [time, lengthOf(one.ms), trouble].filter(Boolean).join(' · ') }))
    if (one.text || (one.isDone && !one.isDoubtful)) row.append(make('p', 'mic-words', { textContent: one.text || says.empty }))
    const acts = make('div', 'mic-acts')
    acts.append(
      act(says.put, () => {
        if (!target?.put(one.text, null)) return say(says.failed, { isBad: true })
        sheet.hidePopover()
        attempt(() => store.put(one.id))
      }, !one.text || !one.isWhole || !target),
      act(playing?.id === one.id ? says.quiet : says.listen, () => play(one)),
      act(says.again, () => attempt(() => store.again(one.id))),
      act(says.remove, () => {
        if (playing?.id === one.id) hushSound()
        removed.add(one.id)
        attempt(() => store.remove(one.id).catch(error => {
          removed.delete(one.id)
          throw error
        }))
      }),
    )
    row.append(acts)
    return row
  }

  let listed = []
  function showList() {
    const known = new Map(waiting.map(one => [one.id, one]))
    // One that was deleted keeps its line, for taking that back.
    listed = [...listed.filter(one => removed.has(one.id) && !known.has(one.id)), ...waiting]
      .sort((a, b) => a.wasPut - b.wasPut || b.began - a.began).slice(0, SHOWN)
    const lines = make('ul', '')
    lines.append(...listed.map(rowOf))
    const { scrollTop } = sheet
    sheet.replaceChildren(listed.length ? lines : make('p', 'mic-none', { textContent: says.nothing }))
    sheet.scrollTop = scrollTop
    beside(sheet, button)
  }

  function openList() {
    hush()
    listed = []
    removed = new Set()
    if (!sheet.matches(':popover-open')) sheet.showPopover()
    showList()
    store.refresh()
  }
  badge.addEventListener('click', () => sheet.matches(':popover-open') ? sheet.hidePopover() : openList())
  sheet.addEventListener('toggle', event => { if (event.newState === 'closed') hushSound() })

  // Held or pressed with the right button it opens the list, and never begins or ends a recording.
  function hold() {
    if (wasHeld) return
    // Then the release is no press.
    wasHeld = holding !== 0
    if (state === 'idle') openList()
  }
  // The release would close a list that the press opened, unless the button is known to belong to it.
  button.popoverTargetElement = sheet
  button.addEventListener('pointerdown', ({ button: which }) => {
    wasHeld = false
    if (which === 0) holding = setTimeout(hold, HELD_MS)
  })
  for (const what of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(what, () => {
    clearTimeout(holding)
    holding = 0
  })
  element.addEventListener('contextmenu', event => {
    event.preventDefault()
    hold()
  })
  button.addEventListener('click', event => {
    event.preventDefault()
    const isHeld = wasHeld
    wasHeld = false
    // The second half of a double press.
    if (isHeld || event.detail > 1) return
    if (state === 'idle') start()
    else if (state === 'recording') finish()
  })
  // The field keeps its caret and a phone its keyboard; and nothing beneath takes the press.
  for (const one of [element, sheet]) {
    for (const what of ['pointerdown', 'mousedown']) one.addEventListener(what, event => {
      event.stopPropagation()
      if (what === 'mousedown' || one === element) event.preventDefault()
    })
  }
  document.addEventListener('visibilitychange', () => {
    if (state !== 'recording') return
    if (!document.hidden) return stayAwake()
    if (isLeftByHiding()) breakOff(says.left)
  })
  addEventListener('resize', hush)

  function speaks(next) {
    language = next
    says = SAYS[next]
    sheet.ariaLabel = says.kept
    turn(state)
  }

  speaks(language)
  return {
    element,
    /** `en` or `vi`, also while the page is open. */
    speaks: next => next !== language && speaks(next),
    follow(next) {
      target = next
      if (!take || next?.place === take.place) {
        clearTimeout(leaving)
        leaving = 0
        return
      }
      // A field may be gone for a moment while the page is drawn anew, and a page may say so with every picture it draws.
      leaving ||= setTimeout(() => {
        leaving = 0
        if (state === 'recording' && target?.place !== take.place) finish()
      }, next ? 0 : LEFT_AFTER_MS)
    },
  }
}
