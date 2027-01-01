import { EV } from './abi.js'

const SLOP_PX = 8
const FRICTION_MS = 325
const STOP_PX_PER_MS = 0.02

export function bindTouchScroll(surface, send, isDrawnOn) {
  let touch = null
  let momentum = 0
  const leave = () => send(EV.move, 0, -16, -16)

  // What scrolls is what lies under the pointer, and a pointer left there lights up every row that passes.
  function scroll(x, y, dy) {
    send(EV.move, 0, Math.round(x * 16), Math.round(y * 16))
    send(EV.scroll, 0, 0, Math.round(dy * 16))
    leave()
  }

  function fling(x, y, velocity) {
    let before = performance.now()
    const step = now => {
      const dt = now - before
      before = now
      velocity *= Math.exp(-dt / FRICTION_MS)
      if (Math.abs(velocity) < STOP_PX_PER_MS) return
      scroll(x, y, velocity * dt)
      momentum = requestAnimationFrame(step)
    }
    momentum = requestAnimationFrame(step)
  }

  const owns = event => event.pointerType === 'touch' && surface.contains(event.target)

  addEventListener('pointerdown', event => {
    cancelAnimationFrame(momentum)
    if (!owns(event) || !event.isPrimary || isDrawnOn(event.clientX, event.clientY)) return
    const { pointerId: id, clientX: x, clientY: y, timeStamp } = event
    touch = { id, x, y, lastY: y, scrolling: false, samples: [[timeStamp, y]] }
  }, { capture: true })

  addEventListener('pointermove', event => {
    if (!touch || event.pointerId !== touch.id) return
    const { clientX: x, clientY: y, timeStamp } = event
    if (!touch.scrolling) {
      if (Math.abs(y - touch.y) < SLOP_PX || Math.abs(y - touch.y) < Math.abs(x - touch.x)) return
      touch.scrolling = true
      send(EV.blur)
    }
    event.stopPropagation()
    scroll(touch.x, touch.y, y - touch.lastY)
    touch.lastY = y
    touch.samples.push([timeStamp, y])
    while (touch.samples.length > 2 && timeStamp - touch.samples[0][0] > 80) touch.samples.shift()
  }, { capture: true })

  addEventListener('pointerup', event => {
    if (!touch || event.pointerId !== touch.id) return
    const { scrolling, samples, x, y } = touch
    touch = null
    setTimeout(leave)
    if (!scrolling) return
    const [t0, y0] = samples[0]
    const [t1, y1] = samples[samples.length - 1]
    if (t1 > t0 && event.timeStamp - t1 < 60) fling(x, y, (y1 - y0) / (t1 - t0))
  }, { capture: true })

  addEventListener('pointercancel', event => {
    if (event.pointerId !== touch?.id) return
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
