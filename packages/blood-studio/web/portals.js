const VIEWER_SLOT = 0x40000000
const SPARE_IMAGES = 160
/**
 * A browser opens six connections to a server without HTTPS. The event stream has one and two stay
 * free, so that a search or a sound never waits behind pictures, however slow they are.
 */
const LOADS_AT_ONCE = 3
const FLIGHT_MS = 260
const FADE_MS = 160
const TRAVEL = 'cubic-bezier(0.32, 0.72, 0, 1)'
const stillness = matchMedia('(prefers-reduced-motion: reduce)')

function createPictures(layer) {
  const bySlot = new Map()
  const spare = new Map()
  const waiting = []
  let loading = 0
  let renewed = 0

  function next() {
    while (loading < LOADS_AT_ONCE && waiting.length) {
      const image = waiting.pop()
      if (image.state !== 'waiting') continue
      image.state = 'loading'
      loading += 1
      image.src = `pic/${image.dataset.name}.webp`
    }
  }

  function settled(event) {
    const image = event.target
    if (image.state !== 'loading') return
    image.state = event.type === 'load' ? 'shown' : 'broken'
    image.style.opacity = image.state === 'shown' ? '1' : '0'
    loading -= 1
    next()
  }

  function create() {
    const image = new Image()
    image.decoding = 'async'
    image.alt = ''
    image.draggable = false
    image.addEventListener('load', settled)
    image.addEventListener('error', settled)
    layer.append(image)
    return image
  }

  function assign(image, name) {
    image.dataset.name = name
    image.state = 'waiting'
    image.style.opacity = '0'
    waiting.push(image)
  }

  function take(name) {
    const kept = spare.get(name)
    if (kept) {
      spare.delete(name)
      if (performance.now() - renewed < 400) kept.animate({ opacity: [0, 1] }, { duration: FADE_MS, easing: 'ease' })
      return kept
    }
    let image = null
    if (spare.size >= SPARE_IMAGES) {
      const [oldest, reused] = spare.entries().next().value
      spare.delete(oldest)
      image = reused
    }
    image ??= create()
    assign(image, name)
    return image
  }

  function release(image) {
    image.style.display = 'none'
    if (image.state === 'loading') {
      loading -= 1
      image.state = 'idle'
      image.removeAttribute('src')
    }
    const { name } = image.dataset
    if (image.state === 'shown' && !spare.has(name)) spare.set(name, image)
    else image.remove()
  }

  return {
    renew() { renewed = performance.now() },
    at(slot, name) {
      const held = bySlot.get(slot)
      if (held?.dataset.name === name) return held
      if (held) release(held)
      const image = take(name)
      bySlot.set(slot, image)
      return image
    },
    keepOnly(slots) {
      for (const [slot, image] of bySlot) {
        if (slots.has(slot)) continue
        bySlot.delete(slot)
        release(image)
      }
      next()
    },
  }
}

const meets = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah

function place(element, { rect: [x, y, w, h], clip: [cx, cy, cw, ch], radii }) {
  const { style, dataset } = element
  const size = `${w}x${h}`
  if (dataset.size !== size) {
    dataset.size = size
    style.width = `${w}px`
    style.height = `${h}px`
  }
  if (style.display !== 'block') style.display = 'block'
  style.transform = `translate(${x}px, ${y}px)`
  const inset = [cy - y, x + w - (cx + cw), y + h - (cy + ch), cx - x].map(side => `${Math.max(side, 0)}px`)
  const clip = `inset(${inset.join(' ')} round ${radii.map(radius => `${radius}px`).join(' ')})`
  if (dataset.clip !== clip) {
    dataset.clip = clip
    style.clipPath = clip
  }
}

