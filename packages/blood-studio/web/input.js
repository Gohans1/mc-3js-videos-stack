import { EV } from './abi.js'
import { flingOf, velocityOf } from './fling.js'

const SLOP_PX = 8
const PRESS_AFTER_MS = 100
const PAUSE_MS = 50
const BOOSTED_FROM_PX_S = 350

const isField = event => event.target.matches?.('input, textarea') ?? false

const WITHHELD = 'withheld from the surface'
const PRESSED = 'pressed on the surface'
const CAUGHT = 'caught a moving list'
const SCROLLING = 'scrolling'

export function bindTouchScroll(surface, app, isDrawnOn) {
  let touch = null
  let drag = null
  let fling = null
  let ticking = 0
  let lastPlaces = ''

  const leave = () => app.send(EV.move, 0, -16, -16)

  function scrollInOnePaint({ x, y }, dy) {
    const now = performance.now()
    app.ui.step(now, EV.move, 0, Math.round(x * 16), Math.round(y * 16))
    app.ui.step(now, EV.scroll, 0, 0, Math.round(dy * 16))
    return app.send(EV.move, 0, -16, -16, now)
  }

  function hasListMoved(frame) {
    const before = lastPlaces
    lastPlaces = frame ? frame.runs.map(run => `${run.y} ${run.text}`).join() : ''
    return lastPlaces !== before
  }

  function coast(now) {
    const { curve, from, began, gone } = fling
    const seconds = Math.max(now - began, 0) / 1000
    const dy = Math.round((curve.positionAt(seconds) - gone) * 16) / 16
    fling.gone += dy
    const isAtEnd = dy !== 0 && !hasListMoved(scrollInOnePaint(from, dy)) && Math.abs(dy) >= 1
    if (isAtEnd || seconds >= curve.duration) fling = null
  }

  function tick(now) {
    ticking = 0
    if (drag) scrollInOnePaint(drag.from, drag.dy)
    drag = null
    if (fling) coast(now)
    if (fling) moveSoon()
  }

  const moveSoon = () => { ticking ||= requestAnimationFrame(tick) }

  function press() {
    clearTimeout(touch.pressing)
    touch.phase = PRESSED
    touch.down.target.dispatchEvent(new PointerEvent('pointerdown', touch.down))
  }

  function beginScroll(y) {
    if (touch.phase === PRESSED) app.ui.step(performance.now(), EV.blur)
    clearTimeout(touch.pressing)
    touch.phase = SCROLLING
    touch.lastY += Math.sign(y - touch.y) * SLOP_PX
  }

  function follow(event) {
    const { clientY: y, timeStamp } = event
    if (timeStamp - touch.path.at(-1)[0] > PAUSE_MS || (y - touch.lastY) * touch.boost < 0) touch.boost = 0
    drag = { from: touch, dy: (drag?.dy ?? 0) + y - touch.lastY }
    touch.lastY = y
    for (const each of event.getCoalescedEvents?.() ?? []) touch.path.push([each.timeStamp, each.clientY])
    if (touch.path.at(-1)[0] < timeStamp) touch.path.push([timeStamp, y])
    moveSoon()
  }

  function letGo(from, at) {
    if (at - from.path.at(-1)[0] > PAUSE_MS) return
    const own = velocityOf(from.path)
    const velocity = own * from.boost > 0 && Math.abs(own) >= BOOSTED_FROM_PX_S ? own + from.boost : own
    const curve = flingOf(velocity)
    if (!curve) return
    fling = { curve, from, velocity, began: performance.now(), gone: 0 }
    moveSoon()
  }

  function boostOf(stopped) {
    const left = stopped ? stopped.curve.velocityAt((performance.now() - stopped.began) / 1000) : 0
    return Math.abs(left) >= BOOSTED_FROM_PX_S ? stopped.velocity : 0
  }

  addEventListener('pointerdown', event => {
    if (!event.isTrusted) return
    const stopped = fling
    fling = null
    if (event.pointerType !== 'touch' || !event.isPrimary || !surface.contains(event.target) || isDrawnOn(event.clientX, event.clientY)) return
    const { pointerId: id, clientX: x, clientY: y, timeStamp } = event
    touch = { id, x, y, lastY: y, phase: PRESSED, down: event, pressing: 0, path: [[timeStamp, y]], boost: boostOf(stopped) }
    if (isField(event)) return
    event.stopPropagation()
    event.preventDefault()
    touch.phase = stopped ? CAUGHT : WITHHELD
    if (!stopped) touch.pressing = setTimeout(press, PRESS_AFTER_MS)
  }, { capture: true })

  addEventListener('pointermove', event => {
    if (event.pointerId !== touch?.id) return
    const [aside, along] = [Math.abs(event.clientX - touch.x), Math.abs(event.clientY - touch.y)]
    if (touch.phase === WITHHELD && aside >= SLOP_PX && aside > along) press()
    if (touch.phase !== SCROLLING && along >= SLOP_PX && along >= aside) beginScroll(event.clientY)
    if (touch.phase !== PRESSED) event.stopPropagation()
    if (touch.phase === SCROLLING) follow(event)
  }, { capture: true })

  addEventListener('pointerup', event => {
    if (event.pointerId !== touch?.id) return
    if (touch.phase === WITHHELD) press()
    const from = touch
    touch = null
    if (from.phase === PRESSED) setTimeout(leave)
    else event.stopPropagation()
    if (from.phase === SCROLLING) letGo(from, event.timeStamp)
  }, { capture: true })

  addEventListener('pointercancel', event => {
    if (event.pointerId !== touch?.id) return
    clearTimeout(touch.pressing)
    touch = null
    setTimeout(leave)
  }, { capture: true })
}

