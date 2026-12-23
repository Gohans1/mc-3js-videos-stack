import { createViewer } from './blood-viewer.js'

const VIEWER_SLOT = 0x40000000
const THUMB_CACHE = 240

export function createPortals(layer, { thumbUrl, show, onViewerEvent }) {
  const thumbs = new Map()
  let viewer = null
  let box = null
  let visible = false
  let shown = new Set()

  function thumb(index) {
    let image = thumbs.get(index)
    if (image) {
      thumbs.delete(index)
    } else {
      image = new Image()
      image.decoding = 'async'
      image.alt = ''
      image.src = thumbUrl(index)
      layer.append(image)
      if (thumbs.size >= THUMB_CACHE) {
        const [oldest, stale] = thumbs.entries().next().value
        thumbs.delete(oldest)
        stale.remove()
      }
    }
    thumbs.set(index, image)
    return image
  }

  function embed() {
    if (!viewer) {
      box = document.createElement('div')
      layer.append(box)
      viewer = createViewer(box, { onEvent: onViewerEvent })
      show.then(command => command && viewer.send(command))
    }
    return box
  }

  function place(element, { rect: [x, y, w, h], clip: [cx, cy, cw, ch], radii }) {
    const size = `${w}x${h}`
    if (element.dataset.size !== size) {
      element.dataset.size = size
      element.style.width = `${w}px`
      element.style.height = `${h}px`
    }
    element.style.display = 'block'
    element.style.transform = `translate(${x}px, ${y}px)`
    const inset = [cy - y, x + w - (cx + cw), y + h - (cy + ch), cx - x].map(side => `${Math.max(side, 0)}px`)
    element.style.clipPath = `inset(${inset.join(' ')} round ${radii.map(radius => `${radius}px`).join(' ')})`
  }

  return {
    sync(frame) {
      const blocked = frame.modal || frame.controls.some(control => control.overlay)
      const next = new Set()
      for (const surface of frame.surfaces) {
        if (!surface.visible) continue
        const interactive = surface.slotId === VIEWER_SLOT
        const element = interactive ? embed() : thumb(surface.slotId)
        place(element, surface)
        if (interactive) element.style.pointerEvents = blocked ? 'none' : 'auto'
        next.add(element)
      }
      for (const element of shown) if (!next.has(element)) element.style.display = 'none'
      shown = next
      if (viewer && next.has(box) !== visible) {
        visible = next.has(box)
        viewer.send({ type: 'visible', visible })
      }
    },
  }
}
