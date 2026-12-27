const SPARE_IMAGES = 160
/**
 * A browser opens six connections to a server without HTTPS. The event stream has one and two stay
 * free, so that a search or a sound never waits behind pictures, however slow they are.
 */
export const LOADS_AT_ONCE = 3
const FADE_MS = 160

/** The pictures of the cards, a few loading at a time, the newest first. */
export function createPictures(layer) {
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
      image.removeAttribute('src')
    }
    // Also one still waiting: nobody looks at it any more, so it is not loaded.
    if (image.state !== 'shown') image.state = 'idle'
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