const RIGHT_BUTTON = 1 << 16

export function bindRightClick(surface, send, isPicture, isDrawnOn) {
  let pressed = null
  const onPicture = event => surface.contains(event.target) && !event.target.matches('input, textarea') && isPicture(event.clientX, event.clientY)

  addEventListener('pointerdown', event => {
    pressed = event.button === 2 && onPicture(event) ? [event.clientX, event.clientY] : null
  }, { capture: true })
  addEventListener('contextmenu', event => {
    const from = pressed
    pressed = null
    if (!from && !onPicture(event)) return
    event.preventDefault()
    const isLongPress = event.pointerType === 'touch'
    if (isLongPress) {
      if (isDrawnOn(event.clientX, event.clientY)) return
      event.target.dispatchEvent(new PointerEvent('pointercancel', { pointerId: event.pointerId, bubbles: true }))
    } else if (!from || Math.hypot(event.clientX - from[0], event.clientY - from[1]) > SLOP_PX) return
    const [x, y] = (from ?? [event.clientX, event.clientY]).map(at => Math.round(at * 16))
    send(EV.down, RIGHT_BUTTON, x, y)
    send(EV.up, RIGHT_BUTTON, x, y)
  }, { capture: true })
}

const KEY_CODES = { ArrowLeft: 63234, ArrowRight: 63235, ArrowUp: 63232, ArrowDown: 63233, PageUp: 63276, PageDown: 63277, Home: 63273, End: 63275 }
const ENTER = 13
const MOD_CMD = 1
const MOD_SHIFT = 2

const isSearch = field => field.getAttribute('aria-label')?.startsWith('Search') ?? false

export function bindShortcuts(surface, send, inFilm, byPointer) {
  addEventListener('keydown', event => {
    if (event.isComposing) return
    const typing = event.target.matches?.('input, textarea, select')
    const command = event.ctrlKey || event.metaKey
    if (typing && !command && event.target.closest('#access, #access-overlay') && (event.key === 'Enter' || event.key === 'ArrowDown')) {
      if (event.key === 'ArrowDown' && !isSearch(event.target)) return
      event.preventDefault()
      if (!isSearch(event.target)) return send(EV.key, 0, ENTER)
      surface.focus({ preventScroll: true })
      send(EV.key, 0, KEY_CODES.ArrowDown)
      return
    }
    const searching = command ? event.key.toLowerCase() === 'k' : event.key === '/' && !typing
    const code = searching ? 'k'.codePointAt(0)
      : !command && !event.altKey && !typing ? KEY_CODES[event.key]
      : undefined
    const letter = !command && !event.altKey && event.key.length === 1 && event.target.matches?.('button') && inFilm() && byPointer()
    if (letter || (command && event.key.toLowerCase() === 'z' && !typing && inFilm())) {
      event.preventDefault()
      event.stopPropagation()
      send(EV.key, letter ? (event.shiftKey ? MOD_SHIFT : 0) : MOD_CMD, event.key.toLowerCase().codePointAt(0))
      return
    }
    if (code === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (document.activeElement === document.body) surface.focus({ preventScroll: true })
    send(EV.key, searching ? MOD_CMD : event.shiftKey ? MOD_SHIFT : 0, code)
  }, { capture: true })
}
