const LOADS_AT_ONCE = 12
const FADE_MS = 160

function createPictures(layer) {
  const bySlot = new Map()
  const spare = new Map()
  const waiting = []
  let loading = 0

  function next() {
    while (loading < LOADS_AT_ONCE && waiting.length) {
      const image = waiting.pop()
      if (image.state !== 'waiting') continue
      image.state = 'loading'
      loading += 1
      image.src = image.dataset.url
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

  function assign(image, url) {
    image.dataset.url = url
    image.state = 'waiting'
    image.style.opacity = '0'
    waiting.push(image)
  }

  function take(url) {
    const kept = spare.get(url)
    if (kept) {
      spare.delete(url)
      kept.animate({ opacity: [0, 1] }, { duration: FADE_MS, easing: 'ease' })
      return kept
    }
    let image = null
    if (spare.size >= 160) {
      const [oldest, reused] = spare.entries().next().value
      spare.delete(oldest)
      image = reused
    }
    image ??= create()
    assign(image, url)
    return image
  }

  function release(image) {
    image.style.display = 'none'
    if (image.state === 'loading') {
      loading -= 1
      image.state = 'idle'
      image.removeAttribute('src')
    }
    const { url } = image.dataset
    if (image.state === 'shown' && !spare.has(url)) spare.set(url, image)
    else image.remove()
  }

  return {
    at(slot, url) {
      const held = bySlot.get(slot)
      if (held?.dataset.url === url) return held
      if (held) release(held)
      const image = take(url)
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
  const clipPath = `inset(${inset.join(' ')} round ${radii.map(radius => `${radius}px`).join(' ')})`
  if (dataset.clip !== clipPath) {
    dataset.clip = clipPath
    style.clipPath = clipPath
  }
}

export function createPortals(layer, { urlAt, blurred }) {
  const pictures = createPictures(layer)
  return {
    sync(frame) {
      const slots = new Set()
      for (const surface of frame.surfaces) {
        if (!surface.visible) continue
        const url = urlAt(surface.slotId)
        if (!url) continue
        slots.add(surface.slotId)
        const image = pictures.at(surface.slotId, url)
        image.classList.toggle('blurred', blurred(surface.slotId))
        place(image, surface)
      }
      pictures.keepOnly(slots)
    },
  }
}