export function createPortals(layer, { pictureAt, uidAt, onViewerEvent, onFailure }) {
  const pictures = createPictures(layer)
  let viewer = null
  let box = null
  let visible = false
  let expected = ''
  let shown = null
  let earlier = []
  let latest = []
  let flight = null
  let airborne = false

  function land() {
    flight?.remove()
    flight = null
    airborne = false
  }

  function touchDown(picture) {
    if (flight !== picture) return
    airborne = false
    present()
  }

  function fly(uid) {
    land()
    const from = earlier.find(surface => surface.visible && surface.slotId !== VIEWER_SLOT && uidAt(surface.slotId) === uid)
    const to = latest.find(surface => surface.slotId === VIEWER_SLOT)
    const name = from && pictureAt(from.slotId)
    if (!to || !name) return
    embed()
    if (stillness.matches) {
      box.animate({ opacity: [0, 1] }, { duration: FADE_MS, easing: 'ease' })
      return
    }
    const [x, y, w, h] = from.rect
    const [left, top, width, height] = to.rect
    const scale = Math.min(width / w, height / h)
    const picture = new Image(w, h)
    picture.alt = ''
    picture.src = `pic/${name}.webp`
    picture.style.transformOrigin = '0 0'
    picture.style.borderRadius = from.radii.map(radius => `${radius}px`).join(' ')
    layer.append(picture)
    flight = picture
    airborne = true
    const landing = `translate(${left + (width - w * scale) / 2}px, ${top + (height - h * scale) / 2}px) scale(${scale})`
    const timing = { duration: FLIGHT_MS, easing: TRAVEL, fill: 'both' }
    picture.animate({ transform: [`translate(${x}px, ${y}px) scale(1)`, landing] }, timing)
      .finished.then(() => touchDown(picture), () => {})
    box.animate({ opacity: [0, 1] }, { duration: FLIGHT_MS / 2, delay: FLIGHT_MS / 2, easing: 'ease', fill: 'backwards' })
    picture.animate({ opacity: [1, 0] }, { duration: FADE_MS, delay: FLIGHT_MS, easing: 'ease', fill: 'forwards' })
      .finished.then(() => flight === picture && land(), () => {})
  }

  function present() {
    if (!viewer || !shown) return
    const { record, picture, large } = shown
    // Building a 3D scene would make the flight stutter; a sound or a film starts at once.
    if (airborne && !record.preview?.audio && !record.preview?.video) return
    const options = picture ? { poster: `pic/${picture}.webp`, large: large ? `pic/${picture}-2x.webp` : undefined } : {}
    viewer.send({ type: 'show', record, options })
    shown = null
  }

  /** The first item opened brings the viewer; the page starts without it. */
  function embed() {
    if (box) return box
    box = document.createElement('div')
    layer.append(box)
    const mine = box
    import('./blood-viewer.js').then(({ createViewer }) => {
      viewer = createViewer(mine, { onEvent: onViewerEvent })
      viewer.send({ type: 'visible', visible })
      present()
    }).catch(error => {
      mine.remove()
      box = null
      onFailure(error)
    })
    return box
  }

  return {
    renew: pictures.renew,
    expect(uid, byPointer) {
      expected = uid
      shown = null
      viewer?.send({ type: 'clear' })
      if (byPointer) fly(uid)
      else land()
    },
    show(detail) {
      if (detail.record.uid !== expected) return
      shown = detail
      present()
    },
    clear() {
      expected = ''
      shown = null
      land()
      viewer?.send({ type: 'clear' })
    },
    sync(frame) {
      earlier = latest
      latest = frame.surfaces
      const over = frame.controls.filter(control => control.overlay)
      const slots = new Set()
      let viewed = false
      for (const surface of frame.surfaces) {
        if (!surface.visible) continue
        if (surface.slotId === VIEWER_SLOT) {
          viewed = true
          place(embed(), surface)
          const blocked = frame.modal || over.some(control => meets(control.rect, surface.rect))
          box.style.pointerEvents = blocked ? 'none' : 'auto'
          continue
        }
        const name = pictureAt(surface.slotId)
        if (!name) continue
        slots.add(surface.slotId)
        place(pictures.at(surface.slotId, name), surface)
      }
      pictures.keepOnly(slots)
      if (box && viewed !== visible) {
        visible = viewed
        if (!viewed) box.style.display = 'none'
        viewer?.send({ type: 'visible', visible })
      }
    },
  }
}
