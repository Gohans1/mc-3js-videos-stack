import { createMic } from './speech.js'
import { canvasOf, createClipStage, createVideoStage, toAddress } from './video-stage.js'
import { createWords } from './words.js'

const STAGE_SLOT = 0x50000000
const FIELD_SLOT = 0x50000001
const CLIP_SLOT = 0x50000002
const MIC_SLOT = 0x50000003
const PICTURES = 0x20000000
const PICTURES_END = 0x40000000
const PICTURE_NAME = 'Picture of the video'
const FINGER_DRAWS_ON = 'Draw on '
const DECIDED_ON = /^(Draw on|The film before|(Video o|O)ption \d)/
const PREPARED_WITHIN_MS = 60_000
const SENT_WITHIN_MS = 60_000
const LONG_SIDE = 1600
const QUALITY = 0.88

const roomOf = film => `api/films/${encodeURIComponent(film)}`

async function shrink(file) {
  const picture = await createImageBitmap(file)
  const scale = Math.min(1, LONG_SIDE / Math.max(picture.width, picture.height))
  const canvas = canvasOf(Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)))
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return toAddress(canvas, QUALITY)
}

export function createRoom({ under, over, place, tell, wake, reasonIn }) {
  const stage = createVideoStage(tell)
  const clip = createClipStage(tell)
  const pictures = new Map()
  const files = new Map()
  let ready = new Set()
  let reading = { room: 0, notes: 0 }
  let preparing = new AbortController()
  let drawn = { rect: null, covers: [] }
  let sheets = []
  let decided = []
  let shown = { surfaces: [], controls: [] }
  const words = createWords({ over, tell })
  const mic = createMic({
    onStart: () => tell('Speaks'),
    onBusy: isSpeaking => { if (parent !== window) parent.postMessage({ isSpeaking }, '*') },
  })
  mic.element.style.display = 'none'
  over.append(mic.element)
  under.append(stage.element, clip.element)
  clip.element.style.display = 'none'

  async function read(what, address, use) {
    const mine = ++reading[what]
    try {
      const response = await fetch(address, { cache: 'no-store' })
      if (mine !== reading[what]) return
      if (!response.ok) return use(null, await reasonIn(response))
      const text = await response.text()
      if (mine === reading[what]) use(text)
    } catch {
      wake()
      if (mine === reading[what]) use(null, 'The studio does not answer.')
    }
  }

  async function send({ id, film, note, body }) {
    try {
      const response = await fetch(`${roomOf(film)}/notes${note && `/${encodeURIComponent(note)}`}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `"${id}"` },
        body,
        signal: AbortSignal.timeout(SENT_WITHIN_MS),
      })
      const { status } = response
      if (response.ok) return tell({ Sent: { id } })
      if (status >= 500 || status === 404 || status === 408 || status === 429) return tell({ Unsent: { id } })
      tell({ Refused: { id, status, why: await reasonIn(response) } })
    } catch {
      wake()
      tell({ Unsent: { id } })
    }
  }

  async function prepare({ film, path, version, at }) {
    stage.standIn({ film, path, version, at })
    preparing.abort()
    preparing = new AbortController()
    const { signal } = preparing
    let ready = false
    try {
      const response = await fetch(`${roomOf(film)}/preview?${new URLSearchParams({ path, v: version })}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(PREPARED_WITHIN_MS)]) })
      if (response.ok) ({ ready } = await response.json())
    } catch {}
    if (!signal.aborted) tell({ Prepared: { path, version, ready } })
  }

  async function take(chosen) {
    const found = [...chosen].filter(file => file.type.startsWith('image/'))
    if (!found.length) return
    const out = { pictures: [], unread: [] }
    for (const file of found) {
      try { out.pictures.push(await shrink(file)) } catch { out.unread.push(file.name) }
    }
    tell({ Picked: out })
  }

  const beforeKey = on => tell({ BeforeKey: { on } })
  addEventListener('keydown', event => {
    if (event.key.toLowerCase() !== 'z' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.matches?.('input, textarea')) return
    beforeKey(true)
  })
  addEventListener('keyup', event => event.key.toLowerCase() === 'z' && beforeKey(false))
  addEventListener('blur', () => beforeKey(false))
  addEventListener('paste', event => take(event.clipboardData.files))
  addEventListener('dragover', event => event.preventDefault())
  addEventListener('drop', event => {
    event.preventDefault()
    take(event.dataTransfer.files)
  })

  const perform = {
    ...stage.perform,
    ...words.perform,
    Clip: clip.perform,
    Read({ film, videos }) {
      words.enter(film)
      if (videos) read('room', roomOf(film), (text, why) => tell(text ? { Film: { film, room: JSON.parse(text) } } : { Missing: { film, why } }))
      read('notes', `${roomOf(film)}/notes`, (body, why) => tell(body ? { Notes: { film, body } } : { Missing: { film, why } }))
    },
    Prepare: prepare,
    Send: send,
    Choose() {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true })
      input.addEventListener('change', () => take(input.files))
      input.click()
    },
    Pictures({ first, files: addresses }) {
      addresses.forEach((address, i) => files.set(first + i, address))
      sync(shown)
    },
    Ready({ slots }) {
      ready = new Set(slots)
      for (const slot of slots) picture(slot)
    },
  }

  function picture(slot) {
    let image = pictures.get(slot)
    if (image) return image
    image = new Image()
    image.className = 'note-picture'
    image.decoding = 'async'
    image.alt = ''
    image.draggable = false
    image.addEventListener('error', () => { image.style.visibility = 'hidden' })
    image.src = files.get(slot)
    pictures.set(slot, image)
    return image
  }

  function sync(frame) {
    shown = frame
    const seen = new Set()
    let writing = false
    let staged = false
    let clipped = false
    let speaking = false
    sheets = frame.controls.filter(control => control.name.startsWith(FINGER_DRAWS_ON)).map(control => control.rect)
    decided = frame.controls.filter(control => DECIDED_ON.test(control.name)).map(control => control.rect)
    for (const surface of frame.surfaces) {
      const slot = surface.slotId
      if (!surface.visible) continue
      const layer = surface.overlay ? over : under
      if (slot === STAGE_SLOT) {
        staged = true
        place(stage.element, surface)
        drawn = { rect: surface.rect, covers: frame.controls.filter(control => control.overlay && control.name !== PICTURE_NAME).map(control => control.rect) }
      } else if (slot === CLIP_SLOT) {
        clipped = true
        place(clip.element, surface)
      } else if (slot === FIELD_SLOT) {
        writing = true
        words.show(place, surface)
      } else if (slot === MIC_SLOT) {
        speaking = true
        place(mic.element, surface)
      } else if (slot >= PICTURES && slot < PICTURES_END && files.has(slot)) {
        const image = picture(slot)
        seen.add(slot)
        if (image.parentNode !== layer) layer.append(image)
        place(image, surface)
      }
    }
    if (!staged) {
      stage.element.style.display = 'none'
      drawn = { rect: null, covers: [] }
    }
    if (!clipped) clip.element.style.display = 'none'
    if (!writing) words.hide()
    if (!speaking) mic.element.style.display = 'none'
    mic.follow(speaking ? words.target() : null)
    for (const [slot, image] of pictures) {
      if (seen.has(slot)) continue
      if (ready.has(slot)) {
        image.style.display = 'none'
        continue
      }
      pictures.delete(slot)
      image.remove()
    }
  }

  const holds = (x, y) => ([left, top, w, h]) => x >= left && x < left + w && y >= top && y < top + h

  return {
    isStage(x, y) {
      const { rect, covers } = drawn
      const inside = holds(x, y)
      return sheets.some(inside) || (!!rect && inside(rect) && !covers.some(inside))
    },
    isPicture: (x, y) => decided.some(holds(x, y)),
    perform(order) {
      if (typeof order === 'string') return perform[order]({})
      for (const [kind, value] of Object.entries(order)) perform[kind](value)
    },
    sync,
  }
}
